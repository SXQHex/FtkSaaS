import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { CalendarItem, SessionView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({
  scopedBackend: vi.fn(async () => ({ call, read: call })),
}));
vi.mock("../../lib/page-reads", () => ({
  gatheringBackend: vi.fn(async () => ({ call, read: call })),
}));
import {
  readScheduleEditor,
  readScheduleHasFutureSessions,
  readScheduleRange,
  readScheduleReplacements,
} from "./schedule-read";

const scope = { accountId: "fixture-account", orgId: "fixture-org", centerId: "fixture-center" };
it("reads a durable replacement relation through its source selector and rejects a different source", async () => {
  const row = {
    exists: true,
    entity: { type: "sessions", id: "replacement" },
    state: "planned",
    versions: [{ entity: { type: "sessions", id: "replacement" }, version: 4 }],
    current: {
      operation: "replacement_session_create_v1",
      values: {
        replaces_id: "source",
        interval: { starts_at: "2026-11-18T10:00:00Z", ends_at: "2026-11-18T11:00:00Z" },
      },
    },
  };
  call.mockResolvedValueOnce({ items: [row], next_cursor: null });
  expect(await readScheduleReplacements(scope, "source")).toEqual([
    { id: "replacement", version: 4, state: "planned", interval: row.current.values.interval },
  ]);
  expect(call).toHaveBeenLastCalledWith(
    "management_state_get_v1",
    expect.objectContaining({
      operation: "replacement_session_create_v1",
      selector: { operation: "replacement_session_create_v1", key: { replaces_id: "source" } },
    }),
  );
  call.mockResolvedValueOnce({
    items: [
      {
        ...row,
        current: { ...row.current, values: { ...row.current.values, replaces_id: "other" } },
      },
    ],
    next_cursor: null,
  });
  await expect(readScheduleReplacements(scope, "source")).rejects.toThrow(
    "SCHEDULE_REPLACEMENT_UNAVAILABLE",
  );
});
it("accepts a real empty replacement page but rejects a repeated relationship cursor", async () => {
  call.mockResolvedValueOnce({ items: [], next_cursor: null });
  expect(await readScheduleReplacements(scope, "source")).toEqual([]);
  call.mockResolvedValue({ items: [], next_cursor: "again" });
  await expect(readScheduleReplacements(scope, "source")).rejects.toThrow(
    "SCHEDULE_CURSOR_UNAVAILABLE",
  );
});
const interval = { starts_at: "2026-11-15T00:00:00Z", ends_at: "2026-11-16T00:00:00Z" };
const item = (id: string, type: CalendarItem["type"] = "event"): CalendarItem => ({
  id,
  type,
  center_id: scope.centerId,
  title: "Synthetic lesson",
  starts_at: "2026-11-15T09:00:00Z",
  ends_at: "2026-11-15T10:00:00Z",
});
const session = (): SessionView => ({
  id: "fixture-session",
  class_id: null,
  discipline_id: "fixture-discipline",
  format: "group",
  starts_at: "2026-11-15T09:00:00Z",
  ends_at: "2026-11-15T10:00:00Z",
  state: "planned",
  attendance_state: "open",
  assignments: [],
  version: 3,
  capacity: {
    total: 12,
    held: 2,
    remaining: 10,
    category_held: null,
    category_remaining: null,
    room_capacity: null,
  },
});
const page = (items: CalendarItem[], next_cursor?: string) => ({
  items,
  next_cursor,
  as_of: "2026-11-15T08:00:00Z",
});
beforeEach(() => {
  call.mockReset();
});

describe("native visible calendar range", () => {
  it("uses the authorized session summary and current capacity in the calendar page", async () => {
    const current = session();
    const occurrence = {
      ...item(current.id, "session"),
      capacity: current.capacity,
      session_summary: {
        class_id: current.class_id,
        format: current.format,
        state: current.state,
        attendance_state: current.attendance_state,
        assignments: current.assignments,
        version: current.version,
      },
    } satisfies CalendarItem;
    call.mockResolvedValueOnce(page([occurrence])).mockResolvedValueOnce(current);
    const result = await readScheduleRange(scope, interval);
    expect(result.entries).toMatchObject([
      {
        type: "session",
        session: {
          id: current.id,
          starts_at: current.starts_at,
          ends_at: current.ends_at,
          version: current.version,
          state: current.state,
          capacity: current.capacity,
        },
      },
    ]);
    expect(call).toHaveBeenCalledExactlyOnceWith(
      "calendar_get_v1",
      expect.objectContaining({ center_id: scope.centerId, include_session_summary: true }),
    );
  });

  it("keeps native events and summarized sessions distinct without fetching either exact detail", async () => {
    const current = session();
    const occurrence = {
      ...item(current.id, "session"),
      capacity: current.capacity,
      session_summary: {
        class_id: current.class_id,
        format: current.format,
        state: current.state,
        attendance_state: current.attendance_state,
        assignments: current.assignments,
        version: current.version,
      },
    } satisfies CalendarItem;
    const event = item("fixture-event");
    call.mockResolvedValue(page([occurrence, event]));
    const result = await readScheduleRange(scope, interval);
    expect(result.entries).toHaveLength(2);
    expect(result.entries.find((row) => row.type === "event")).toEqual({
      type: "event",
      item: event,
    });
    expect(result.entries.find((row) => row.type === "session")).toMatchObject({
      item: occurrence,
      session: { id: current.id, version: current.version, capacity: current.capacity },
    });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      "calendar_get_v1",
      expect.objectContaining({ org_id: scope.orgId, center_id: scope.centerId, interval }),
    );
  });

  it("uses one intersection cursor, including a match on its second page", async () => {
    call.mockImplementation(async (_operation, request) => {
      expect(request.org_id).toBe(scope.orgId);
      expect(request.center_id).toBe(scope.centerId);
      expect(request.interval).toEqual(interval);
      expect(request.resource).toEqual({ kind: "room", id: "room" });
      expect(request.resource_person_id).toBe("teacher");
      expect(request.include_session_summary).toBe(true);
      return request.page.cursor ? page([item("shared")]) : page([], "intersection-next");
    });
    const result = await readScheduleRange(scope, interval, {
      roomId: "room",
      instructorId: "teacher",
    });
    expect(result.entries.map((entry) => entry.item.id)).toEqual(["shared"]);
    expect(result.reads.map((read) => read.asOf.length)).toEqual([2]);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("rejects repeated pagination rather than looping or showing partial success", async () => {
    call.mockResolvedValue(page([], "repeated"));
    await expect(readScheduleRange(scope, interval)).rejects.toThrow("SCHEDULE_CURSOR_UNAVAILABLE");
    expect(call).toHaveBeenCalledTimes(2);
  });

  it.each(["center", "outside", "duplicate"])("rejects a %s violation", async (failure) => {
    const row = item("one");
    if (failure === "center") row.center_id = "different-center";
    if (failure === "outside") {
      row.starts_at = interval.ends_at;
      row.ends_at = "2026-11-16T01:00:00Z";
    }
    call.mockResolvedValue(page(failure === "duplicate" ? [row, row] : [row]));
    await expect(readScheduleRange(scope, interval)).rejects.toThrow(
      "SCHEDULE_CALENDAR_UNAVAILABLE",
    );
  });

  it("rejects a session changed since the calendar read instead of mixing snapshots", async () => {
    call.mockImplementation(async (operation) =>
      operation === "calendar_get_v1"
        ? page([item("fixture-session", "session")])
        : { ...session(), starts_at: "2026-11-15T09:30:00Z" },
    );
    await expect(readScheduleRange(scope, interval)).rejects.toThrow("SCHEDULE_CALENDAR_CHANGED");
  });
});

it("offers future scope only when a later actual planned occurrence is discovered through the native cursor", async () => {
  const context = { client: new QueryClient(), signal: new AbortController().signal };
  const row = (id: string, state: string, starts_at: string) => ({
    exists: true,
    state,
    entity: { type: "sessions", id },
    current: {
      operation: "session_change_preview_v1",
      values: { session_id: id, patch: { interval: { starts_at } } },
    },
  });
  const as_of = "2026-11-18T12:00:00Z";
  const first = [
    row("fixture-session", "planned", "2026-11-25T12:00:00Z"),
    row("cancelled", "cancelled", "2026-11-25T12:00:00Z"),
    row("past", "planned", "2026-11-16T12:00:00Z"),
  ];
  call.mockResolvedValueOnce({ items: first, next_cursor: "next", as_of });
  call.mockResolvedValueOnce({
    items: [row("future", "planned", "2026-11-25T12:00:00Z")],
    next_cursor: null,
    as_of,
  });
  await expect(readScheduleHasFutureSessions(scope, "fixture-session", context)).resolves.toBe(
    true,
  );
  expect(call).toHaveBeenNthCalledWith(
    2,
    "management_state_get_v1",
    expect.objectContaining({
      org_id: scope.orgId,
      center_id: scope.centerId,
      selector: {
        operation: "session_change_preview_v1",
        key: { session_id: "fixture-session", scope: "this_and_future" },
      },
      page: { limit: 50, cursor: "next" },
    }),
    context.signal,
  );
  call.mockResolvedValueOnce({ items: first, next_cursor: null, as_of });
  await expect(readScheduleHasFutureSessions(scope, "fixture-session", context)).resolves.toBe(
    false,
  );
  expect(call.mock.calls.every(([operation]) => operation === "management_state_get_v1")).toBe(
    true,
  );
});

describe("session detail and independent editor prerequisite", () => {
  const upcoming = () => ({
    ...session(),
    starts_at: "2099-01-01T09:00:00Z",
    ends_at: "2099-01-01T10:00:00Z",
  });

  it("reads an elapsed session without requesting editing prerequisites", async () => {
    call.mockResolvedValueOnce({
      ...session(),
      starts_at: "2000-01-01T09:00:00Z",
      ends_at: "2000-01-01T10:00:00Z",
    });
    await expect(readScheduleEditor(scope, "fixture-session")).resolves.toMatchObject({
      session: { state: "planned" },
      resources: null,
    });
    expect(call.mock.calls.map(([operation]) => operation)).toEqual(["session_get_v1"]);
  });

  it("keeps a readable session visible when native scheduling policy is missing, without inventing resources", async () => {
    call.mockImplementation(async (operation) => {
      if (operation === "session_get_v1") return upcoming();
      throw new BackendError({
        code: "POLICY_NOT_CONFIGURED",
        retryable: false,
        trace_id: "synthetic-trace",
      });
    });
    await expect(readScheduleEditor(scope, "fixture-session")).resolves.toEqual({
      session: upcoming(),
      resources: null,
    });
  });

  it("does not convert permission loss into a read-only fallback", async () => {
    call.mockImplementation(async (operation) => {
      if (operation === "session_get_v1") return upcoming();
      throw new BackendError({ code: "FORBIDDEN", retryable: false, trace_id: "synthetic-trace" });
    });
    await expect(readScheduleEditor(scope, "fixture-session")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("rejects an absent management projection rather than treating it as an empty replacement list", async () => {
    call.mockImplementation(async (operation) =>
      operation === "session_get_v1" ? upcoming() : { items: [] },
    );
    await expect(readScheduleEditor(scope, "fixture-session")).rejects.toThrow(
      "SCHEDULE_EDITOR_UNAVAILABLE",
    );
  });
});
