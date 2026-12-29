import { v7 as uuidv7 } from "uuid";
import { gatheringBackend } from "../../lib/page-reads";
import type { ClientScope, AccountReadContext } from "../../lib/scoped-backend";
import { getTemporal } from "../../lib/temporal";
import { managementStateRequest } from "../../lib/management-state-request";
import { BackendError, queryBackendRead } from "../../lib/backend";
import type {
  CenterView,
  CalendarItem,
  DisciplineView,
  Interval,
  PersonView,
  ReservationView,
  ResourceRef,
  SessionView,
} from "@ftksaas/api-contracts";
import { readClosureContext } from "../studio/closure";
import { readStudioResources } from "../studio/studio";
import { readDutyDirectory, readStudioInstructors } from "../studio/studio-reads";
import { calendarSessionProjection, sessionIdentity } from "./calendar-session";

/** `decide` manages the program, `operate` prepares single sessions and `view` only reads them. */
export type ScheduleAccess = "decide" | "operate" | "view";
export interface ScheduleInstructor {
  assignable: boolean;
  person: Pick<PersonView, "id" | "display_name">;
}
async function readScheduleInstructors(
  scope: ClientScope,
  access: ScheduleAccess,
  readContext?: AccountReadContext,
): Promise<ScheduleInstructor[]> {
  if (access === "view") return [];
  if (access === "operate")
    return (await readDutyDirectory(scope, ["instructor"], readContext)).map((person) => ({
      assignable: true,
      person,
    }));
  return (await readStudioInstructors(scope, undefined, readContext)).map((row) => ({
    assignable: row.active && row.accountAccessGranted === true,
    person: row.person,
  }));
}
const noResources: Awaited<ReturnType<typeof readStudioResources>> = {
  rooms: [],
  classes: [],
  disciplines: [] as DisciplineView[],
};
export async function readScheduleSources(
  scope: ClientScope,
  readContext?: AccountReadContext,
  verifiedCenter?: CenterView,
  access: ScheduleAccess = "decide",
) {
  const [center, resources, instructors] = await Promise.all([
    verifiedCenter ?? readClosureContext(scope, readContext).then((context) => context.center),
    access === "view"
      ? noResources
      : readStudioResources(scope, readContext, undefined, access === "decide"),
    readScheduleInstructors(scope, access, readContext),
  ]);
  return { scope: { ...scope }, center, resources, instructors };
}
export async function scheduleLocalDate(instant: string, timezone: string) {
  const temporal = await getTemporal();
  return temporal.Instant.from(instant).toZonedDateTimeISO(timezone).toPlainDate().toString();
}
export async function readScheduleSession(
  scope: ClientScope,
  id: string,
  includeRoomLabels = false,
  readContext?: AccountReadContext,
  projections?: {
    include_title?: boolean;
    include_person_display_names?: boolean;
    include_series?: boolean;
  },
) {
  const backend = await gatheringBackend(scope, undefined, readContext);
  return sessionIdentity(
    await queryBackendRead(
      backend,
      "session_get_v1",
      {
        client_api_version: 1,
        request_id: uuidv7(),
        org_id: scope.orgId,
        center_id: scope.centerId,
        session_id: id,
        ...(includeRoomLabels ? { include_room_labels: true } : {}),
        ...projections,
      },
      readContext?.signal,
    ),
    id,
  );
}
type ScheduleRangeSession = Pick<
  SessionView,
  | "id"
  | "starts_at"
  | "ends_at"
  | "class_id"
  | "format"
  | "version"
  | "state"
  | "capacity"
  | "assignments"
  | "room_labels"
> & { discipline_id?: string | null; instructor_labels?: { person_id: string; name: string }[] };
export type ScheduleReadItem =
  | { type: "session"; item: CalendarItem; session: ScheduleRangeSession }
  | { type: "event"; item: CalendarItem };

// Exhaust only the visible UTC interval, never all people or session history.
// The server applies both filters before producing the scoped cursor page.
export async function readScheduleRange(
  scope: ClientScope,
  interval: Interval,
  filters: { roomId?: string; instructorId?: string } = {},
  signal?: AbortSignal,
  readContext?: AccountReadContext,
  projection: { sessionsStartingAfter?: number; managementLabels?: boolean } = {},
): Promise<{
  entries: ScheduleReadItem[];
  reads: { resource: ResourceRef | null; asOf: string[] }[];
}> {
  const temporal = await getTemporal();
  const start = temporal.Instant.from(interval.starts_at),
    end = temporal.Instant.from(interval.ends_at);
  if (temporal.Instant.compare(start, end) >= 0) throw new Error("SCHEDULE_RANGE_INVALID");
  const backend = await gatheringBackend(scope, signal, readContext);
  const resource: ResourceRef | null = filters.roomId
    ? { kind: "room", id: filters.roomId }
    : filters.instructorId
      ? { kind: "person", id: filters.instructorId }
      : null;
  const calendar: CalendarItem[] = [],
    asOf: string[] = [];
  const seenIds = new Set<string>(),
    seenCursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await queryBackendRead(
      backend,
      "calendar_get_v1",
      {
        client_api_version: 1,
        request_id: uuidv7(),
        org_id: scope.orgId,
        center_id: scope.centerId,
        interval: { ...interval },
        ...(resource ? { resource } : {}),
        ...(filters.roomId && filters.instructorId
          ? { resource_person_id: filters.instructorId }
          : {}),
        include_session_summary: true,
        include_series: true,
        ...(projection.managementLabels ? { include_management_labels: true } : {}),
        page: { limit: 50, sort: "starts_at_asc", ...(cursor ? { cursor } : {}) },
      },
      signal,
    );
    temporal.Instant.from(page.as_of);
    asOf.push(page.as_of);
    for (const item of page.items) {
      const itemStart = temporal.Instant.from(item.starts_at),
        itemEnd = temporal.Instant.from(item.ends_at);
      const key = `${item.type}:${item.id}`;
      if (
        !item.id ||
        item.center_id !== scope.centerId ||
        !["session", "event"].includes(item.type) ||
        seenIds.has(key) ||
        temporal.Instant.compare(itemStart, itemEnd) >= 0 ||
        temporal.Instant.compare(itemStart, end) >= 0 ||
        temporal.Instant.compare(itemEnd, start) <= 0
      )
        throw new Error("SCHEDULE_CALENDAR_UNAVAILABLE");
      seenIds.add(key);
      calendar.push(item);
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && seenCursors.has(cursor)) throw new Error("SCHEDULE_CURSOR_UNAVAILABLE");
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  const items = calendar.filter(
    (item) =>
      projection.sessionsStartingAfter === undefined ||
      (item.type === "session" && Date.parse(item.starts_at) > projection.sessionsStartingAfter),
  );
  const entries: ScheduleReadItem[] = [];
  // The optional summary is authorized on the same page as the session capacity.
  // The exact reader still resolves rows without the projection.
  for (let index = 0; index < items.length; index += 4) {
    entries.push(
      ...(await Promise.all(
        items.slice(index, index + 4).map(async (item): Promise<ScheduleReadItem> => {
          if (item.type === "event") return { type: "event", item };
          const summary = calendarSessionProjection(item);
          if (summary) return { type: "session", item, session: summary };
          const session = sessionIdentity(
            await queryBackendRead(
              backend,
              "session_get_v1",
              {
                client_api_version: 1,
                request_id: uuidv7(),
                org_id: scope.orgId,
                center_id: scope.centerId,
                session_id: item.id,
              },
              signal,
            ),
            item.id,
          );
          if (
            !temporal.Instant.from(session.starts_at).equals(
              temporal.Instant.from(item.starts_at),
            ) ||
            !temporal.Instant.from(session.ends_at).equals(temporal.Instant.from(item.ends_at))
          )
            throw new Error("SCHEDULE_CALENDAR_CHANGED");
          return { type: "session", item, session };
        }),
      )),
    );
  }
  signal?.throwIfAborted();
  return { entries, reads: [{ resource, asOf }] };
}

async function readActiveReservations(
  scope: ClientScope,
  sessionId: string,
  readContext: AccountReadContext,
  details?: { include_source_summary: true; include_person_display_names: true },
) {
  const backend = await gatheringBackend(scope, undefined, readContext);
  const rows: ReservationView[] = [],
    cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await queryBackendRead(
      backend,
      "reservation_list_v1",
      {
        client_api_version: 1,
        request_id: uuidv7(),
        org_id: scope.orgId,
        center_id: scope.centerId,
        session_id: sessionId,
        ...details,
        page: { limit: 50, sort: "created_at_asc", ...(cursor ? { cursor } : {}) },
      },
      readContext.signal,
    );
    for (const row of page.items) {
      if (row.session_id !== sessionId) throw new Error("SCHEDULE_INVALID");
      if (row.state === "active") rows.push(row);
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("SCHEDULE_CURSOR_UNAVAILABLE");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return rows;
}

export async function readScheduleDraftMembers(
  scope: ClientScope,
  sessionId: string,
  readContext: AccountReadContext,
) {
  const rows = await readActiveReservations(scope, sessionId, readContext);
  return new Set(rows.map((row) => row.person_id)).size;
}

export interface SeriesMember {
  id: string;
  name?: string;
  /** Credits that come back, or reservations that return none. */
  count: number;
}

/** Who loses a place when the sessions are cancelled, split by whether a credit comes back. */
export async function readSeriesMembers(
  scope: ClientScope,
  sessionIds: string[],
  readContext: AccountReadContext,
) {
  const details = { include_source_summary: true, include_person_display_names: true } as const;
  const rows = (
    await Promise.all(
      sessionIds.map((id) => readActiveReservations(scope, id, readContext, details)),
    )
  ).flat();
  const returned = new Map<string, SeriesMember>(),
    kept = new Map<string, SeriesMember>();
  for (const { person_id: id, person_display_name: name, source_summary: source } of rows) {
    // Without the source nobody can tell whether a credit comes back.
    if (!source || source.status === "restricted" || source.status === "not_enabled")
      throw new Error("SCHEDULE_CREDITS_UNAVAILABLE");
    const credit = source.status === "available" ? source.lesson_credit : undefined;
    const credits = credit && credit.state !== "released" ? Number(credit.quantity) : 0;
    const group = credits ? returned : kept;
    group.set(id, { id, name, count: (group.get(id)?.count ?? 0) + (credits || 1) });
  }
  return { returned: [...returned.values()], kept: [...kept.values()] };
}

export async function readScheduleHasFutureSessions(
  scope: ClientScope,
  sessionId: string,
  readContext: AccountReadContext,
) {
  const backend = await gatheringBackend(scope, undefined, readContext);
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await queryBackendRead(
      backend,
      "management_state_get_v1",
      {
        client_api_version: 1,
        request_id: uuidv7(),
        org_id: scope.orgId,
        center_id: scope.centerId,
        operation: "session_change_preview_v1",
        selector: {
          operation: "session_change_preview_v1",
          key: { session_id: sessionId, scope: "this_and_future" },
        },
        page: { limit: 50, ...(cursor ? { cursor } : {}) },
      },
      readContext.signal,
    );
    if (
      page.items.some((item) => {
        const current = item.current;
        return (
          item.exists &&
          item.state === "planned" &&
          item.entity?.type === "sessions" &&
          item.entity.id !== sessionId &&
          current?.operation === "session_change_preview_v1" &&
          current.values.session_id === item.entity.id &&
          Date.parse(current.values.patch?.interval?.starts_at ?? "") > Date.parse(page.as_of)
        );
      })
    )
      return true;
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("SCHEDULE_CURSOR_UNAVAILABLE");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return false;
}

export async function readScheduleEditor(
  scope: ClientScope,
  sessionId: string,
  readContext?: AccountReadContext,
  access: ScheduleAccess = "decide",
  /** The known start lets an upcoming session read its edit projection in the same request. */
  startsAt?: string,
) {
  const backend = await gatheringBackend(scope, readContext?.signal, readContext);
  const readProjection = () =>
    backend
      .call(
        "management_state_get_v1",
        managementStateRequest(
          scope,
          {
            operation: "session_change_preview_v1",
            key: { session_id: sessionId, scope: "single" },
          },
          { limit: 1 },
        ),
      )
      .catch((error: unknown) => {
        // Missing scheduling policy must not hide an independently readable session.
        if (error instanceof BackendError && error.code === "POLICY_NOT_CONFIGURED") return null;
        throw error;
      });
  const [source, early] = await Promise.all([
    backend.call("session_get_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: scope.orgId,
      center_id: scope.centerId,
      session_id: sessionId,
      include_room_labels: true,
      include_title: true,
      include_series: true,
    }),
    access !== "view" && Date.parse(startsAt ?? "") > Date.now() ? readProjection() : undefined,
  ]);
  const session = sessionIdentity(source, sessionId);
  if (access === "view" || Date.parse(session.starts_at) <= Date.now())
    return { session, resources: null };
  const page = early === undefined ? await readProjection() : early;
  if (!page) return { session, resources: null };
  const item = page.items[0];
  const versions = item?.versions.filter(
    (entry) => entry.entity.type === "sessions" && entry.entity.id === sessionId,
  );
  if (
    page.items.length !== 1 ||
    page.next_cursor ||
    !item?.exists ||
    item.entity?.type !== "sessions" ||
    item.entity.id !== sessionId ||
    item.current?.operation !== "session_change_preview_v1" ||
    item.current.values.session_id !== sessionId ||
    versions?.length !== 1 ||
    versions[0]?.version !== session.version ||
    !Array.isArray(item.current.values.patch?.resources)
  )
    throw new Error("SCHEDULE_EDITOR_UNAVAILABLE");
  return { session, resources: item.current.values.patch.resources };
}

export async function readScheduleReplacements(
  scope: ClientScope,
  replacesId: string,
  readContext?: AccountReadContext,
) {
  const backend = await gatheringBackend(scope, undefined, readContext);
  const items: { id: string; version: number; state: SessionView["state"]; interval: Interval }[] =
    [];
  const ids = new Set<string>(),
    cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await backend.call("management_state_get_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: scope.orgId,
      center_id: scope.centerId,
      operation: "replacement_session_create_v1",
      selector: { operation: "replacement_session_create_v1", key: { replaces_id: replacesId } },
      page: { limit: 50, ...(cursor ? { cursor } : {}) },
    });
    for (const item of page.items) {
      const values =
        item.current?.operation === "replacement_session_create_v1"
          ? item.current.values
          : undefined;
      const version = item.versions.filter(
        (row) => row.entity.type === "sessions" && row.entity.id === item.entity?.id,
      );
      if (
        !item.exists ||
        item.entity?.type !== "sessions" ||
        ids.has(item.entity.id) ||
        values?.replaces_id !== replacesId ||
        !values.interval ||
        version.length !== 1 ||
        !Number.isSafeInteger(version[0]!.version) ||
        version[0]!.version < 1 ||
        (item.state !== "planned" && item.state !== "occurred" && item.state !== "cancelled") ||
        !Number.isFinite(Date.parse(values.interval.starts_at)) ||
        !Number.isFinite(Date.parse(values.interval.ends_at)) ||
        Date.parse(values.interval.starts_at) >= Date.parse(values.interval.ends_at)
      )
        throw new Error("SCHEDULE_REPLACEMENT_UNAVAILABLE");
      ids.add(item.entity.id);
      items.push({
        id: item.entity.id,
        version: version[0]!.version,
        state: item.state,
        interval: values.interval,
      });
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("SCHEDULE_CURSOR_UNAVAILABLE");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return items;
}
