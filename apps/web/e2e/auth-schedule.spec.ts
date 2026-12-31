import { backendReads, carriesRead } from "./opening-reads.js";
import { returnToStalePage } from "./stale-return.js";
import { expectCompletion } from "./completion.js";
import { authBuildAsset } from "./static-assets.js";
import {
  activate,
  attemptOutsideDismissal,
  hasTouchInput,
  scrollTouchRegion,
  closeWithDevice,
} from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import type { i18n as I18n } from "i18next";
import type {
  CalendarItem,
  MemberLessonDiscovery,
  Permission,
  RequestSessionChangePreview,
  SchedulePreviewItem,
  SessionView,
  SessionSeries,
} from "@ftksaas/api-contracts";
import { mockStudio, selfScope, studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import common from "../src/i18n/common.ts";
import { event } from "./events-fixture.js";

const scheduleUrl = `${origin}/o/${I.org}/c/${I.center}/schedule`;

const weeklySeries = {
  kind: "weekly",
  program_version_id: "019a7b00-0000-7000-8000-000000000098",
  ordinal: 2,
  total: 4,
  weekdays: [1],
  local_start: "09:00:00",
  timezone: "Europe/Istanbul",
  scheduled_on: "2026-11-16",
  last_session_on: "2026-11-30",
} satisfies SessionSeries;

async function scheduleFixture(
  page: Page,
  {
    withSession = false,
    verifiedInstructor = false,
    managed = false,
    series = false,
    weekStart = "monday",
    withEvent = false,
    dragCase = false,
    visitAccount = false,
    pastSession = false,
    paired = false,
    accountTimezone,
    staff,
  }: {
    withSession?: boolean;
    verifiedInstructor?: boolean;
    managed?: boolean;
    series?: boolean;
    weekStart?: "monday" | "sunday";
    withEvent?: boolean;
    dragCase?: boolean;
    visitAccount?: boolean;
    pastSession?: boolean;
    paired?: boolean;
    accountTimezone?: string;
    /** Staff with these grants instead of the owner. */
    staff?: Permission[];
  } = {},
) {
  if (withSession && !withEvent && !dragCase && !series)
    await page.clock.setFixedTime(
      new Date(pastSession ? "2026-11-16T08:00:00Z" : "2026-11-16T05:59:00Z"),
    );
  const fixture = await mockStudio(page);
  fixture.disciplineDefaults.paired = paired;
  fixture.native.weekStart = weekStart;
  if (accountTimezone) fixture.native.timeZoneName = accountTimezone;
  if (staff) fixture.self = selfScope("staff", staff);
  if (verifiedInstructor) fixture.roles[0]!.accountAccessGranted = true;
  let session: SessionView | undefined, future: SessionView | undefined;
  if (series) {
    const personId = "019a7b00-0000-7000-8000-000000000096";
    fixture.people.push({
      ...structuredClone(fixture.people[0]!),
      id: personId,
      display_name: "İkinci sentetik eğitmen",
    });
    fixture.roles.push({
      id: "019a7b00-0000-7000-8000-000000000097",
      personId,
      active: true,
      version: 1,
      accountAccessGranted: true,
    });
  }
  const writes: string[] = [];
  const reads: string[] = [];
  const eventReads: Record<string, unknown>[] = [];
  let eventDenied = false;
  const group = {
    /** Haftalık üyelik; `active` false ise bu seansta yeri yoktur. */
    weekly: false,
    active: false,
    version: 1,
    lostReply: false,
    creates: [] as Record<string, unknown>[],
    cancels: [] as Record<string, unknown>[],
    effects: 0,
    paged: false,
    rosterReads: [] as { cursor?: string; active: boolean }[],
  };
  const saleId = "019a7b00-0000-7000-8000-000000000086",
    reservationId = "019a7b00-0000-7000-8000-000000000087";
  const groupKeys = new Set<string>();
  /** Extra facts the next change previews report. */
  const previewEffect: { notify_member_count?: number } = {};
  /** People holding an active seat, for panels that count them. */
  const roster: string[] = [];
  const changes: Record<string, unknown>[] = [];
  const previews: RequestSessionChangePreview[] = [];
  let reviewed: { id: string; token: string; sessions: SchedulePreviewItem[] } | undefined;
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const operation = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const request = route.request().postDataJSON();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.role } });
    if (withEvent && operation === "event_get_v1") {
      eventReads.push(request);
      if (eventDenied)
        return route.fulfill({
          status: 403,
          json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.role } },
        });
      return send({ ...event, state: "published" });
    }
    if (managed && operation === "session_change_preview_v1") {
      previews.push(request);
      const affected = [
        session!,
        ...(request.scope === "this_and_future" && future ? [future] : []),
      ];
      const delta = request.patch.interval
        ? Date.parse(request.patch.interval.starts_at) - Date.parse(session!.starts_at)
        : 0;
      const duration = request.patch.interval
        ? Date.parse(request.patch.interval.ends_at) - Date.parse(request.patch.interval.starts_at)
        : 3600000;
      reviewed = {
        id: `019a7b00-0000-7000-8000-${String(900 + previews.length).padStart(12, "0")}`,
        token: `synthetic-change-${previews.length}`,
        sessions: affected.map((row) => ({
          session_id: row.id,
          expected_version: row.version,
          interval: {
            starts_at: new Date(Date.parse(row.starts_at) + delta).toISOString(),
            ends_at: new Date(Date.parse(row.starts_at) + delta + duration).toISOString(),
          },
          resources: request.patch.resources ?? [{ kind: "room", id: I.room }],
          assignments: request.patch.assignments ?? row.assignments,
          capacity: request.patch.capacity ?? { total: row.capacity.total },
        })),
      };
      return send({
        ...reviewed,
        ...previewEffect,
        scope_hash: "synthetic",
        expires_at: "2099-01-01T00:00:00Z",
        blockers: [],
        effects: [],
        dependencies: {
          versions: affected.map((row) => ({
            entity: { type: "sessions", id: row.id },
            version: row.version,
          })),
          policy_hashes: [],
          permission_hash: "synthetic",
        },
      });
    }
    if (managed && operation === "session_change_apply_v1") {
      changes.push(request);
      expect(request.preview).toEqual({ id: reviewed!.id, token: reviewed!.token });
      expect(request).not.toHaveProperty("notify_members");
      for (const item of reviewed!.sessions) {
        const target = [session, future].find((row) => row?.id === item.session_id)!;
        target.version++;
        target.starts_at = item.interval.starts_at;
        target.ends_at = item.interval.ends_at;
        target.assignments = structuredClone(item.assignments);
        target.capacity.total = item.capacity.total;
        target.capacity.remaining = item.capacity.total - target.capacity.held;
        if (item.capacity.categories) {
          target.capacity.categories = item.capacity.categories;
          target.capacity.category_remaining = item.capacity.categories;
        }
      }
      return send({ primary_id: session!.id, changed: [], jobs: [] });
    }
    if (
      managed &&
      operation === "management_state_get_v1" &&
      request.operation === "replacement_session_create_v1"
    ) {
      expect(request.selector.key.replaces_id).toBe(session!.id);
      return send({
        items: [
          {
            operation: "replacement_session_create_v1",
            entity: { type: "sessions", id: "019a7b00-0000-7000-8000-000000000088" },
            exists: true,
            state: "planned",
            versions: [
              {
                entity: { type: "sessions", id: "019a7b00-0000-7000-8000-000000000088" },
                version: 2,
              },
            ],
            current: {
              operation: "replacement_session_create_v1",
              values: {
                replaces_id: session!.id,
                interval: { starts_at: session!.starts_at, ends_at: session!.ends_at },
                resources: [{ kind: "room", id: I.room }],
                capacity: { total: 12 },
              },
            },
          },
        ],
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    }
    if (operation === "calendar_get_v1") {
      reads.push(operation);
      if (withSession && !session) {
        const start = Date.parse(request.interval.starts_at) + 9 * 60 * 60 * 1000;
        session = {
          id: "019a7b00-0000-7000-8000-000000000085",
          class_id: I.lesson,
          discipline_id: I.discipline,
          format: "group",
          state: "planned",
          attendance_state: "open",
          starts_at: new Date(start).toISOString(),
          ends_at: new Date(start + 3600000).toISOString(),
          assignments: [
            { person_id: I.instructor, duty: "instructor" },
            ...(series ? [{ person_id: I.self, duty: "assistant" as const }] : []),
          ],
          version: 3,
          capacity: {
            total: 12,
            held: 2,
            remaining: 10,
            category_held: null,
            category_remaining: null,
            room_capacity: 20,
          },
        };
      }
      if (series && session && !future)
        future = {
          ...structuredClone(session),
          id: "019a7b00-0000-7000-8000-000000000095",
          starts_at: new Date(Date.parse(session.starts_at) + 86400000).toISOString(),
          ends_at: new Date(Date.parse(session.ends_at) + 86400000).toISOString(),
        };
      function occurrence(row: SessionView, title: string): CalendarItem {
        return {
          id: row.id,
          type: "session",
          center_id: I.center,
          starts_at: row.starts_at,
          ends_at: row.ends_at,
          title,
          resources: [{ kind: "room", id: I.room }],
          capacity: row.capacity,
          ...(request.include_session_summary === true
            ? {
                session_summary: {
                  state: row.state,
                  attendance_state: row.attendance_state,
                  version: row.version,
                  format: row.format,
                  class_id: row.class_id,
                  ...(request.include_series ? { series_kind: row.series?.kind ?? "unknown" } : {}),
                  assignments: row.assignments.map(({ person_id, duty }) => ({ person_id, duty })),
                },
              }
            : {}),
        };
      }
      return send({
        items: [
          ...(session ? [occurrence(session, "Sentetik program seansı")] : []),
          ...(future ? [occurrence(future, "İleri program seansı")] : []),
          ...(withEvent
            ? [
                {
                  id: event.id,
                  type: "event",
                  center_id: I.center,
                  title: event.name,
                  starts_at: event.interval.starts_at,
                  ends_at: event.interval.ends_at,
                  resources: [{ kind: "room", id: I.room }],
                },
              ]
            : []),
        ].filter(
          (item) =>
            Date.parse(item.starts_at) < Date.parse(request.interval.ends_at) &&
            Date.parse(item.ends_at) > Date.parse(request.interval.starts_at),
        ),
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    }
    if (operation === "session_get_v1") {
      reads.push(operation);
      const row = request.session_id === future?.id ? future : session;
      if (row?.series && !request.include_series) {
        const projection = { ...row };
        delete projection.series;
        return send(projection);
      }
      return send(row);
    }
    if (
      operation === "management_state_get_v1" &&
      request.operation === "reservation_cancel_v1" &&
      request.selector.key.directory === "class"
    ) {
      expect(request.selector.key.class_id).toBe(I.lesson);
      group.rosterReads.push({ cursor: request.page.cursor, active: group.active });
      return send({
        items:
          group.active || group.weekly
            ? [
                {
                  operation: "reservation_cancel_v1",
                  entity: { type: "people", id: I.self },
                  exists: true,
                  state: "active",
                  versions: [
                    { entity: { type: "reservations", id: reservationId }, version: group.version },
                  ],
                  current: null,
                  group_student: {
                    person_id: I.self,
                    display_name: "Grup öğrencisi",
                    ...(group.weekly
                      ? {
                          weekly_memberships: [
                            {
                              id: "019a7b00-0000-7000-8000-000000000197",
                              program_id: "019a7b00-0000-7000-8000-000000000099",
                              starts_at: session!.starts_at,
                              ends_at: null,
                              booking_category: null,
                            },
                          ],
                        }
                      : {}),
                    reservations: !group.active
                      ? []
                      : [
                          {
                            ...(group.weekly ? { weekly: true } : {}),
                            id: reservationId,
                            version: group.version,
                            session_id: session!.id,
                            starts_at: session!.starts_at,
                            ends_at: session!.ends_at,
                            source_sale_id: saleId,
                            state: "active",
                            mode: "priority",
                          },
                        ],
                  },
                },
              ]
            : [],
        next_cursor: group.paged && !request.page.cursor ? "group-students-next" : null,
        as_of: new Date().toISOString(),
      });
    }
    if (managed && operation === "people_list_v1" && request.student_status === "active")
      return send({
        items: [
          {
            id: I.self,
            display_name: "Grup öğrencisi",
            relationships: [{ kind: "student", center_id: I.center, state: "active" }],
            ...(request.include_member_summary
              ? {
                  member_summary: {
                    as_of: new Date().toISOString(),
                    rights: { status: "available", available_credits: "8" },
                    debt: {
                      status: "available",
                      by_currency: [{ currency: "TRY", remaining_minor: "45000" }],
                    },
                    next_lesson: { status: "available", lesson: null },
                  },
                }
              : {}),
          },
        ],
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    if (managed && operation === "entitlements_get_v1")
      return send([
        {
          sale_id: saleId,
          person_id: I.self,
          start_date: "2026-01-01",
          end_date: "2027-12-31",
          timezone: "Europe/Istanbul",
          state: "active",
          available: group.active ? 7 : 8,
          reserved: group.active ? 1 : 0,
          consumed: 0,
          deficit: 0,
          quotas: [],
          deficit_scopes: [],
          booking_mode: "priority",
          kind: "credits",
        },
      ]);
    if (dragCase && operation === "reservation_list_v1") {
      const { session_id, page } = request;
      expect([session!.id, future!.id]).toContain(session_id);
      expect(request).not.toHaveProperty("include_person_display_names");
      expect(request).not.toHaveProperty("include_source_summary");
      const row = (n: number, state: "active" | "cancelled") => ({
        id: `019a7b00-0000-7000-8000-${String(n).padStart(12, "0")}`,
        person_id: I.self,
        session_id,
        version: 1,
        state,
        mode: "flexible",
      });
      return send({
        items:
          session_id === session!.id && !page.cursor
            ? [row(192, "cancelled")]
            : [row(193, "active")],
        next_cursor: session_id === session!.id && !page.cursor ? "reservations-next" : null,
        as_of: "2026-11-16T06:00:00Z",
      });
    }
    if (operation === "reservation_list_v1" && roster.length)
      return send({
        items: roster.map((id) => ({
          id,
          person_id: id,
          session_id: session!.id,
          version: 1,
          state: "active",
          mode: "flexible",
        })),
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    if (!managed && operation === "reservation_list_v1")
      return send({ items: [], next_cursor: null, as_of: new Date().toISOString() });
    if (managed && operation === "reservation_list_v1")
      return send({
        items: group.effects
          ? [
              {
                id: reservationId,
                person_id: I.self,
                session_id: session!.id,
                version: group.version,
                state: group.active ? "active" : "cancelled",
                mode: "priority",
                ...(request.include_source_summary
                  ? {
                      source_summary: {
                        status: "available",
                        as_of: new Date().toISOString(),
                        source_sale_id: saleId,
                        product_version_id: "019ab7b0-0000-7000-8000-000000000156",
                        product_name: "Sentetik sabit grup paketi",
                        kind: "credits",
                        booking_mode: "priority",
                        sale_state: "active",
                        state: "active",
                        start_date: "2026-01-01",
                        end_date: "2027-12-31",
                        timezone: "Europe/Istanbul",
                        available_credits: group.active ? "7" : "8",
                        reserved: group.active ? "1" : "0",
                        consumed: "0",
                        sale_version: 1,
                      },
                    }
                  : {}),
              },
            ]
          : [],
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    if (managed && operation === "reservation_create_v1") {
      group.creates.push(request);
      expect(request).toMatchObject({
        person_id: I.self,
        session_id: session!.id,
        source_sale_id: saleId,
        mode: "priority",
      });
      if (!groupKeys.has(request.operation_key)) {
        groupKeys.add(request.operation_key);
        group.active = true;
        group.effects++;
        session!.version++;
        session!.capacity.held++;
        session!.capacity.remaining--;
        if (group.lostReply) {
          group.lostReply = false;
          return route.abort();
        }
      }
      return send({ primary_id: reservationId, changed: [], jobs: [] });
    }
    if (
      managed &&
      operation === "operation_status_get_v1" &&
      request.operation === "reservation_create_v1"
    ) {
      expect(request.key).toBe(group.creates[0]!.operation_key);
      return send({
        operation: "reservation_create_v1",
        key: request.key,
        status: "succeeded",
        result_reference: { type: "reservations", id: reservationId },
      });
    }
    if (
      managed &&
      operation === "management_state_get_v1" &&
      request.operation === "reservation_cancel_v1"
    )
      return send({
        items: [
          {
            operation: "reservation_cancel_v1",
            entity: { type: "reservations", id: reservationId },
            exists: true,
            state: group.active ? "active" : "cancelled",
            versions: [
              { entity: { type: "reservations", id: reservationId }, version: group.version },
            ],
            current: {
              operation: "reservation_cancel_v1",
              values: { reservation_id: reservationId },
            },
            as_of: new Date().toISOString(),
          },
        ],
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    if (managed && operation === "reservation_cancel_v1") {
      group.cancels.push(request);
      expect(request).toMatchObject({
        reservation_id: reservationId,
        expected_version: group.version,
      });
      expect(request).not.toHaveProperty("person_id");
      group.active = false;
      group.version++;
      session!.version++;
      session!.capacity.held--;
      session!.capacity.remaining++;
      return send({ primary_id: reservationId, changed: [], jobs: [] });
    }
    if (
      operation === "management_state_get_v1" &&
      request.operation === "session_change_preview_v1"
    ) {
      if (managed) {
        const target = request.selector.key.session_id === future?.id ? future! : session!;
        const scope = request.selector.key.scope;
        const asOf = dragCase ? "2026-11-16T06:00:00Z" : new Date().toISOString();
        const occurrences =
          scope === "this_and_future" && future && target.id !== future.id
            ? [target, future]
            : [target];
        return send({
          items: occurrences.map((row) => ({
            operation: "session_change_preview_v1",
            entity: { type: "sessions", id: row.id },
            exists: true,
            state: row.state,
            versions: [{ entity: { type: "sessions", id: row.id }, version: row.version }],
            current: {
              operation: "session_change_preview_v1",
              values: {
                session_id: row.id,
                scope,
                patch: {
                  interval: { starts_at: row.starts_at, ends_at: row.ends_at },
                  resources: [{ kind: "room", id: I.room }],
                  capacity: { total: row.capacity.total },
                },
              },
            },
            as_of: asOf,
          })),
          next_cursor: null,
          as_of: asOf,
        });
      }
      reads.push("editor-policy-rejection");
      return route.fulfill({
        json: {
          ok: false,
          error: { code: "POLICY_NOT_CONFIGURED", retryable: false, trace_id: I.role },
        },
      });
    }
    if (
      [
        "session_create_v1",
        "program_apply_v1",
        "session_change_apply_v1",
        "session_cancel_apply_v1",
        "replacement_session_create_v1",
      ].includes(operation)
    ) {
      writes.push(operation);
      return route.abort();
    }
    return route.fallback();
  });
  await fixture.native.seedSession(scheduleUrl);
  if (visitAccount) {
    await page.goto(`${origin}/account`);
    await expect(page).toHaveURL(`${origin}/account`);
    await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  }
  await Promise.all([
    page.waitForResponse(
      (response) => carriesRead(response.request(), "calendar_get_v1") && response.status() === 200,
    ),
    page.goto(scheduleUrl),
  ]);
  await expect(page).toHaveURL(scheduleUrl);
  const add = page.getByRole("button", { name: "Seans ekle", exact: true });
  if (staff && !staff.includes("schedule.manage")) await expect(add).toHaveCount(0);
  else await expect(add).toBeEnabled();
  await expect.poll(() => reads.includes("calendar_get_v1")).toBe(true);
  return {
    writes,
    reads,
    fixture,
    roster,
    previewEffect,
    group,
    changes,
    previews,
    eventReads,
    denyEvent() {
      eventDenied = true;
    },
    get future() {
      return future;
    },
    saleId,
    get session() {
      return session;
    },
  };
}

test("calendar uses a single visible page and reads exact detail when opening a session", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, visitAccount: true });
  const session = page.getByText("Sentetik program seansı", { exact: true });
  await expect(session).toBeVisible();
  await expect(page.locator("[data-schedule-event-id]").filter({ has: session })).toContainText(
    "Tango",
  );
  expect(state.reads).toEqual(["calendar_get_v1"]);
  await activate(session);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Tango", { exact: true })).toBeVisible();
  expect(state.reads).toEqual(["calendar_get_v1", "session_get_v1", "editor-policy-rejection"]);
});

test("returning to a stale calendar keeps its sessions visible until the new read settles", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true });
  const session = page.getByText("Sentetik program seansı", { exact: true });
  await expect(session).toBeVisible();
  const reads = state.reads.length;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    await held;
    await route.fallback();
  });
  const refresh = page.waitForRequest((request) => carriesRead(request, "calendar_get_v1"));
  await returnToStalePage(page);
  await refresh;
  const calendar = page.locator('[data-slot="card-content"]').filter({ has: session });
  await expect(calendar).toHaveAttribute("aria-busy", "true");
  await expect(session).toBeVisible();
  await expect(page.getByText("Program yükleniyor…", { exact: true })).toHaveCount(0);
  release();
  await expect(calendar).toHaveAttribute("aria-busy", "false");
  await expect(session).toBeVisible();
  expect(state.reads.length).toBeGreaterThan(reads);
  expect(state.writes).toEqual([]);
});

test("opening an upcoming session reads its detail and edit projection in one request", async ({
  page,
}) => {
  await scheduleFixture(page, { withSession: true, managed: true });
  const opened: string[][] = [];
  page.on("request", (request) => {
    const reads = backendReads(request).map(({ operation }) => operation);
    if (reads.length) opened.push(reads);
  });
  await activate(page.getByRole("button", { name: /Sentetik program seansı/ }));
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Seansı düzenle", exact: true }),
  ).toBeVisible();
  // The opened panel then reads its fixed group and members in one more request.
  await expect
    .poll(() => opened)
    .toEqual([
      ["session_get_v1", "management_state_get_v1"],
      ["management_state_get_v1", "reservation_list_v1"],
    ]);
});

/** Answers one operation with a temporary failure until it is told to stop. */
async function failReads(page: Page, operation: string) {
  const state = { failing: true, failed: 0 };
  await page.route(`**/functions/v1/backend-v1/${operation}`, async (route) => {
    if (!state.failing) return route.fallback();
    state.failed++;
    await route.fulfill({
      status: 503,
      json: {
        ok: false,
        error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.role },
      },
    });
  });
  return state;
}

test("a session that cannot be read is marked on its own card, which reads it again", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  const read = await failReads(page, "session_get_v1");
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  const unread = page.getByRole("button", { name: /Sentetik program seansı.*Yeniden dene/ });
  const retry = page.getByRole("button", { name: "Yeniden dene", exact: true });
  const panel = page.getByRole("dialog");
  await activate(card, "Enter");
  await expect(unread).toBeVisible();
  await expect(unread.locator(".lucide-repeat")).toBeVisible();
  expect(read.failed).toBe(2);
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  expect((await scanAccessibility(page, "schedule-session-unread")).violations).toEqual([]);

  read.failing = false;
  await activate(unread);
  await expect(panel.getByText("Planlandı", { exact: true })).toBeVisible();
  await expect(page.locator(".lucide-repeat")).toHaveCount(0);

  read.failing = true;
  read.failed = 0;
  await page.goto(`${scheduleUrl}?session=${state.session!.id}&action=edit`);
  await expect(unread).toBeVisible();
  expect(read.failed).toBe(2);
  read.failing = false;
  await activate(unread);
  await expect(
    panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }),
  ).toBeVisible();

  // Outside the shown week no card stands for it, so the page's own title carries the icon.
  read.failing = true;
  await page.clock.setFixedTime(new Date("2026-12-16T08:00:00Z"));
  await page.goto(`${scheduleUrl}?session=${state.session!.id}`);
  await expect(
    page.getByRole("heading", { name: "Ders programı" }).locator("xpath=following-sibling::button"),
  ).toHaveAccessibleName("Yeniden dene");
  read.failing = false;
  await activate(retry);
  await expect(panel.getByText("Geçmiş", { exact: true })).toBeVisible();
  expect(state.writes).toEqual([]);
});

test("an unread member count and member list carry the retry icon on their own row", async ({
  page,
}) => {
  await scheduleFixture(page, { withSession: true, managed: true });
  const counts = await failReads(page, "reservation_list_v1");
  const people = await failReads(page, "people_list_v1");
  await activate(page.getByRole("button", { name: /Sentetik program seansı/ }), "Enter");
  const panel = page.getByRole("dialog");
  const retry = panel.getByRole("button", { name: "Yeniden dene", exact: true });
  await activate(panel.getByRole("button", { name: "Seansı iptal et", exact: true }));
  const row = panel.getByRole("listitem").filter({ hasText: "Rezervasyonlar" });
  await expect(row.getByRole("button", { name: "Yeniden dene", exact: true })).toBeVisible();
  await expect(retry).toHaveCount(1);
  expect((await scanAccessibility(page, "schedule-count-unread")).violations).toEqual([]);
  counts.failing = false;
  await activate(retry);
  await expect(retry).toHaveCount(0);

  await activate(panel.getByRole("button", { name: "Geri", exact: true }));
  await activate(panel.getByRole("button", { name: "Üye ekle", exact: true }));
  const member = panel.locator("#group-person-label").locator("..");
  await expect(member.getByRole("button", { name: "Yeniden dene", exact: true })).toBeVisible();
  await expect(retry).toHaveCount(1);
  people.failing = false;
  await activate(retry);
  await expect(retry).toHaveCount(0);
  await expect(panel.getByRole("radio", { name: /Grup öğrencisi/ })).toBeEnabled();
});

test("a temporary calendar failure is read twice, keeps the sessions and offers one retry icon", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  await expect(card).toHaveCSS("cursor", "grab");
  const retry = page.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toHaveCount(0);
  let failure: "TEMPORARY_FAILURE" | "FORBIDDEN" | undefined = "TEMPORARY_FAILURE";
  let failed = 0;
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    if (!failure) return route.fallback();
    failed++;
    await route.fulfill({
      status: failure === "FORBIDDEN" ? 403 : 503,
      json: {
        ok: false,
        error: { code: failure, retryable: failure !== "FORBIDDEN", trace_id: I.role },
      },
    });
  });
  await returnToStalePage(page);
  await expect(retry).toBeVisible();
  expect(failed).toBe(2);
  await expect(card).toBeVisible();
  await expect(
    page.getByText(/^16 - 22 Kasım 2026$/).locator("xpath=following-sibling::button"),
  ).toHaveAccessibleName("Yeniden dene");
  await expect(page.getByText("Okunamadı", { exact: true })).toHaveCount(0);
  await card.press("Shift+ArrowDown");
  await expect(card).toContainText("09:00 - 10:00");
  expect((await scanAccessibility(page, "schedule-read-retry")).violations).toEqual([]);

  failure = undefined;
  const retried: string[] = [];
  page.on("request", (request) => {
    retried.push(...backendReads(request).map(({ operation }) => operation));
  });
  await activate(retry);
  await expect(retry).toHaveCount(0);
  await expect(card).toBeVisible();
  expect(retried).toEqual(["calendar_get_v1"]);

  failure = "FORBIDDEN";
  failed = 0;
  await returnToStalePage(page);
  await expect(card).toHaveCount(0);
  expect(failed).toBe(1);
  expect(state.writes).toEqual([]);
});

test("changing the room keeps the week's sessions until the filtered read arrives", async ({
  page,
}) => {
  await scheduleFixture(page, { withSession: true });
  const session = page.getByText("Sentetik program seansı", { exact: true });
  await expect(session).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    await held;
    await route.fallback();
  });
  const filtered = page.waitForRequest((request) => carriesRead(request, "calendar_get_v1"));
  await page.getByRole("combobox", { name: "Salon", exact: true }).selectOption(I.room);
  await filtered;
  await expect(session).toBeVisible();
  await expect(page.getByText("Program yükleniyor…", { exact: true })).toHaveCount(0);
  release();
  await expect(page.locator('[data-slot="card-content"]').filter({ has: session })).toHaveAttribute(
    "aria-busy",
    "false",
  );
});

test("choosing an instructor reads their hours with the calendar and shows what falls outside them", async ({
  page,
}) => {
  await scheduleFixture(page, { withSession: true, managed: true });
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  await expect(card).toBeVisible();
  const read = await failReads(page, "management_state_get_v1");
  const requests: string[][] = [];
  page.on("request", (request) => {
    const reads = backendReads(request).map(({ operation }) => operation);
    if (reads.length) requests.push(reads);
  });
  const instructor = page.getByRole("combobox", { name: "Eğitmen", exact: true });
  await instructor.selectOption(I.instructor);
  const summary = page.getByRole("group", { name: "Örnek Eğitmen", exact: true });
  await expect(summary).toContainText("Bu hafta 1 seans, 1 sa 0 dk");
  const retry = summary.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(card).toBeVisible();
  await expect(summary).not.toContainText("uygunluk");
  expect(requests[0]!.toSorted()).toEqual([
    "calendar_get_v1",
    "management_state_get_v1",
    "management_state_get_v1",
  ]);
  expect(requests.flat().filter((operation) => operation === "calendar_get_v1")).toHaveLength(1);

  read.failing = false;
  await activate(retry);
  await expect(summary).toContainText("1 seans uygunluk, izin ya da kapanış dışında");
  await expect(retry).toHaveCount(0);
  await expect(page.locator(".schedule-unavailable")).toHaveCount(4);
  expect((await scanAccessibility(page, "schedule-instructor")).violations).toEqual([]);

  await activate(page.getByRole("radio", { name: "Gün", exact: true }));
  await expect(summary).toContainText("Bu gün 1 seans");
  await instructor.selectOption("");
  await expect(summary).toHaveCount(0);
  await expect(page.locator(".schedule-unavailable")).toHaveCount(0);
});

test("a week that cannot be read leaves the other periods within reach", async ({ page }) => {
  await scheduleFixture(page, { withSession: true });
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  await expect(card).toBeVisible();
  await failReads(page, "calendar_get_v1");
  await activate(page.getByRole("button", { name: "Sonraki dönem", exact: true }));
  await expect(page.getByText("Okunamadı", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Önceki dönem", exact: true }));
  await expect(card).toBeVisible();
  await expect(page.getByText("Okunamadı", { exact: true })).toHaveCount(0);
});

test("opening a day of the shown week keeps its sessions until the day's own read arrives", async ({
  page,
}) => {
  await scheduleFixture(page, { withSession: true });
  const session = page.getByText("Sentetik program seansı", { exact: true });
  await expect(session).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    await held;
    await route.fallback();
  });
  const day = page.waitForRequest((request) => carriesRead(request, "calendar_get_v1"));
  await activate(page.getByRole("radio", { name: "Gün", exact: true }));
  await day;
  await expect(session).toBeVisible();
  await expect(page.getByText("Program yükleniyor…", { exact: true })).toHaveCount(0);
  release();
  await expect(page.locator('[data-slot="card-content"]').filter({ has: session })).toHaveAttribute(
    "aria-busy",
    "false",
  );
});

test("opening the page keeps its heading and calendar card in place while it reads", async ({
  page,
}) => {
  await scheduleFixture(page, { withSession: true });
  const session = page.getByText("Sentetik program seansı", { exact: true });
  await expect(session).toBeVisible();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    await held;
    await route.fallback();
  });
  // WebKit reports no layout shift; there only the measured boxes are compared.
  await page.addInitScript(`globalThis.shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) globalThis.shift += entry.value;
    }).observe({ type: "layout-shift", buffered: true });`);
  await page.reload();
  const loading = page.getByRole("status").filter({ hasText: "Program yükleniyor…" });
  await expect(loading).toHaveCSS("opacity", "1");
  const heading = page.getByRole("heading", { name: "Ders programı", exact: true });
  const card = page.locator('[data-slot="card"]').filter({ has: page.getByRole("radio") });
  const before = [await heading.boundingBox(), await card.boundingBox()];
  release();
  await expect(session).toBeVisible();
  await expect(loading).toHaveCount(0);
  expect([await heading.boundingBox(), await card.boundingBox()]).toEqual(before);
  expect(await page.evaluate<number>("globalThis.shift")).toBeLessThan(0.1);
});

test("a weekly series is previewed, saved and reread in the account time zone, not the center's", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-16T06:00:00Z"));
  await scheduleFixture(page, { verifiedInstructor: true, accountTimezone: "America/New_York" });
  const id = "019a7b00-0000-7000-8000-000000000116";
  const interval = { starts_at: "2026-11-17T23:30:00Z", ends_at: "2026-11-18T00:30:00Z" };
  const preview = {
    id: "019a7b00-0000-7000-8000-000000000117",
    token: "synthetic-zone-preview",
  };
  const occurrence = {
    class_id: I.lesson,
    format: "group",
    state: "planned",
    attendance_state: "open",
    version: 1,
    assignments: [{ person_id: I.instructor, duty: "instructor" }],
  } satisfies CalendarItem["session_summary"];
  const capacity: SessionView["capacity"] = {
    total: 12,
    held: 0,
    remaining: 12,
    category_held: null,
    category_remaining: null,
    room_capacity: 20,
  };
  const schedules: unknown[] = [];
  let saved = false;
  await page.route("**/functions/v1/backend-v1/program_preview_v1", async (route) => {
    schedules.push(route.request().postDataJSON().schedule);
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          ...preview,
          scope_hash: "synthetic-zone-scope",
          expires_at: "2030-01-01T00:00:00Z",
          dependencies: { versions: [] },
          effects: [],
          blockers: [],
          sessions: [{ session_id: id, interval }],
        },
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/program_apply_v1", async (route) => {
    expect(route.request().postDataJSON().preview).toEqual(preview);
    saved = true;
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: { primary_id: "019a7b00-0000-7000-8000-000000000118", changed: [], jobs: [] },
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/session_get_v1", async (route) => {
    const data = { id, discipline_id: I.discipline, ...occurrence, ...interval, capacity };
    await route.fulfill({ json: { ok: true, trace_id: I.role, data } });
  });
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    if (!saved) return route.fallback();
    const item: CalendarItem = {
      id,
      type: "session",
      center_id: I.center,
      ...interval,
      title: "New York serisi",
      resources: [{ kind: "room", id: I.room }],
      capacity,
      session_summary: {
        ...occurrence,
        ...(route.request().postDataJSON().include_series ? { series_kind: "weekly" } : {}),
      },
    };
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: { items: [item], next_cursor: null, as_of: "2026-11-16T06:00:00Z" },
      },
    });
  });
  await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
  const panel = page.getByRole("dialog");
  const date = panel.locator("#schedule-create-date");
  const time = panel.locator("#schedule-create-time");
  const submit = panel.getByRole("button", { name: common.schedule.previewSessions, exact: true });
  const sunday = panel.getByRole("button", { name: "Paz", exact: true });
  await activate(panel.getByRole("radio", { name: "Haftalık seri", exact: true }));
  await panel.locator("#schedule-create-class").selectOption(I.lesson);
  await panel.locator("#schedule-create-instructor").selectOption(I.instructor);
  await panel.locator("#schedule-create-room").selectOption(I.room);
  await panel.locator("#schedule-create-capacity").fill("12");
  await panel.locator("#schedule-create-weeks").fill("1");
  await activate(sunday);

  // New York skips 02:30 on 14 March 2027 and repeats 01:30 on 7 November 2027; Istanbul does neither.
  await date.fill("2027-03-14");
  await time.fill("02:30");
  await activate(submit);
  await expect(panel.getByText(common.schedule.timeGap, { exact: true })).toBeVisible();
  await date.fill("2027-11-07");
  await time.fill("01:30");
  await activate(submit);
  await expect(panel.getByText(common.schedule.timeAmbiguous, { exact: true })).toBeVisible();
  expect(schedules).toEqual([]);
  await panel.getByRole("combobox", { name: /saat seçimi/ }).selectOption("-05:00");
  await activate(submit);
  await expect.poll(() => schedules).toHaveLength(1);
  expect(schedules[0]).toMatchObject({
    timezone: "America/New_York",
    weekdays: [7],
    local_start: "01:30:00",
    offset_choices: [{ date: "2027-11-07", offset_minutes: -300 }],
  });

  schedules.length = 0;
  await activate(sunday);
  await activate(panel.getByRole("button", { name: "Sal", exact: true }));
  await date.fill("2026-11-17");
  await time.fill("18:30");
  await activate(submit);
  await expect(panel.getByRole("region", { name: "Oluşacak seanslar", exact: true })).toContainText(
    "17 Kas 2026 18:30",
  );
  expect(schedules).toMatchObject([
    { timezone: "America/New_York", weekdays: [2], local_start: "18:30:00" },
  ]);
  await activate(panel.getByRole("button", { name: "Seriyi oluştur (1 seans)", exact: true }));
  await expectCompletion(page, common.schedule.completed.series_one, panel);
  await expect(page.getByRole("button", { name: /New York serisi/ })).toContainText(
    "18:30 - 19:30",
  );
  await expect(page.getByRole("button", { name: /New York serisi.*Haftalık seri/ })).toBeVisible();
});

test("a session card on a phone keeps its whole occupancy count visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await scheduleFixture(page, { withSession: true });
  const card = page.locator("[data-schedule-event-id]").filter({ hasText: "Sentetik program" });
  const count = card.getByText(/^\d+\/\d+$/);
  await expect(count).toBeVisible();
  await expect
    .poll(async () => {
      const [inner, outer] = await Promise.all([count.boundingBox(), card.boundingBox()]);
      return inner && outer ? inner.x + inner.width <= outer.x + outer.width : false;
    })
    .toBe(true);
});

test("a single session shows its resulting time before it is created", async ({ page }) => {
  const state = await scheduleFixture(page, {
    verifiedInstructor: true,
    accountTimezone: "America/New_York",
  });
  await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
  const panel = page.getByRole("dialog");
  const result = panel.getByRole("region", { name: "Oluşacak seanslar", exact: true });
  await expect(result).toHaveCount(0);
  await panel.locator("#schedule-create-class").selectOption(I.lesson);
  await panel.locator("#schedule-create-room").selectOption(I.room);
  await expect(
    panel.locator('[data-slot="field"]:has(> div > [for="schedule-create-capacity"])'),
  ).toContainText("Oda sınırı 20");
  await panel.locator("#schedule-create-duration").fill("90");
  await panel.locator("#schedule-create-date").fill("2027-03-14");
  // New York jumps from 02:00 to 03:00 that night, so 90 minutes end at 04:00 on the clock.
  await panel.locator("#schedule-create-time").fill("01:30");
  await expect(result).toContainText("Paz 14 Mar 2027 01:30 - 04:00");
  await expect(result).toContainText("Ana salon");
  await panel.locator("#schedule-create-time").fill("02:30");
  await expect(result).toHaveCount(0);
  expect((await scanAccessibility(page, "schedule-create-single")).violations).toEqual([]);
  expect(state.writes).toEqual([]);
});

test("upcoming session keeps target summary actions and supports keyboard draft moves", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.session!.series = weeklySeries;
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  await expect(card).toHaveCSS("cursor", "grab");
  await activate(card, "Enter");

  const panel = page.getByRole("dialog");
  await expect(panel.getByText("Planlandı", { exact: true })).toBeVisible();
  await expect(panel.getByText("Haftalık seri · 2 / 4", { exact: true })).toBeVisible();
  await expect(panel.getByText("Her Pzt 09:00", { exact: true })).toBeVisible();
  await expect(panel.getByText("Son seans 30 Kas 2026", { exact: true })).toBeVisible();
  await expect(panel.getByText(/Pzt 16 Kas, 09:00 - 10:00/)).toBeVisible();
  await expect(panel.getByText("10 yer boş", { exact: true })).toBeVisible();
  await expect(panel.getByText("Oda sınırı 20", { exact: true })).toBeVisible();
  const footer = panel.locator('[data-slot="sheet-footer"]');
  await expect(footer.getByRole("button")).toHaveText([
    "Seansı iptal et",
    "Eğitmeni değiştir",
    "Düzenle",
  ]);
  await expect(
    panel.getByRole("button", { name: "Seans sayfasını aç", exact: true }),
  ).toBeVisible();
  await activate(footer.getByRole("button", { name: "Seansı düzenle", exact: true }));
  await expect(
    panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }),
  ).toBeVisible();
  const dayField = panel.locator('[data-slot="field"]:has(#schedule-session-day)');
  await expect(dayField).toHaveCSS("row-gap", "4px");
  const timingGrid = panel.locator('[data-slot="field-group"].grid:has(#schedule-session-time)');
  await expect(timingGrid).toHaveCSS("row-gap", "12px");
  await expect(timingGrid).toHaveCSS("column-gap", "16px");
  expect((await scanAccessibility(page, "schedule-upcoming-edit")).violations).toEqual([]);
  await activate(panel.getByRole("button", { name: "Geri", exact: true }));
  await activate(panel.getByRole("button", { name: "Kapat", exact: true }));
  await expect(panel).toHaveCount(0);

  await card.press("Shift+ArrowUp");
  await expect(page.getByRole("alert")).toHaveText("Seans buraya taşınamaz.");
  await expect(card).toContainText("09:00 - 10:00");
  await card.press("Shift+ArrowDown");
  await expect(card).toContainText("09:15 - 10:15");
  await expect(card).toBeFocused();
  await activate(card, "Enter");
  await expect(panel.getByText(/Bu seansta kaydedilmemiş bir taşıma var/)).toBeVisible();
  await expect(
    footer.getByRole("button", { name: "Eğitmeni değiştir", exact: true }),
  ).toBeDisabled();
  expect(state.previews).toHaveLength(0);
  expect(state.writes).toHaveLength(0);
});

test("verified single and unknown scheduling origins stay distinct", async ({ page }) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.session!.series = { kind: "single" };
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  const panel = page.getByRole("dialog");

  await activate(card, "Enter");
  await expect(panel.getByText("Tek seans", { exact: true })).toBeVisible();
  await expect(card).not.toHaveAccessibleName(/Haftalık seri/);
  await expect(panel.getByText("Sabit grup", { exact: true })).toHaveCount(0);
  await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
  await expect(panel.getByRole("radiogroup", { name: "Değişiklik kapsamı" })).toHaveCount(0);

  state.session!.series = { kind: "unknown" };
  await page.reload();
  await activate(card, "Enter");
  await expect(panel.getByText("Planlandı", { exact: true })).toBeVisible();
  await expect(panel.getByText("Tek seans", { exact: true })).toHaveCount(0);
  await expect(panel.getByText(/Haftalık seri/)).toHaveCount(0);
  expect(state.previews).toHaveLength(0);
  expect(state.writes).toHaveLength(0);
});

test("elapsed planned session opens a read-only summary by keyboard or touch", async ({ page }) => {
  const state = await scheduleFixture(page, { withSession: true, pastSession: true });
  state.session!.series = weeklySeries;
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS("box-shadow", "none");
  await expect(card).toHaveCSS("cursor", "default");
  await activate(card, "Enter");

  const panel = page.getByRole("dialog");
  await expect(panel.getByText("Geçmiş", { exact: true })).toBeVisible();
  await expect(panel.getByText("Haftalık seri · 2 / 4", { exact: true })).toBeVisible();
  await expect(panel.getByText("Geçmiş seans değiştirilemez.", { exact: true })).toBeVisible();
  await expect(panel.getByText("10 yer boş", { exact: true })).toBeVisible();
  await expect(panel.getByText("Sabit grup", { exact: true })).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: /Seansı düzenle|Eğitmeni değiştir|Seansı iptal et/ }),
  ).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Yoklamayı aç", exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "schedule-elapsed-summary")).violations).toEqual([]);
  expect(state.reads).toEqual(["calendar_get_v1", "session_get_v1"]);
  expect(state.writes).toEqual([]);

  await page.goto(`${scheduleUrl}?session=${state.session!.id}&action=edit`);
  await expect(panel.getByText("Geçmiş seans değiştirilemez.", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true })).toHaveCount(
    0,
  );
  expect(state.reads).not.toContain("editor-policy-rejection");
});

test("management calendar reads the week defined by the active locale", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T12:00:00Z"));
  const intervals: { starts_at: string; ends_at: string }[] = [];
  page.on("request", (request) => {
    for (const read of backendReads(request))
      if (read.operation === "calendar_get_v1")
        intervals.push((read.request as { interval: (typeof intervals)[number] }).interval);
  });
  const state = await scheduleFixture(page, { weekStart: "sunday" });
  const days = page.getByRole("region", { name: "Program günleri", exact: true });
  await expect(days.getByText("Paz", { exact: true })).toBeVisible();
  const firstDay = days.getByRole("columnheader").first();
  await expect(firstDay.getByText("Pzt", { exact: true })).toBeVisible();
  await expect
    .poll(() => intervals.at(-1))
    .toEqual({
      starts_at: "2026-11-15T21:00:00.000Z",
      ends_at: "2026-11-22T21:00:00.000Z",
    });

  await page.evaluate(async (modulePath) => {
    const { i18n } = (await import(modulePath)) as { i18n: I18n };
    if (Array.isArray(i18n.options.supportedLngs)) i18n.options.supportedLngs.push("en-US");
    i18n.addResourceBundle("en-US", "common", { schedule: { title: "Schedule" } });
    await i18n.changeLanguage("en-US");
  }, authBuildAsset("src/i18n/index.ts"));
  await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible();
  await expect(firstDay.getByText("Sun", { exact: true })).toBeVisible();
  await expect
    .poll(() => intervals.at(-1))
    .toEqual({
      starts_at: "2026-11-14T21:00:00.000Z",
      ends_at: "2026-11-21T21:00:00.000Z",
    });
  expect(state.writes).toEqual([]);
});

test("empty mobile week supports native horizontal scrolling and keyboard vertical scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const state = await scheduleFixture(page);
  const scroll = page.getByRole("region", { name: "Program günleri", exact: true });
  await expect(scroll).toBeVisible();
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await activate(page.getByRole("radio", { name: "Hafta", exact: true }));
  const touch = hasTouchInput(page);
  if (!touch) {
    // Enter from the adjacent ready toolbar with the device's keyboard.
    await page.keyboard.press("Tab");
    await expect(scroll).toBeFocused();
  }
  const before = await scroll.evaluate((el) => ({
    left: el.scrollLeft,
    top: el.scrollTop,
    outline: el.ownerDocument.defaultView!.getComputedStyle(el).outlineStyle,
  }));
  if (!touch) {
    expect(before.outline).not.toBe("none");
  }
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeGreaterThan(0);
  if (touch) {
    await scrollTouchRegion(scroll, "right");
  } else {
    await scroll.evaluate((element) => {
      element.scrollTo({ left: element.scrollWidth - element.clientWidth, behavior: "instant" });
    });
  }
  await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before.left);
  if (touch) {
    await scrollTouchRegion(scroll, "down");
  } else {
    await scroll.focus();
    await page.keyboard.press("PageDown");
  }
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(before.top);
  expect((await scanAccessibility(page, "empty-mobile-week")).violations).toEqual([]);
  await activate(page.getByRole("radio", { name: "Gün", exact: true }));
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth")).toBe(false);
  expect(state.writes).toEqual([]);
});

test("calendar distinguishes an event from a session and opens its live detail by keyboard", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-18T12:00:00Z"));
  const state = await scheduleFixture(page, { withSession: true, withEvent: true });
  const eventCard = page.getByRole("button", { name: /Etkinlik Tango atölyesi/ });
  await expect(eventCard).toContainText("Etkinlik");
  await expect(page.getByText("Sentetik program seansı", { exact: true })).toBeVisible();
  await activate(page.getByRole("radio", { name: "Gün", exact: true }));
  await expect(eventCard).toHaveCount(0);
  const periods = page.getByRole("navigation", { name: "Takvim dönemleri", exact: true });
  const next = periods.getByRole("button", { name: "Sonraki dönem", exact: true });
  await expect(next).toBeEnabled();
  await Promise.all([
    page.waitForResponse(
      (response) => carriesRead(response.request(), "calendar_get_v1") && response.ok(),
    ),
    activate(next, "Enter"),
  ]);
  await expect(next).toBeEnabled();
  await activate(next, "Enter");
  await expect(eventCard).toBeVisible();
  await expect(page.getByText("Sentetik program seansı", { exact: true })).toHaveCount(0);
  await activate(eventCard, "Enter");
  const url = `${origin}/o/${I.org}/c/${I.center}/events/${event.id}`;
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("heading", { name: event.name, exact: true })).toBeVisible();
  expect(state.eventReads).toHaveLength(1);
  expect(state.eventReads[0]).toMatchObject({
    event_id: event.id,
    center_id: I.center,
    org_id: I.org,
  });
  await page.goBack();
  await expect(eventCard).toBeVisible();
  state.denyEvent();
  await activate(eventCard, "Enter");
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("heading", { name: "Etkinlik detayı", exact: true })).toBeVisible();
  await expect(
    page.getByText("Etkinlik kaynağı okunamadı. Güncel yetkili kaynağı yeniden oku.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: event.name, exact: true })).toHaveCount(0);
  await expect.poll(() => state.eventReads.length).toBe(2);
  expect(state.writes).toHaveLength(0);
});

test("missing editor policy keeps session details and independent cancellation accessible", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true });
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("heading", { name: "Sentetik program seansı", exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText(
      "Seans ayrıntıları okunabiliyor; düzenleme için gereken güncel kaynak şu anda alınamıyor.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(panel.getByRole("button", { name: "Seansı düzenle", exact: true })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Seansı iptal et", exact: true })).toBeEnabled();
  await expect(panel.getByText(state.fixture.rooms[0]!.name, { exact: true })).toBeVisible();
  await expect(panel.getByText("Tango", { exact: true })).toBeVisible();
  expect(state.reads).toContain("editor-policy-rejection");
  expect(state.writes).toEqual([]);
  expect((await scanAccessibility(page, "read-only-session-policy-rejection")).violations).toEqual(
    [],
  );
  await closeWithDevice(panel.getByRole("button", { name: /^(Close|Kapat|Vazgeç)$/ }).first());
  await expect(panel).toHaveCount(0);
});

test("fixed group uses explicit priority sale and lesson, recovers its ACK, and cancels the reservation root", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.group.paged = true;
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  const rosterPagination = panel.getByRole("navigation", { name: "Sabit grup sayfaları" });
  await expect(panel.getByRole("button", { name: "Seansı düzenle", exact: true })).toBeEnabled();
  await expect(panel.getByRole("button", { name: /^(Önceki|Sonraki)$/ })).toHaveCount(0);
  const nextRosterPage = rosterPagination.getByRole("button", {
    name: "Sonraki sayfa",
    exact: true,
  });
  const previousRosterPage = rosterPagination.getByRole("button", {
    name: "Önceki sayfa",
    exact: true,
  });
  await expect(rosterPagination).toHaveAttribute("data-slot", "pagination");
  await expect(rosterPagination).toHaveText("");
  await expect(previousRosterPage).toHaveCount(0);
  await activate(nextRosterPage);
  await expect
    .poll(() => state.group.rosterReads.at(-1))
    .toEqual({
      cursor: "group-students-next",
      active: false,
    });
  await expect(nextRosterPage).toHaveCount(0);
  await activate(previousRosterPage);
  await activate(panel.getByRole("button", { name: "Üye ekle", exact: true }));
  await expect(rosterPagination).toHaveCount(0);
  const add = panel.getByRole("button", { name: "Sabit gruba ekle", exact: true });
  await expect(add).toBeDisabled();
  const member = panel.getByRole("radio", { name: /Grup öğrencisi/ });
  await expect(member).toHaveAccessibleName("Grup öğrencisi 8 hak · Açık borç ₺450");
  await panel.locator('[data-slot="radio-group-item"]', { hasText: "Grup öğrencisi" }).click();
  await expect(member).toBeChecked();
  const effect = panel.getByRole("listitem");
  await expect(effect.filter({ hasText: "Sabit grup" })).toContainText(
    "Yalnız bu seansa yer ayrılır. Sonraki haftalar otomatik eklenmez.",
  );
  await expect(effect.filter({ hasText: "Hak" })).toContainText("Kullanılabilir hak 8 → 7.");
  await expect(panel.getByRole("group", { name: "Üye sayfaları" })).toHaveCount(0);
  await expect(panel.getByRole("navigation", { name: "Üye sayfaları" })).toHaveCount(0);
  const beforeCapacity = { ...state.session!.capacity };
  await expect(effect.filter({ hasText: "Kontenjan" })).toContainText(
    `${beforeCapacity.held + 1} / ${beforeCapacity.total}`,
  );
  await expect(add).toBeEnabled();
  expect(state.group.creates).toHaveLength(0);
  state.group.lostReply = true;
  await activate(add);
  await expect(
    panel.getByRole("button", { name: "Aynı işlemi tekrar dene", exact: true }),
  ).toBeVisible();
  await attemptOutsideDismissal(panel);
  await expect(panel).toBeVisible();
  await activate(panel.getByRole("button", { name: "Güncel kaydı oku", exact: true }));
  await expectCompletion(page, "{{name}} sabit gruba eklendi");
  expect(state.group.creates).toHaveLength(1);
  expect(state.group.effects).toBe(1);
  await activate(nextRosterPage);
  await expect
    .poll(() => state.group.rosterReads.at(-1))
    .toEqual({
      cursor: "group-students-next",
      active: true,
    });
  await activate(previousRosterPage);
  expect(state.session?.capacity).toMatchObject({
    held: beforeCapacity.held + 1,
    remaining: beforeCapacity.remaining - 1,
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(
    panel.getByRole("button", { name: /Bu dersten çıkar — Grup öğrencisi/ }),
  ).toBeVisible();
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
  expect(
    (await scanAccessibility(page, "fixed-group-priority-recovered-mobile")).violations,
  ).toEqual([]);
  await activate(panel.getByRole("button", { name: "Üye ekle", exact: true }));
  await expect(member).toBeDisabled();
  await expect(member).toHaveAccessibleName(/Zaten bu grupta/);
  expect((await scanAccessibility(page, "fixed-group-add-mobile")).violations).toEqual([]);
  await activate(panel.getByRole("button", { name: "Geri", exact: true }));
  await activate(panel.getByRole("button", { name: /Bu dersten çıkar — Grup öğrencisi/ }));
  const cancel = page.getByRole("alertdialog");
  await cancel.locator("#member-state-reason").fill("Kontrollü ders kaydı iptali");
  await activate(cancel.getByRole("button", { name: "İptal et", exact: true }));
  await expectCompletion(page, "Rezervasyon iptal edildi", cancel);
  expect(state.group.cancels).toHaveLength(1);
  expect(state.group.cancels[0]!.reservation_id).not.toBe(I.self);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /Bu dersten çıkar —/ })).toHaveCount(0);
});

test("managed session edits invalidate the old review and apply the newly reviewed capacity", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  // More people to notify than the panel counted, so the save waits for a second look.
  state.previewEffect.notify_member_count = 3;
  await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
  const notify = panel.getByRole("switch", { name: "Üyelere bildirim gönder", exact: true });
  await expect(notify).toBeChecked();
  const preview = panel.getByRole("button", { name: "Değişikliği kaydet", exact: true });
  const capacity = panel.locator("#schedule-session-capacity");
  const reason = panel.locator("#schedule-session-reason");
  await expect(preview).toBeDisabled();
  await capacity.fill("-1");
  await capacity.blur();
  await reason.fill("   ");
  await reason.blur();
  await expect(capacity).toHaveAccessibleDescription(
    "Kontenjan sıfır veya pozitif bir tam sayı olmalı.",
  );
  await expect(reason).toHaveAccessibleDescription("Bu alanı doldur.");
  await expect(preview).toBeDisabled();
  expect(state.previews).toHaveLength(0);
  await panel.locator("#schedule-session-capacity").fill("13");
  await panel.locator("#schedule-session-reason").fill("Kontrollü kapasite düzenlemesi");
  await expect(preview).toBeEnabled();
  await activate(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }));
  await expect(panel.getByRole("button", { name: "Onayla ve uygula", exact: true })).toBeVisible();
  expect(state.changes).toHaveLength(0);
  await panel.locator("#schedule-session-capacity").fill("14");
  await expect(panel.getByRole("button", { name: "Onayla ve uygula", exact: true })).toHaveCount(0);
  await activate(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }));
  const apply = panel.getByRole("button", { name: "Onayla ve uygula", exact: true });
  await expect(apply).toBeVisible();
  expect(state.previews[1]).toMatchObject({ scope: "single", notify_members: true });
  await activate(notify, "Space");
  await expect(notify).not.toBeChecked();
  await expect(apply).toHaveCount(0);
  expect(state.changes).toHaveLength(0);
  await activate(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }));
  await expectCompletion(page, "Yalnız {{date}} seansı değişti", panel);
  expect(state.changes).toHaveLength(1);
  expect(state.previews[2]).toMatchObject({
    scope: "single",
    notify_members: false,
    patch: { capacity: { total: 14 } },
  });
  expect(state.session!.version).toBe(4);
  expect(state.session!.capacity.total).toBe(14);
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  await expect(panel.getByText("2 / 14", { exact: true })).toBeVisible();
  await activate(panel.getByRole("button", { name: "Kapat", exact: true }));
});

test("cancelled session shows its native durable replacement relation", async ({ page }) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.session!.state = "cancelled";
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  const history = panel.getByRole("region", { name: "Bağlı telafi seansları", exact: true });
  await expect(history.getByRole("listitem")).toHaveCount(1);
  await expect(history.getByText("Planlandı", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(panel.getByRole("button", { name: "Vazgeç", exact: true }));
  await page.reload();
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  await expect(
    page.getByRole("region", { name: "Bağlı telafi seansları", exact: true }).getByRole("listitem"),
  ).toHaveCount(1);
  await activate(page.getByRole("button", { name: "Vazgeç", exact: true }));
});

for (const mode of ["Tek seans", "Haftalık seri"] as const) {
  test(`paired ${mode} validates and saves leader and follower limits`, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-11-16T06:00:00Z"));
    await scheduleFixture(page, { paired: true, verifiedInstructor: true });
    const weekly = mode === "Haftalık seri";
    const limits = { total: weekly ? 8 : 15, categories: { leader: 8, follower: weekly ? 0 : 7 } };
    const calls: string[] = [];
    const id = "019a7b00-0000-7000-8000-000000000116";
    const preview = {
      id: "019a7b00-0000-7000-8000-000000000117",
      token: "synthetic-paired-preview",
    };
    const interval = { starts_at: "2026-11-16T08:15:00Z", ends_at: "2026-11-16T09:05:00Z" };
    let saved = false;
    const writer = weekly ? "program_apply_v1" : "session_create_v1";

    if (weekly) {
      await page.route("**/functions/v1/backend-v1/program_preview_v1", async (route) => {
        const request = route.request().postDataJSON();
        expect(request.class_id).toBe(I.lesson);
        expect(request.schedule.capacity).toEqual(limits);
        calls.push("preview");
        await route.fulfill({
          json: {
            ok: true,
            trace_id: I.role,
            data: {
              ...preview,
              scope_hash: "synthetic-paired-scope",
              expires_at: "2030-01-01T00:00:00Z",
              dependencies: { versions: [] },
              effects: [],
              blockers: [],
              sessions: [{ session_id: id, interval }],
            },
          },
        });
      });
    }
    await page.route(`**/functions/v1/backend-v1/${writer}`, async (route) => {
      const request = route.request().postDataJSON();
      if (weekly) expect(request.preview).toEqual(preview);
      else {
        expect(request).toMatchObject({
          class_id: I.lesson,
          discipline_id: I.discipline,
          interval,
        });
        expect(request.capacity).toEqual(limits);
      }
      calls.push("write");
      saved = true;
      await route.fulfill({
        json: {
          ok: true,
          trace_id: I.role,
          data: {
            primary_id: weekly ? "019a7b00-0000-7000-8000-000000000118" : id,
            changed: [],
            jobs: [],
          },
        },
      });
    });
    await page.route("**/functions/v1/backend-v1/session_get_v1", async (route) => {
      if (route.request().postDataJSON().session_id !== id) return route.fallback();
      expect(saved).toBe(true);
      calls.push("read");
      const session: SessionView = {
        id,
        class_id: I.lesson,
        discipline_id: I.discipline,
        state: "planned",
        attendance_state: "open",
        format: "group",
        ...interval,
        version: 1,
        assignments: [{ person_id: I.instructor, duty: "instructor" }],
        capacity: {
          ...limits,
          held: 0,
          remaining: limits.total,
          category_held: { leader: 0, follower: 0 },
          category_remaining: limits.categories,
          room_capacity: 20,
        },
      };
      await route.fulfill({ json: { ok: true, trace_id: I.role, data: session } });
    });

    await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
    const panel = page.getByRole("dialog");
    const leader = panel.getByLabel(common.schedule.capacityCategories.leader, { exact: true });
    const follower = panel.getByLabel(common.schedule.capacityCategories.follower, { exact: true });
    await expect(leader).toHaveCount(0);
    if (weekly) await activate(panel.getByRole("radio", { name: mode, exact: true }));
    else await panel.locator("#schedule-create-format").selectOption("group");
    await panel.locator("#schedule-create-class").selectOption(I.lesson);
    await panel.locator("#schedule-create-instructor").selectOption(I.instructor);
    await panel.locator("#schedule-create-room").selectOption(I.room);
    await expect(panel.locator("#schedule-create-capacity")).toHaveCount(0);
    await panel.locator("#schedule-create-date").fill("2026-11-16");
    await panel.locator("#schedule-create-time").fill("11:15");
    if (weekly) {
      await panel.locator("#schedule-create-weeks").fill("1");
      await activate(panel.getByRole("button", { name: "Pzt", exact: true }));
    }
    const submit = panel.getByRole("button", {
      name: weekly ? common.schedule.previewSessions : common.schedule.createSingle,
      exact: true,
    });
    await leader.fill("-1");
    await activate(submit);
    await expect(leader).toHaveAccessibleDescription(common.schedule.categoryCapacityInvalid);
    await expect(follower).toHaveAccessibleDescription(common.schedule.categoryCapacityInvalid);
    await expect(leader).toBeFocused();
    expect(calls).toEqual([]);
    await leader.fill(String(limits.categories.leader));
    await follower.fill(String(limits.categories.follower));
    await expect(leader).not.toHaveAccessibleDescription(common.schedule.categoryCapacityInvalid);
    expect((await scanAccessibility(page, `paired-form-${mode}`)).violations).toEqual([]);
    await activate(submit);
    if (weekly) {
      await expect(panel.getByText(common.schedule.previewReady)).toBeVisible();
      expect(calls).toEqual(["preview"]);
      await activate(panel.getByRole("button", { name: "Seriyi oluştur (1 seans)", exact: true }));
    }
    await expectCompletion(
      page,
      weekly ? common.schedule.completed.series_one : common.schedule.completed.created,
      panel,
    );
    expect(calls).toEqual(weekly ? ["preview", "write", "read"] : ["write", "read"]);
  });
}

test("weekly preparation resolves the current scoped template without writing and preserves program preview guards", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { verifiedInstructor: true });
  let previews = 0;
  let version = 1;
  const defaults = {
    weekdays: [2],
    local_start: "11:17:30",
    duration_minutes: 30,
    capacity: { total: 2, categories: { male: 1, female: 1 } },
  };
  const source = () => ({ scope: "center", center_id: I.center, key: "weekly", version });
  await page.route("**/functions/v1/backend-v1/settings_catalog_get_v1", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      scope: "center",
    });
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          scope: "center",
          catalog_version: 24,
          fields: [],
          defaults: {},
          brand_packages: [],
          limitations: [],
          preparation_templates: {
            availability: [],
            packages: [],
            package_currency_suggestion: "TRY",
            programs: [
              {
                source: source(),
                template: { key: "weekly", name: `Haftalık örnek v${version}`, defaults },
              },
            ],
          },
        },
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/settings_preparation_resolve_v1", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      kind: "program",
      source: source(),
    });
    if (version === 1) {
      version++;
      return route.fulfill({
        status: 409,
        json: {
          ok: false,
          error: { code: "VERSION_CONFLICT", trace_id: I.role, retryable: false },
        },
      });
    }
    return route.fulfill({
      json: { ok: true, trace_id: I.role, data: { kind: "program", source: source(), defaults } },
    });
  });
  await page.route("**/functions/v1/backend-v1/program_preview_v1", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.class_id).toBe(I.lesson);
    expect(request.schedule.room_id).toBe(I.room);
    expect(request.schedule).toMatchObject(defaults);
    previews++;
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          id: "019a7b00-0000-7000-8000-000000000093",
          token: "synthetic-preview-token",
          scope_hash: "synthetic-preview-scope",
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          dependencies: { versions: [] },
          effects: [],
          blockers: [{ code: "RESOURCE_CONFLICT", retryable: false, trace_id: I.role }],
          sessions: [
            {
              session_id: "019a7b00-0000-7000-8000-000000000094",
              interval: {
                starts_at: "2026-11-17T08:17:00Z",
                ends_at: "2026-11-17T08:47:00Z",
              },
            },
          ],
        },
      },
    });
  });
  await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("radio", { name: "Haftalık seri", exact: true }));
  const template = panel.getByRole("combobox", { name: "Hazırlık şablonu" });
  await template.selectOption({ label: "Haftalık örnek v1 · Merkez" });
  await expect(panel.getByText("Şablonun güncel sürümü okunamadı.", { exact: true })).toBeVisible();
  await expect(panel.locator("#schedule-create-duration")).toHaveValue("");
  await activate(panel.getByRole("button", { name: "Güncel verileri yükle", exact: true }));
  await template.selectOption({ label: "Haftalık örnek v2 · Merkez" });
  await activate(panel.getByRole("button", { name: "Taslağa uygula", exact: true }));
  await expect(panel.getByText("Şablon taslağa uygulandı.", { exact: true })).toBeVisible();
  expect(previews).toBe(0);
  expect(state.writes).toEqual([]);
  await expect(panel.locator("#schedule-create-class")).toHaveValue("");
  await panel.locator("#schedule-create-class").selectOption(I.lesson);
  await expect(
    panel.getByLabel(common.schedule.capacityCategories.leader, { exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByLabel(common.schedule.capacityCategories.follower, { exact: true }),
  ).toHaveCount(0);
  await panel.locator("#schedule-create-instructor").selectOption(I.instructor);
  await panel.locator("#schedule-create-room").selectOption(I.room);
  await panel.locator("#schedule-create-date").fill("2026-11-17");
  await panel.locator("#schedule-create-weeks").fill("1");
  await activate(panel.getByRole("button", { name: "Seansları önizle", exact: true }));
  await expect(panel.getByRole("alert")).toHaveText(
    "Seçilen saat, salon veya eğitmen uygunluk kurallarını karşılamıyor ya da başka bir kayıtla çakışıyor.",
  );
  await expect(panel.getByRole("button", { name: /^Seriyi oluştur \(\d+ seans\)$/ })).toHaveCount(
    0,
  );
  expect(previews).toBe(1);
  expect(state.writes).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth")).toBe(false);
  expect((await scanAccessibility(page, "blocked-program-preview")).violations).toEqual([]);
  await panel.locator("#schedule-create-time").fill("12:17");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("region", { name: "Oluşacak seanslar", exact: true })).toHaveCount(
    0,
  );
  expect(state.writes).toEqual([]);
});

test("a blocked cancellation explains its reason inside the active session sheet", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true });
  state.roster.push(I.self);
  await page.route("**/functions/v1/backend-v1/session_cancel_preview_v1", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.reason).toBe("Sentetik iptal gerekçesi");
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          id: "019a7b00-0000-7000-8000-000000000095",
          token: "synthetic-cancel-preview",
          scope_hash: "synthetic-cancel-scope",
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          dependencies: {
            versions: [{ entity: { type: "sessions", id: request.session_id }, version: 3 }],
          },
          effects: [{ entity: { type: "sessions", id: request.session_id }, action: "cancel" }],
          blockers: [{ code: "RESERVATION_EXISTS", retryable: false, trace_id: I.role }],
        },
      },
    });
  });
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Seansı iptal et", exact: true }));
  const cancel = panel.getByRole("button", { name: "Seansı iptal et", exact: true });
  await panel.getByLabel("Neden", { exact: true }).selectOption("Diğer");
  await expect(cancel).toBeDisabled();
  await panel.locator("#schedule-session-reason").fill("Sentetik iptal gerekçesi");
  await activate(cancel);
  await expect(panel.getByRole("alert")).toHaveText(
    "Mevcut rezervasyonlar bu değişikliği engelliyor. Güncel etkiyi incele.",
  );
  await expect(panel.getByRole("button", { name: "Onayla ve uygula", exact: true })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("a partnered session shows and edits separate leader and follower limits", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  Object.assign(state.session!.capacity, {
    categories: { leader: 7, follower: 5 },
    category_held: { leader: 2, follower: 0 },
    category_remaining: { leader: 5, follower: 5 },
  });
  await page.reload();
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await expect(panel.getByText("2 / 7", { exact: true })).toBeVisible();
  await expect(panel.getByText("0 / 5", { exact: true })).toBeVisible();
  await expect(panel.getByText("2 / 12", { exact: true })).toHaveCount(0);
  await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
  const leader = panel.getByLabel(common.schedule.capacityCategories.leader, { exact: true });
  const follower = panel.getByLabel(common.schedule.capacityCategories.follower, { exact: true });
  await expect(leader).toHaveValue("7");
  await expect(follower).toHaveValue("5");
  await expect(panel.locator("#schedule-session-capacity")).toHaveCount(0);
  await follower.fill("");
  await follower.blur();
  await expect(follower).toHaveAccessibleDescription(common.schedule.categoryCapacityInvalid);
  await panel.locator("#schedule-session-reason").fill("Takipçi yeri artıyor");
  const preview = panel.getByRole("button", { name: "Değişikliği kaydet", exact: true });
  await expect(preview).toBeDisabled();
  await follower.fill("6");
  await activate(preview);
  await expectCompletion(page, "Yalnız {{date}} seansı değişti", panel);
  expect(state.previews).toHaveLength(1);
  expect(state.previews[0]!.patch).toEqual({
    capacity: { total: 13, categories: { leader: 7, follower: 6 } },
  });
});

test("an empty partnered session without role limits can be given them", async ({ page }) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true, paired: true });
  Object.assign(state.session!.capacity, { held: 0, remaining: 12 });
  await page.reload();
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
  await expect(
    panel.getByText("Boş bırakırsan toplam 12 kişilik kontenjan korunur.", { exact: true }),
  ).toBeVisible();
  await panel.locator("#schedule-session-reason").fill("Roller ayrılıyor");
  const preview = panel.getByRole("button", { name: "Değişikliği kaydet", exact: true });
  await panel.getByLabel(common.schedule.capacityCategories.leader, { exact: true }).fill("4");
  await expect(preview).toBeDisabled();
  await panel.getByLabel(common.schedule.capacityCategories.follower, { exact: true }).fill("5");
  await activate(preview);
  await expectCompletion(page, "Yalnız {{date}} seansı değişti", panel);
  expect(state.previews[0]!.patch).toEqual({
    capacity: { total: 9, categories: { leader: 4, follower: 5 } },
  });
});

test("the fixed group of a partnered session needs an explicit leader or follower place", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  Object.assign(state.session!.capacity, {
    categories: { leader: 7, follower: 5 },
    category_held: { leader: 2, follower: 0 },
    category_remaining: { leader: 5, follower: 5 },
  });
  await page.reload();
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Üye ekle", exact: true }));
  await panel.locator('[data-slot="radio-group-item"]', { hasText: "Grup öğrencisi" }).click();
  await expect(panel.getByText("Kullanılabilir hak 8 → 7.")).toBeVisible();
  const add = panel.getByRole("button", { name: "Sabit gruba ekle", exact: true });
  await expect(add).toBeDisabled();
  await panel.getByLabel("Kategori", { exact: true }).selectOption({ label: "Lider" });
  await expect(panel.getByRole("listitem").filter({ hasText: "Lider kontenjanı" })).toContainText(
    "3 / 7",
  );
  await panel.getByLabel("Kategori", { exact: true }).selectOption({ label: "Takipçi" });
  await expect(panel.getByRole("listitem").filter({ hasText: "Takipçi kontenjanı" })).toContainText(
    "1 / 5",
  );
  await activate(add);
  await expectCompletion(page, "{{name}} sabit gruba eklendi");
  expect(state.group.creates).toHaveLength(1);
  expect(state.group.creates[0]).toMatchObject({ booking_category: "follower" });
});

test("a member joins every remaining week of a series once and leaves it once", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.session!.series = weeklySeries;
  const week = (n: number) => {
    const at = (value: string) => new Date(Date.parse(value) + n * 7 * 86_400_000).toISOString();
    return {
      session_id: n ? `019a7b00-0000-7000-8000-0000000004${n}0` : state.session!.id,
      interval: { starts_at: at(state.session!.starts_at), ends_at: at(state.session!.ends_at) },
      capacity: 12,
      occupied: 2,
    };
  };
  const previews: { action: string; reason?: string; notify_member: boolean }[] = [];
  const applies: { preview: { id: string } }[] = [];
  const id = "019a7b00-0000-7000-8000-000000000098";
  await page.route("**/functions/v1/backend-v1/series_membership_preview_v1", async (route) => {
    const request = route.request().postDataJSON();
    previews.push(request);
    const adding = request.action === "add";
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          id,
          token: "synthetic-membership",
          scope_hash: "synthetic",
          dependencies: { versions: [], policy_hashes: [], permission_hash: "synthetic" },
          effects: [],
          blockers: [],
          expires_at: new Date(Date.now() + 900_000).toISOString(),
          series_membership: {
            action: request.action,
            person_id: request.person_id,
            program_id: "019a7b00-0000-7000-8000-000000000099",
            class_id: I.lesson,
            notify_member: request.notify_member,
            sessions: adding
              ? [
                  { ...week(0), status: "reserve", credits: 1 },
                  { ...week(1), status: "reserve", credits: 1 },
                  { ...week(2), status: "blocked", reason: "ENTITLEMENT_UNAVAILABLE", credits: 0 },
                ]
              : [
                  { ...week(0), status: "cancel", credits: 1 },
                  { ...week(1), status: "cancel", credits: 1 },
                ],
            skipped_sessions: [],
            reserved: adding ? 2 : 0,
            cancelled: adding ? 0 : 2,
            blocked: adding ? 1 : 0,
            credits: 2,
          },
        },
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/series_membership_apply_v1", async (route) => {
    applies.push(route.request().postDataJSON());
    state.group.weekly = state.group.active = previews.at(-1)!.action === "add";
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: { operation_id: id, primary_id: state.session!.id, replayed: false, related: [] },
      },
    });
  });
  await page.reload();
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Üye ekle", exact: true }));
  await panel.locator('[data-slot="radio-group-item"]', { hasText: "Grup öğrencisi" }).click();
  const places = panel.getByRole("listitem").filter({ hasText: "Yer ayrılan seans" });
  await expect(places).toContainText("2 / 3");
  await expect(places).toContainText("1 haftada yer ayrılamıyor.");
  await activate(panel.getByRole("button", { name: "Hafta hafta sonuç", exact: true }));
  const weeks = panel.getByRole("listitem").filter({ hasText: "Hafta hafta sonuç" });
  await expect(weeks).toContainText("Yer ayrılır · 3 / 12");
  await expect(weeks).toContainText("Kullanılabilir hak yok");
  await expect(panel.getByRole("listitem").filter({ hasText: "Hak" }).last()).toContainText(
    "2 ders ayrılır",
  );
  expect((await scanAccessibility(page, "weekly-membership-add")).violations).toEqual([]);
  await activate(panel.getByRole("button", { name: "Sabit gruba ekle", exact: true }));
  await expectCompletion(page, "{{name}} sabit gruba eklendi");
  expect(applies).toHaveLength(1);
  expect(state.group.creates).toHaveLength(0);
  await expect(panel.getByText("Her hafta · bu seansa yer ayrıldı", { exact: true })).toBeVisible();

  await activate(panel.getByRole("button", { name: /Bu dersten çıkar — Grup öğrencisi/ }));
  const end = page.getByRole("alertdialog");
  const confirm = end.getByRole("button", { name: "Gruptan çıkar", exact: true });
  await expect(end.getByRole("listitem").filter({ hasText: "İptal edilen yer" })).toContainText(
    "2 / 2",
  );
  await expect(end.getByText("2 ders iade edilir", { exact: true })).toBeVisible();
  await expect(confirm).toBeDisabled();
  await end.locator("#member-state-reason").fill("Üye ayrılıyor");
  await activate(end.getByRole("checkbox", { name: "Üyeye bildirim gönder" }), "Space");
  await activate(confirm);
  await expectCompletion(page, "{{name}} sabit gruptan çıkarıldı", end);
  expect(previews.at(-1)).toMatchObject({
    action: "remove",
    reason: "Üye ayrılıyor",
    notify_member: false,
  });
  expect(applies).toHaveLength(2);
  await expect(panel.getByText("Sabit grup üyesi yok.", { exact: true })).toBeVisible();
});

test("cancelling shows its effect at once and applies the server preview with one press", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.session!.series = weeklySeries;
  state.roster.push(I.self, I.instructor);
  const token = { id: "019a7b00-0000-7000-8000-000000000095", token: "synthetic-cancel-preview" };
  const previews: { reason: string; notify_members: boolean; scope?: string }[] = [];
  let waiting = true;
  await page.route("**/functions/v1/backend-v1/session_cancel_preview_v1", async (route) => {
    const request = route.request().postDataJSON();
    previews.push(request);
    const effect = (type: string, id: string, action: string) => ({ entity: { type, id }, action });
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          ...token,
          scope_hash: "synthetic-cancel-scope",
          expires_at: "2099-01-01T00:00:00Z",
          dependencies: {
            versions: [
              {
                entity: { type: "sessions", id: request.session_id },
                version: state.session!.version,
              },
            ],
          },
          effects: [
            effect("sessions", request.session_id, "cancel"),
            effect("reservations", I.self, "cancel"),
            effect("reservations", I.instructor, "cancel"),
            ...(waiting ? [effect("waitlist_entries", I.room, "close")] : []),
          ],
          blockers: [],
        },
      },
    });
  });
  let applied = 0;
  await page.route("**/functions/v1/backend-v1/session_cancel_apply_v1", async (route) => {
    expect(route.request().postDataJSON().preview).toEqual(token);
    applied += 1;
    state.session!.state = "cancelled";
    state.session!.version += 1;
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: { primary_id: state.session!.id, changed: [], jobs: [] },
      },
    });
  });
  await activate(page.getByRole("button", { name: /Sentetik program seansı/ }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Seansı iptal et", exact: true }));
  const effect = panel.locator("section").filter({ hasText: "İptal edince" });
  await expect(effect).toContainText("Pzt 16 Kas seansı programda üstü çizili kalır.");
  await expect(effect).toContainText("2 kayıt");
  await expect(effect).toContainText("2 üyeye bildirim");
  await expect(effect).not.toContainText("Bekleme listesi");
  expect((await scanAccessibility(page, "schedule-cancel")).violations).toEqual([]);

  await activate(
    panel.getByRole("switch", { name: "Üyelere bildirim gönder", exact: true }),
    "Space",
  );
  await expect(effect).toContainText("Gönderilmez");
  await panel.getByLabel("Neden", { exact: true }).selectOption("Salon kullanılamıyor");
  await panel.getByLabel("Not", { exact: true }).fill("Tadilat");
  const cancel = panel.getByRole("button", { name: "Seansı iptal et", exact: true });
  await activate(cancel);
  // The preview adds a waiting member the panel did not show, so nothing is written yet.
  await expect(effect).toContainText("Bekleme listesi");
  expect(applied).toBe(0);
  await activate(cancel);
  await expectCompletion(page, "Seans iptal edildi", panel);
  expect(applied).toBe(1);
  expect(previews).toHaveLength(1);
  expect(previews[0]).toMatchObject({
    reason: "Salon kullanılamıyor: Tadilat",
    notify_members: false,
  });
  expect(previews[0]).not.toHaveProperty("scope");

  waiting = false;
  state.session!.state = "planned";
  await page.reload();
  await activate(page.getByRole("button", { name: /Sentetik program seansı/ }));
  await activate(panel.getByRole("button", { name: "Seansı iptal et", exact: true }));
  await expect(effect).toContainText("2 kayıt");
  await panel.getByLabel("Neden", { exact: true }).selectOption("Katılım yetersiz");
  await activate(cancel);
  await expectCompletion(page, "Seans iptal edildi", panel);
  expect(applied).toBe(2);
});

test("ending a series asks with every affected session listed before cancelling them together", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true, managed: true });
  state.session!.series = weeklySeries;
  const first = state.session!;
  const later = {
    ...first,
    id: "019a7b00-0000-7000-8000-000000000096",
    starts_at: "2026-11-23T06:00:00Z",
    ends_at: "2026-11-23T07:00:00Z",
  };
  const token = { id: "019a7b00-0000-7000-8000-000000000095", token: "synthetic-series-preview" };
  const interval = ({ starts_at, ends_at }: typeof first) => ({ starts_at, ends_at });
  const previews: Record<string, unknown>[] = [];
  await page.route("**/functions/v1/backend-v1/session_cancel_preview_v1", async (route) => {
    const request = route.request().postDataJSON();
    previews.push(request);
    const sessions = [first, later];
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          ...token,
          scope_hash: "synthetic-series-scope",
          expires_at: "2099-01-01T00:00:00Z",
          dependencies: {
            versions: sessions.map(({ id, version }) => ({
              entity: { type: "sessions", id },
              version,
            })),
          },
          effects: sessions.map(({ id }) => ({
            entity: { type: "sessions", id },
            action: "cancel",
          })),
          blockers: [],
          session_cancellation: {
            scope: request.scope,
            sessions: sessions.map((session) => ({
              session_id: session.id,
              interval: interval(session),
              reservations: 3,
              credits_returned: 2,
            })),
            skipped_sessions: [
              {
                session_id: "019a7b00-0000-7000-8000-000000000097",
                interval: { starts_at: "2026-11-30T06:00:00Z", ends_at: "2026-11-30T07:00:00Z" },
                reason: "cancelled",
              },
            ],
            reservations: 6,
            credits_returned: 4,
          },
        },
      },
    });
  });
  const memberReads: string[] = [];
  let creditsVisible = false;
  const seriesMember = (sessionId: string, name: string, n: number, lesson_credit?: object) => ({
    id: `019a7b00-0000-7000-8000-${sessionId.slice(-6)}${String(n).padStart(6, "0")}`,
    person_id: `019a7b00-0000-7000-8000-${String(700 + n).padStart(12, "0")}`,
    person_display_name: name,
    session_id: sessionId,
    version: 1,
    state: "active",
    mode: "priority",
    source_summary: creditsVisible
      ? {
          status: "available",
          as_of: "2026-11-16T06:00:00Z",
          source_sale_id: "019ab7b0-0000-7000-8000-000000000155",
          product_version_id: "019ab7b0-0000-7000-8000-000000000156",
          product_name: "Sentetik paket",
          kind: lesson_credit ? "credits" : "timed",
          booking_mode: "priority",
          sale_state: "active",
          state: "active",
          start_date: "2026-11-01",
          end_date: "2026-12-31",
          timezone: "Europe/Istanbul",
          available_credits: lesson_credit ? "4" : null,
          reserved: "4",
          consumed: "0",
          sale_version: 1,
          ...(lesson_credit ? { lesson_credit } : {}),
        }
      : { status: "restricted", as_of: "2026-11-16T06:00:00Z" },
  });
  await page.route("**/functions/v1/backend-v1/reservation_list_v1", async (route) => {
    const { session_id, include_source_summary } = route.request().postDataJSON();
    if (!include_source_summary) return route.fallback();
    if (creditsVisible) memberReads.push(session_id);
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [
            seriesMember(session_id, "Haklı üye", 1, { state: "reserved", quantity: "2" }),
            seriesMember(session_id, "Süreli üye", 2),
            seriesMember(session_id, "Diğer süreli üye", 3),
          ],
          next_cursor: null,
          as_of: "2026-11-16T06:00:00Z",
        },
      },
    });
  });
  const applied: unknown[] = [];
  await page.route("**/functions/v1/backend-v1/session_cancel_apply_v1", async (route) => {
    applied.push(route.request().postDataJSON().preview);
    for (const session of [first, later]) {
      session.state = "cancelled";
      session.version += 1;
    }
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: { primary_id: first.id, changed: [], jobs: [] },
      },
    });
  });
  const reread: string[] = [];
  await page.route("**/functions/v1/backend-v1/session_get_v1", async (route) => {
    const { session_id } = route.request().postDataJSON();
    if (applied.length) reread.push(session_id);
    if (session_id !== later.id) return route.fallback();
    await route.fulfill({ json: { ok: true, trace_id: I.role, data: later } });
  });
  await activate(page.getByRole("button", { name: /Sentetik program seansı/ }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Seansı iptal et", exact: true }));
  const replacement = panel.getByRole("switch", { name: "Telafi seansı planla", exact: true });
  await expect(replacement).toBeVisible();
  await panel.getByText("Bu ve sonraki uygun seanslar", { exact: true }).click();
  await expect(replacement).toHaveCount(0);
  const effect = panel.locator("section").filter({ hasText: "İptal edince" });
  await expect(effect).toHaveCount(0);
  const end = panel.getByRole("button", { name: "Seriyi bu seanstan itibaren bitir", exact: true });
  await expect(end).toBeDisabled();
  await panel.getByLabel("Neden", { exact: true }).selectOption("Katılım yetersiz");
  await activate(end);
  const ask = page.getByRole("alertdialog", { name: "Seri bu seanstan itibaren bitirilsin mi?" });
  await expect(ask).toContainText("2 seans iptal edilir. Önceki seanslar kalır.");
  await expect(ask).toContainText("1 seans zaten iptal");
  await expect(ask.getByRole("listitem").filter({ hasText: /^16 Kas/ })).toHaveCount(1);
  await expect(ask.getByRole("listitem").filter({ hasText: /^23 Kas/ })).toHaveCount(1);
  await expect(ask).toContainText(/zaten iptal: 30 Kas/);
  await expect(ask).toContainText("6 kayıt");
  await expect(ask).toContainText("4 hak iade edilir.");
  expect(memberReads).toEqual([]);
  const people = ask.getByRole("button", { name: "Kişiler", exact: true });
  await activate(people);
  await expect(ask.getByRole("button", { name: "Yeniden dene", exact: true })).toBeVisible();
  creditsVisible = true;
  await activate(ask.getByRole("button", { name: "Yeniden dene", exact: true }));
  const names = (title: string) =>
    ask
      .locator("div", { has: page.getByText(title, { exact: true }) })
      .last()
      .getByRole("listitem");
  await expect(names("Hakkı iade edilenler")).toHaveText(["Haklı üye4 hak"]);
  await expect(names("İade edilecek hakkı olmayanlar")).toHaveText([
    "Süreli üye2 kayıt",
    "Diğer süreli üye2 kayıt",
  ]);
  await expect(ask.getByRole("button", { name: "Yeniden dene", exact: true })).toHaveCount(0);
  expect(memberReads.toSorted()).toEqual([first.id, later.id].toSorted());
  expect((await scanAccessibility(page, "schedule-cancel-series")).violations).toEqual([]);
  await activate(ask.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(ask).toHaveCount(0);
  await expect(effect).toHaveCount(0);
  expect(applied).toHaveLength(0);
  await activate(end);
  await expect(ask).toBeVisible();
  await activate(ask.getByRole("button", { name: "Seriyi bitir", exact: true }));
  await expectCompletion(page, "Seri bitirildi: 2 seans iptal edildi", panel);
  expect(applied).toEqual([token]);
  expect(previews).toHaveLength(2);
  expect(previews[0]).toMatchObject({ scope: "this_and_future", notify_members: true });
  expect(reread).toEqual(expect.arrayContaining([first.id, later.id]));
});

test("a replaced cancellation leaves the calendar and opens from the list of cancellations", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-16T05:30:00Z"));
  const state = await scheduleFixture(page, { withSession: true, managed: true, series: true });
  const list = page.getByRole("button", { name: /^İptal edilenler/ });
  const cancelled = page.getByRole("button", { name: /Sentetik program seansı/ });
  await expect(cancelled).toBeVisible();
  await activate(list);
  await expect(page.getByRole("dialog")).toContainText("İptal edilen seans yok.");
  state.session!.state = "cancelled";
  state.future!.starts_at = state.session!.starts_at;
  state.future!.ends_at = state.session!.ends_at;
  await page.reload();
  await expect(page.getByRole("button", { name: /İleri program seansı/ })).toBeVisible();
  await expect(cancelled).toHaveCount(0);
  await expect(list).toHaveAccessibleName("İptal edilenler (1)");
  await activate(list);
  const sheet = page.getByRole("dialog", { name: "İptal edilenler", exact: true });
  await expect(sheet.getByRole("listitem")).toHaveCount(1);
  await expect(sheet).toContainText("09:00 - 10:00");
  expect((await scanAccessibility(page, "schedule-cancelled-list")).violations).toEqual([]);
  await activate(cancelled);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("dialog")).toContainText("Sentetik program seansı");
  await expect(
    page.getByRole("dialog").getByText("İptal edildi", { exact: true }).first(),
  ).toBeVisible();
});

test("unsaved moves are kept or dropped only by an explicit choice", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-16T05:59:00Z"));
  const state = await scheduleFixture(page, {
    withSession: true,
    verifiedInstructor: true,
    managed: true,
    series: true,
    dragCase: true,
  });
  const card = page.getByRole("button", { name: /Sentetik program seansı/ });
  const draft = page.getByRole("region", { name: "Kaydedilmemiş değişiklikler" });
  const ask = page.getByRole("alertdialog", { name: "Taslak değişiklikler bırakılsın mı?" });
  const legend = page.getByText("Taslak (kaydedilmedi)", { exact: true });
  await expect(card).toBeVisible();
  await expect(legend).toHaveCount(0);
  await card.press("Shift+ArrowDown");
  await expect(legend).toBeVisible();
  await activate(draft.getByRole("button", { name: "Geri al", exact: true }));
  await expect(ask).toBeVisible();
  expect((await scanAccessibility(page, "schedule-discard")).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(draft).toBeVisible();
  await page.getByRole("combobox", { name: "Salon", exact: true }).selectOption({ index: 1 });
  await expect(ask).toBeVisible();
  await activate(ask.getByRole("button", { name: "Düzenlemeye devam et", exact: true }));
  await expect(page.getByRole("combobox", { name: "Salon", exact: true })).toHaveValue("");
  await expect(draft).toBeVisible();
  await activate(draft.getByRole("button", { name: "Geri al", exact: true }));
  await activate(ask.getByRole("button", { name: "Taslakları bırak", exact: true }));
  await expect(draft).toHaveCount(0);
  await expect(legend).toHaveCount(0);
  await expect(card).toBeVisible();
  expect(state.previews).toHaveLength(0);
  expect(state.changes).toHaveLength(0);
});

test("a newer detail version does not borrow resources from a stale calendar row", async ({
  page,
}) => {
  const state = await scheduleFixture(page, { withSession: true });
  expect(state.session).toBeDefined();
  state.session!.version = 4;
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("heading", { name: "Sentetik program seansı", exact: true }),
  ).toBeVisible();
  await expect(panel.getByText(state.fixture.rooms[0]!.name, { exact: true })).toHaveCount(0);
  await expect(panel.getByText("Tango", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Seansı düzenle", exact: true })).toBeDisabled();
  expect(state.writes).toEqual([]);
});

test("drag review counts paged active bookings and saves only the acknowledged preview", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-16T05:59:00Z"));
  const fixture = await scheduleFixture(page, {
    withSession: true,
    verifiedInstructor: true,
    managed: true,
    series: true,
    dragCase: true,
  });
  const event = page.getByRole("button", { name: /Sentetik program seansı/ });
  await event.scrollIntoViewIfNeeded();
  const box = await event.boundingBox();
  if (!box) throw new Error("Schedule event bounds unavailable");
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(18, box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 28, { steps: 8 });
  await page.mouse.up();

  const draft = page.getByRole("region", { name: "Kaydedilmemiş değişiklikler" });
  await expect(draft.getByRole("status")).toHaveText("1 seans değişti, 1 üye etkilenecek");
  await activate(draft.getByRole("button", { name: "Kaydet", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Değişiklikleri kaydet" });
  await expect(dialog).toContainText("Yalnızca bu haftanın seansları değişir.");
  await expect(dialog).toContainText("1 üyenin rezervasyonu etkilenir");
  await expect(dialog.getByRole("switch")).toBeChecked();
  const notify = dialog.getByRole("switch", { name: "Üyelere bildirim gönder", exact: true });
  await expect(notify).toBeEnabled();
  await activate(dialog.getByRole("radio", { name: /Bu ve sonraki haftalar/ }), "Space");
  await expect(dialog).toContainText("Bu seanstan sonraki haftalar da değişir.");
  await dialog.getByLabel("Gerekçe").fill("   ");
  await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByLabel("Gerekçe")).toHaveAttribute("aria-invalid", "true");
  expect(fixture.previews).toHaveLength(0);
  expect(fixture.changes).toHaveLength(0);
  await dialog.getByLabel("Gerekçe").fill("Program saati değişti");

  await expect.poll(() => fixture.previews.length).toBe(1);
  await expect(dialog).toContainText("2 üyenin rezervasyonu etkilenir");
  expect(fixture.previews[0]).toMatchObject({
    session_id: fixture.session!.id,
    scope: "this_and_future",
    reason: "Program saati değişti",
    notify_members: true,
  });
  expect(fixture.changes).toHaveLength(0);
  const save = dialog.getByRole("button", { name: "Kaydet", exact: true });
  await expect(save).toBeEnabled();
  let releasePreview!: () => void;
  const previewResponse = new Promise<void>((resolve) => {
    releasePreview = resolve;
  });
  await page.route(
    "**/functions/v1/backend-v1/session_change_preview_v1",
    async (route) => {
      await previewResponse;
      await route.fallback();
    },
    { times: 1 },
  );
  try {
    await activate(notify, "Space");
    await expect(notify).not.toBeChecked();
    await expect(save).toBeDisabled();
    expect(fixture.changes).toHaveLength(0);
  } finally {
    releasePreview();
  }
  await expect.poll(() => fixture.previews.length).toBe(2);
  expect(fixture.previews[1]).toMatchObject({
    session_id: fixture.session!.id,
    scope: "this_and_future",
    reason: "Program saati değişti",
    notify_members: false,
  });
  let releaseApply!: () => void;
  const applyResponse = new Promise<void>((resolve) => {
    releaseApply = resolve;
  });
  await page.route(
    "**/functions/v1/backend-v1/session_change_apply_v1",
    async (route) => {
      await applyResponse;
      await route.fallback();
    },
    { times: 1 },
  );
  try {
    await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
    await expect(dialog.getByRole("switch")).toBeDisabled();
  } finally {
    releaseApply();
  }
  await expect(dialog).toBeHidden();
  await expect(draft).toBeHidden();
  expect(fixture.changes).toHaveLength(1);
  expect(fixture.future!.version).toBe(4);
});

test("time and instructor changes apply an explicitly reviewed future scope and reread both occurrences", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-16T05:59:00Z"));
  const f = await scheduleFixture(page, {
    withSession: true,
    verifiedInstructor: true,
    managed: true,
    series: true,
  });
  const future = f.future!;
  const nextInstructor = "019a7b00-0000-7000-8000-000000000096";
  const preservedAssistant = { person_id: I.self, duty: "assistant" };
  const anchorCard = page.getByRole("button", { name: /Sentetik program seansı/ });
  await anchorCard.scrollIntoViewIfNeeded();
  await activate(anchorCard);
  let panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
  const day = panel.getByLabel("Gün", { exact: true });
  await expect(day).toHaveValue("2026-11-16");
  await day.selectOption("2026-11-17");
  await day.selectOption("custom");
  await expect(panel.getByLabel("Tarih", { exact: true })).toHaveValue("2026-11-17");
  await day.selectOption("2026-11-16");
  await panel.locator("#schedule-session-time").fill("15:20");
  const duration = panel.locator("#schedule-session-duration");
  await duration.selectOption("custom");
  await expect(panel.getByLabel("Dakika", { exact: true })).toHaveValue("60");
  await duration.selectOption("45");
  await activate(panel.locator('input[value="this_and_future"]'), "Space");
  await panel.locator("#schedule-session-reason").fill("Kontrollü ileri oluşum saat düzenlemesi");
  await activate(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }));
  expect(f.changes).toHaveLength(0);
  await activate(panel.getByRole("button", { name: "Onayla ve uygula", exact: true }));
  await expectCompletion(page, "Bu ve sonraki seanslar güncellendi", panel);
  expect(f.previews[0]).toMatchObject({
    scope: "this_and_future",
    patch: { interval: { starts_at: "2026-11-16T12:20:00Z", ends_at: "2026-11-16T13:05:00Z" } },
  });
  expect(f.session!.starts_at).toBe("2026-11-16T12:20:00.000Z");
  expect(future.starts_at).toBe("2026-11-17T12:20:00.000Z");
  expect(f.session!.version).toBe(4);
  expect(future.version).toBe(4);
  await activate(anchorCard);
  await expect(panel).toContainText("15:20");
  await activate(panel.getByRole("button", { name: "Eğitmeni değiştir", exact: true }));
  await panel.locator("#schedule-session-instructor").selectOption(nextInstructor);
  await activate(panel.locator('input[value="this_and_future"]'), "Space");
  await panel.getByLabel("Neden", { exact: true }).selectOption("Diğer");
  await panel.locator("#schedule-session-reason").fill("Kontrollü ileri oluşum eğitmen değişimi");
  await activate(panel.getByRole("button", { name: "Eğitmeni değiştir", exact: true }));
  expect(f.changes).toHaveLength(1);
  await activate(panel.getByRole("button", { name: "Onayla ve uygula", exact: true }));
  await expectCompletion(page, "Bu ve sonraki seanslar güncellendi", panel);
  await activate(anchorCard);
  await expect(panel).toContainText("İkinci sentetik eğitmen");
  for (const row of [f.session!, future]) {
    expect(row.version).toBe(5);
    expect(row.assignments).toEqual([
      preservedAssistant,
      { person_id: nextInstructor, duty: "instructor" },
    ]);
  }
  expect(f.previews[1]?.reason).toBe("Kontrollü ileri oluşum eğitmen değişimi");
  expect(f.previews[1]).toMatchObject({
    scope: "this_and_future",
    patch: { assignments: [preservedAssistant, { person_id: nextInstructor, duty: "instructor" }] },
  });
  await activate(panel.getByRole("button", { name: "Kapat", exact: true }));
  await page.reload();
  await activate(page.getByText("İleri program seansı", { exact: true }));
  panel = page.getByRole("dialog");
  await expect(panel).toContainText("15:20");
  await expect(panel).toContainText("İkinci sentetik eğitmen");
  expect(f.changes).toHaveLength(2);
  expect(f.writes).toEqual([]);
  await activate(panel.getByRole("button", { name: "Kapat", exact: true }));
});

async function verifyNativeScheduleScope(page: Page, scenario: "single" | "this_and_future") {
  await page.clock.setFixedTime(new Date("2026-11-16T05:59:00Z"));
  const f = await scheduleFixture(page, {
    withSession: true,
    verifiedInstructor: true,
    managed: true,
    series: true,
  });
  const occurrences = [f.session!, f.future!];
  const originalFutureStart = Date.parse(occurrences[1]!.starts_at);
  const localTime = new Intl.DateTimeFormat("tr-TR", {
    timeZone: "Europe/Istanbul",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const titles = ["Sentetik program seansı", "İleri program seansı"];
  const scope = `?org=${I.org}&center=${I.center}`;
  const instructorReads: string[] = [];
  let reader: "instructor" | "member" | undefined;
  const policy = {
    status: "not_configured",
    source: "current_policy",
    policy_version_id: null,
    terms: null,
    cutoff_at: null,
  } satisfies MemberLessonDiscovery["cancellation"];
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    if (!reader) return route.fallback();
    const operation = new URL(route.request().url()).pathname.split("/").at(-1);
    const request = route.request().postDataJSON();
    const personId = reader === "member" ? I.self : I.instructor;
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.role } });
    const list = (items: unknown[]) => ({
      items,
      next_cursor: null,
      as_of: new Date().toISOString(),
    });
    if (operation === "organizations_list_v1")
      return send(
        list([
          {
            id: I.org,
            name: "Fixture Studio",
            state: "active",
            access_mode: "normal",
            version: 1,
            self_management_scope: null,
            self_context: {
              person_id: personId,
              subscriber_number: null,
              centers: [
                {
                  center_id: I.center,
                  student: reader === "member",
                  instructor: reader === "instructor",
                  assistant: false,
                },
              ],
            },
          },
        ]),
      );
    if (operation === "session_get_v1" && reader === "instructor") {
      expect(request).toMatchObject({
        org_id: I.org,
        center_id: I.center,
        include_room_labels: true,
      });
      const row = occurrences.find(({ id }) => id === request.session_id);
      expect(row?.assignments).toContainEqual({ person_id: personId, duty: "instructor" });
      instructorReads.push(request.session_id);
      return send({ ...row, room_labels: [{ room_id: I.room, name: f.fixture.rooms[0]!.name }] });
    }
    if (operation !== "calendar_get_v1") return route.fallback();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center });
    if (reader === "member") {
      expect(request.member_discovery).toBe(true);
      expect(request).not.toHaveProperty("resource");
    } else {
      expect(request.resource).toEqual({ kind: "person", id: personId });
      expect(request.include_room_labels).toBe(true);
    }
    const items = occurrences.flatMap((row, index) => {
      if (
        Date.parse(row.starts_at) >= Date.parse(request.interval.ends_at) ||
        Date.parse(row.ends_at) <= Date.parse(request.interval.starts_at)
      )
        return [];
      const item: CalendarItem = {
        id: row.id,
        type: "session",
        center_id: I.center,
        starts_at: row.starts_at,
        ends_at: row.ends_at,
        title: titles[index]!,
        resources: [{ kind: "room", id: I.room }],
      };
      if (reader === "instructor")
        return row.assignments.some((assignment) => assignment.person_id === personId)
          ? [item]
          : [];
      return [
        {
          ...item,
          capacity: row.capacity,
          member_lesson: {
            version: row.version,
            format: "group",
            state: "planned",
            attendance_state: row.attendance_state,
            instructor_labels: [f.fixture.people[0]!.display_name],
            room_labels: [f.fixture.rooms[0]!.name],
            booking_window: {
              state: "not_configured",
              policy_version_id: null,
              opens_at: null,
              closes_at: null,
            },
            cancellation: policy,
            own_reservation: null,
            waitlist_enabled: false,
            own_waitlist: null,
          } satisfies MemberLessonDiscovery,
        },
      ];
    });
    return send(list(items));
  });

  async function changeTime(time: string, changeScope: "single" | "this_and_future") {
    reader = undefined;
    await page.goto(`${origin}/o/${I.org}/c/${I.center}/schedule`);
    await activate(page.getByText(titles[0]!, { exact: true }));
    const panel = page.getByRole("dialog");
    await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
    await panel.locator("#schedule-session-time").fill(time);
    await activate(panel.locator(`input[value="${changeScope}"]`), "Space");
    await panel.locator("#schedule-session-reason").fill("Sentetik seans saati düzeltmesi");
    const previous = f.changes.length;
    await activate(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }));
    if (changeScope === "this_and_future") {
      expect(f.changes).toHaveLength(previous);
      await activate(panel.getByRole("button", { name: "Onayla ve uygula", exact: true }));
    }
    await expectCompletion(
      page,
      changeScope === "single"
        ? "Yalnız {{date}} seansı değişti"
        : "Bu ve sonraki seanslar güncellendi",
      panel,
    );
    expect(f.changes).toHaveLength(previous + 1);
    expect(f.previews.at(-1)).toMatchObject({ scope: changeScope, session_id: occurrences[0]!.id });
  }

  async function observeTimes(times: readonly [string, string]) {
    reader = "member";
    await page.goto(`${origin}/member/classes${scope}`);
    const monday = page.locator(`#member-class-${occurrences[0]!.id}`);
    await expect(monday.locator("xpath=ancestor::*[@role='listitem'][1]")).toContainText(times[0]);
    await activate(page.getByRole("radio", { name: "17 Kasım 2026 Salı", exact: true }));
    const tuesday = page.locator(`#member-class-${occurrences[1]!.id}`);
    await expect(tuesday.locator("xpath=ancestor::*[@role='listitem'][1]")).toContainText(times[1]);

    reader = "instructor";
    const beforeRead = instructorReads.length;
    await page.goto(`${origin}/instructor/schedule${scope}`);
    await activate(page.getByRole("radio", { name: "Ajanda", exact: true }));
    for (const [index, title] of titles.entries()) {
      const item = page.getByRole("button", { name: new RegExp(title) });
      await expect(item).toHaveCount(1);
      await expect(item).toContainText(times[index]!);
    }
    expect(instructorReads.slice(beforeRead).sort()).toEqual(
      occurrences.map(({ id }) => id).sort(),
    );
  }

  if (scenario === "single") {
    await changeTime("15:20", "single");
    expect(occurrences.map(({ version }) => version)).toEqual([4, 3]);
    expect(Date.parse(occurrences[1]!.starts_at)).toBe(originalFutureStart);
    await observeTimes(["15:20", localTime.format(originalFutureStart)]);
  } else {
    // The single-edit behavior has its own full UI acceptance above.
    // Begin this independent native workflow from its already-committed
    // source state, then test the future edit through the UI and both readers.
    const existing = occurrences[0]!;
    // The single edit previously committed 15:20 Europe/Istanbul (12:20 UTC),
    // a six-hour move from the fixture's original 09:20 local start.
    const committedStart = Date.parse("2026-11-16T12:20:00.000Z");
    const committedDelta = committedStart - Date.parse(existing.starts_at);
    existing.starts_at = new Date(committedStart).toISOString();
    existing.ends_at = new Date(Date.parse(existing.ends_at) + committedDelta).toISOString();
    existing.version = 4;
    expect(occurrences.map(({ version }) => version)).toEqual([4, 3]);
    expect(Date.parse(occurrences[1]!.starts_at)).toBe(originalFutureStart);
    await changeTime("15:40", "this_and_future");
    expect(occurrences.map(({ version }) => version)).toEqual([5, 4]);
    const movedFutureStart = originalFutureStart + 20 * 60_000;
    expect(Date.parse(occurrences[1]!.starts_at)).toBe(movedFutureStart);
    await observeTimes(["15:40", localTime.format(movedFutureStart)]);
  }
  expect(f.writes).toEqual([]);
}

test("single schedule change reaches instructor and member", async ({ page }) => {
  await verifyNativeScheduleScope(page, "single");
});

test("future schedule change reaches instructor and member", async ({ page }) => {
  await verifyNativeScheduleScope(page, "this_and_future");
});

test("staff with schedule management move one session without a capacity or cancellation choice", async ({
  page,
}) => {
  const state = await scheduleFixture(page, {
    withSession: true,
    managed: true,
    staff: ["person.read", "schedule.read", "schedule.manage"],
  });
  await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
  const panel = page.getByRole("dialog");
  await expect(panel.getByText(common.schedule.capacityLimitHint, { exact: true })).toBeVisible();
  await expect(panel.getByText(common.schedule.weekly, { exact: true })).toHaveCount(0);
  await activate(panel.getByRole("button", { name: "Vazgeç", exact: true }));

  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  await expect(
    panel.getByRole("button", { name: common.schedule.panelTitles.cancel, exact: true }),
  ).toHaveCount(0);
  await activate(panel.getByRole("button", { name: "Seansı düzenle", exact: true }));
  await expect(panel.locator("#schedule-session-reason")).toBeVisible();
  await expect(panel.locator("#schedule-session-capacity")).toHaveCount(0);
  await panel.getByLabel("Başlangıç", { exact: true }).fill("10:00");
  await panel.locator("#schedule-session-reason").fill("Eğitmenin isteği");
  await activate(panel.getByRole("button", { name: "Değişikliği kaydet", exact: true }));
  await expectCompletion(page, "Yalnız {{date}} seansı değişti", panel);
  expect(state.previews).toHaveLength(1);
  expect(state.previews[0]).toMatchObject({ scope: "single" });
  expect(state.previews[0]!.patch).not.toHaveProperty("capacity");
  expect(state.changes).toHaveLength(1);
});

test("staff who only read the schedule open a session without planning actions", async ({
  page,
}) => {
  const state = await scheduleFixture(page, {
    withSession: true,
    managed: true,
    staff: ["schedule.read"],
  });
  await activate(page.getByText("Sentetik program seansı", { exact: true }));
  const panel = page.getByRole("dialog");
  await expect(panel.getByText("2 / 12", { exact: true })).toBeVisible();
  for (const name of [
    "Seansı düzenle",
    common.schedule.panelTitles.instructor,
    common.schedule.panelTitles.cancel,
  ])
    await expect(panel.getByRole("button", { name, exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});
