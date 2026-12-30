import type { AccountReadContext } from "../../lib/scoped-backend";
import { v7 as uuidv7 } from "uuid";
import { BackendError, isRepeatableRead } from "../../lib/backend";
import { instructorPeriod } from "../instructor/instructor-read";
import { i18n } from "../../i18n";
import { firstWeekday } from "../../i18n/week";
import type { SubscriptionView } from "@ftksaas/api-contracts";
import { studioBackend, studioPages, type StudioResources, type StudioScope } from "./studio";
import {
  readStudioAvailability,
  readStudioAvailabilityByResource,
  type readStudioCenterAvailability,
  type InstructorRecord,
} from "./studio-reads";

export type SetupRead<T> = { state: "known"; value: T } | { state: "unavailable" };
async function readKnown<T>(read: () => Promise<T>, repeats: boolean): Promise<SetupRead<T>> {
  try {
    return { state: "known", value: await read() };
  } catch (error) {
    if (
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
      (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
    )
      throw error;
    // Query repeats the snapshot once; only a lasting failure becomes unknown metadata.
    if (repeats && isRepeatableRead(error)) throw error;
    return { state: "unavailable" };
  }
}
export async function readStudioSetup(
  scope: StudioScope,
  resourcesRead: StudioResources | Promise<StudioResources>,
  instructorsRead: InstructorRecord[] | Promise<InstructorRecord[]>,
  readPlan?: () => Promise<SubscriptionView>,
  readContext?: AccountReadContext,
  /** Kimlik beklemeden başlayan merkez okuması; verilmezse kişiler tek tek seçilir. */
  centerAvailability?: ReturnType<typeof readStudioCenterAvailability>,
  /** Çağıran Query geçici hatayı yineleyecekse hata "okunamadı" sayılmadan ona verilir. */
  repeats = false,
) {
  const readable = <T>(read: () => Promise<T>) => readKnown(read, repeats);
  // It starts before this reader can await it; a refusal must not surface as an unhandled one.
  centerAvailability?.catch(() => {});
  const backend = await studioBackend(scope, undefined, readContext);
  const common = {
    client_api_version: 1 as const,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
  };
  const availability: {
    personId: string;
    rules: SetupRead<Awaited<ReturnType<typeof readStudioAvailability>>>;
  }[] = [];
  let nextPerson = 0;
  const planRead = readable(async () => {
    if (!readPlan) return null;
    // This reader is owner-scoped. A CM-only actor may get FORBIDDEN; that
    // becomes unknown metadata, never an invented quota or a relaxed gate.
    const value = await readPlan();
    const limits = value.limits.entries.filter((item) => item.key === "rooms");
    const limit = limits[0];
    if (limits.length !== 1 || !limit) throw new Error("STUDIO_UNAVAILABLE");
    if ("unlimited" in limit)
      return { plan: value.plan, roomLimit: null, roomsUnlimited: true, state: value.state };
    if (!Number.isSafeInteger(limit.value) || limit.value < 0)
      throw new Error("STUDIO_UNAVAILABLE");
    return {
      plan: value.plan,
      roomLimit: limit.value,
      roomsUnlimited: false,
      state: value.state,
    };
  });
  const [center, products, plan, people, resources] = await Promise.all([
    readable(async () => {
      const [centers, catalog, settings] = await Promise.all([
        backend.call("centers_list_v1", {
          ...common,
          request_id: uuidv7(),
          include_setup_status: true,
          page: { limit: 1 },
        }),
        backend.call("settings_catalog_get_v1", {
          ...common,
          request_id: uuidv7(),
          scope: "center",
        }),
        backend.call("settings_get_v1", { ...common, request_id: uuidv7(), scope: "center" }),
      ]);
      const [selected] = centers.items;
      if (
        centers.items.length !== 1 ||
        centers.next_cursor ||
        selected?.id !== scope.centerId ||
        !selected.accessible ||
        catalog.scope !== "center" ||
        settings.scope !== "center"
      )
        throw new Error("STUDIO_UNAVAILABLE");
      const { today, interval } = await instructorPeriod(
        selected.timezone,
        firstWeekday(i18n.language),
        settings.as_of,
      );
      return {
        setupStatus: selected.setup_status ?? null,
        name: selected.name,
        timezone: selected.timezone,
        address: settings.values.address ?? null,
        addressWritable: catalog.fields.some((field) => field.key === "address" && field.writable),
        workCalendar: catalog.fields.some((field) => field.key === "work_calendar"),
        today,
        week: interval,
      };
    }),
    readable(async () => {
      const items = await studioPages((cursor) =>
        backend
          .call("products_list_v1", {
            ...common,
            request_id: uuidv7(),
            include_timed_products: true,
            page: { limit: 50, ...(cursor ? { cursor } : {}) },
          })
          .then((page) => ({ items: page.items, next_cursor: page.next_cursor ?? null })),
      );
      return new Set(
        items
          .filter((item) =>
            item.terms.scopes.some(
              (entry) => entry.center_id === null || entry.center_id === scope.centerId,
            ),
          )
          .map((item) => item.id),
      ).size;
    }),
    planRead,
    (async () => {
      const instructors = (await instructorsRead).filter((item) => item.active);
      const active = [...new Set(instructors.map((item) => item.person.id))];
      let people = active;
      if (centerAvailability) {
        const [saved, planState] = await Promise.all([
          readable(() => centerAvailability),
          planRead,
        ]);
        if (saved.state === "known") {
          const paid =
            planState.state === "known" &&
            planState.value !== null &&
            planState.value.plan !== "starter";
          // The center list omits a person it cannot open just like one without rules. Only a
          // current person on a paid plan is surely the latter; the others are read exactly.
          const open = new Set(
            instructors
              .filter(({ person }) =>
                person.relationships.some(
                  (entry) => entry.center_id === scope.centerId && entry.state === "active",
                ),
              )
              .map(({ person }) => person.id),
          );
          people = active.filter((personId) => {
            const rules =
              saved.value.get("person/" + personId) ??
              (paid && open.has(personId) ? [] : undefined);
            if (rules) availability.push({ personId, rules: { state: "known", value: rules } });
            return !rules;
          });
        }
      }
      if (people.length > 1) {
        const batch = await readable(() =>
          readStudioAvailabilityByResource(
            scope,
            people.map((id) => ({ kind: "person", id })),
            backend,
            readContext,
          ),
        );
        if (batch.state === "known") {
          for (const personId of people)
            availability.push({
              personId,
              rules: { state: "known", value: batch.value.get("person/" + personId)! },
            });
          return active;
        }
      }
      // Preserve independent readiness evidence if an exact resource in the batch cannot be read.
      await Promise.all(
        Array.from({ length: Math.min(4, people.length) }, async () => {
          while (nextPerson < people.length) {
            const personId = people[nextPerson++]!;
            availability.push({
              personId,
              rules: await readable(() =>
                readStudioAvailability(
                  scope,
                  { kind: "person", id: personId },
                  backend,
                  readContext,
                ),
              ),
            });
          }
        }),
      );
      return active;
    })(),
    resourcesRead,
  ]);
  const knownRules = availability.filter((item) => item.rules.state === "known");
  const readyPeople = center.state === "known" ? knownRules.length : null;
  return {
    scope: { ...scope },
    center,
    products,
    plan,
    activeRooms: resources.rooms.filter((room) => room.active).length,
    activeClasses: resources.classes.filter((lesson) => lesson.active).length,
    instructors: {
      count: people.length,
      ready: readyPeople,
      unread: people.length - knownRules.length,
    },
    // Omitted metadata is unknown; only the manager-scoped summary proves it.
    documents:
      center.state === "known" ? (center.value.setupStatus?.document_published ?? null) : null,
    invitations:
      center.state === "known" ? (center.value.setupStatus?.member_invitation_sent ?? null) : null,
  };
}
