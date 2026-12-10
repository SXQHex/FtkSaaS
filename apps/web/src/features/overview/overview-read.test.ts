import { beforeEach, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { SessionView, ReservationView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import {
  overviewDay,
  readOverviewDay,
  readOverviewLabels,
  readOverviewParticipants,
  type OverviewSession,
} from "./overview-read";
const { range, exact, instructors, participants, room } = vi.hoisted(() => ({
  range: vi.fn(),
  exact: vi.fn(),
  instructors: vi.fn(),
  participants: vi.fn(),
  room: vi.fn(),
}));
vi.mock("../schedule/schedule-read", () => ({
  readScheduleRange: range,
  readScheduleSession: exact,
}));
vi.mock("../session-detail/session-detail-read", () => ({
  readSessionInstructors: instructors,
  readSessionParticipants: async (
    ...[scope, sessionId, personId, cursor, context, select]: Parameters<
      typeof import("../session-detail/session-detail-read").readSessionParticipants
    >
  ) => {
    const page = (await participants(
      scope,
      sessionId,
      personId,
      cursor,
      ...(context ? [context] : []),
    )) as { items: ReturnType<typeof row>[]; next_cursor: string | null };
    if (!select) return page;
    const selected = select(page.items.map(({ reservation }) => reservation));
    const ids = new Set(selected.map(({ id }) => id));
    return { ...page, items: page.items.filter(({ reservation }) => ids.has(reservation.id)) };
  },
}));
vi.mock("../studio/studio", () => ({ readStudioResource: room }));
const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`,
  scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const session: SessionView = {
  id: id(4),
  class_id: null,
  discipline_id: id(5),
  format: "group",
  state: "planned",
  attendance_state: "open",
  starts_at: "2026-11-16T13:00:00Z",
  ends_at: "2026-11-16T14:00:00Z",
  assignments: [],
  version: 2,
  capacity: {
    total: 12,
    held: 4,
    remaining: 8,
    category_held: null,
    category_remaining: null,
    room_capacity: 20,
  },
};
const entry: OverviewSession = {
  type: "session",
  session,
  item: {
    id: session.id,
    type: "session",
    center_id: scope.centerId,
    title: "Sentetik ders",
    starts_at: session.starts_at,
    ends_at: session.ends_at,
    resources: [{ kind: "room", id: id(6) }],
  },
};
const row = (n: number, state: ReservationView["state"] = "active") => ({
  reservation: {
    id: id(n),
    session_id: session.id,
    person_id: id(7),
    state,
    mode: "flexible" as const,
    version: 1,
  },
  person: undefined,
});
beforeEach(() => {
  range.mockReset();
  exact.mockReset();
  instructors.mockReset();
  participants.mockReset();
  room.mockReset();
});
it("uses center-local day boundaries through 23/25-hour DST days", async () => {
  expect((await overviewDay("America/New_York", "2026-03-08T12:00:00Z")).interval).toEqual({
    starts_at: "2026-03-08T05:00:00Z",
    ends_at: "2026-03-09T04:00:00Z",
  });
  expect((await overviewDay("America/New_York", "2026-11-01T12:00:00Z")).interval).toEqual({
    starts_at: "2026-11-01T04:00:00Z",
    ends_at: "2026-11-02T05:00:00Z",
  });
});
it("reads one local day and preserves native lifecycle instead of completing past planned sessions", async () => {
  const past = {
    ...entry,
    item: {
      ...entry.item,
      id: id(8),
      starts_at: "2026-11-16T10:00:00Z",
      ends_at: "2026-11-16T11:00:00Z",
    },
    session: {
      ...session,
      id: id(8),
      starts_at: "2026-11-16T10:00:00Z",
      ends_at: "2026-11-16T11:00:00Z",
    },
  };
  range.mockResolvedValue({ entries: [entry, past], reads: [] });
  const result = await readOverviewDay(scope, "Europe/Istanbul", "2026-11-16T12:00:00Z");
  expect(result.sessions.map((r) => r.session.id)).toEqual([id(8), session.id]);
  expect(result.sessions[0]?.session.state).toBe("planned");
  expect(result.nextId).toBe(session.id);
  expect(result.clockIndex).toBe(1);
  expect(result.minutesUntilNext).toBe(60);
  expect(range).toHaveBeenCalledWith(
    scope,
    {
      starts_at: "2026-11-15T21:00:00Z",
      ends_at: "2026-11-16T21:00:00Z",
    },
    undefined,
    undefined,
    undefined,
    { managementLabels: true },
  );
});
it("distinguishes a successfully read empty day from denied access without inventing a next lesson", async () => {
  range.mockResolvedValueOnce({ entries: [], reads: [] });
  const result = await readOverviewDay(scope, "Europe/Istanbul", "2026-11-16T12:00:00Z");
  expect(result).toMatchObject({ sessions: [], clockIndex: 0, minutesUntilNext: 0 });
  expect(result.nextId).toBeUndefined();

  const denied = new BackendError({ code: "FORBIDDEN", retryable: false, trace_id: id(10) });
  range.mockRejectedValueOnce(denied);
  await expect(readOverviewDay(scope, "Europe/Istanbul", "2026-11-16T12:00:00Z")).rejects.toBe(
    denied,
  );
  expect(range).toHaveBeenCalledTimes(2);
  expect(exact).not.toHaveBeenCalled();
  expect(participants).not.toHaveBeenCalled();
});

it("does not expose a completed or cancelled native session as the next planned lesson", async () => {
  const completed = { ...entry, session: { ...session, state: "occurred" as const } };
  const cancelled = {
    ...entry,
    item: { ...entry.item, id: id(8) },
    session: { ...session, id: id(8), state: "cancelled" as const },
  };
  range.mockResolvedValue({ entries: [completed, cancelled], reads: [] });
  const result = await readOverviewDay(scope, "Europe/Istanbul", "2026-11-16T12:00:00Z");
  expect(result.sessions.map((row) => row.session.state)).toEqual(["occurred", "cancelled"]);
  expect(result.nextId).toBeUndefined();
  expect(result.minutesUntilNext).toBe(0);
});
it("uses safe assigned room labels and refuses a different session version", async () => {
  instructors.mockResolvedValue({
    session: { ...session, room_labels: [{ room_id: id(6), name: "Atanmış salon" }] },
    instructors: [],
  });
  expect((await readOverviewLabels(scope, [entry])).get(session.id)?.rooms).toEqual([
    "Atanmış salon",
  ]);
  expect(room).not.toHaveBeenCalled();
  expect(instructors).toHaveBeenCalledWith(scope, session.id, true);
  instructors.mockResolvedValue({ session: { ...session, version: 3 }, instructors: [] });
  await expect(readOverviewLabels(scope, [entry])).rejects.toThrow("OVERVIEW_SESSION_CHANGED");
});
it("uses room and instructor labels from the same authorized session version", async () => {
  const projected: OverviewSession = {
    ...entry,
    item: {
      ...entry.item,
      session_summary: {
        class_id: null,
        format: "group",
        state: "planned",
        attendance_state: "open",
        version: session.version,
        assignments: [],
        room_labels: [{ room_id: id(6), name: "Atanmış salon" }],
        instructor_labels: [],
      },
    },
  };
  expect((await readOverviewLabels(scope, [projected])).get(session.id)).toEqual({
    rooms: ["Atanmış salon"],
    instructors: [],
  });
  expect(instructors).not.toHaveBeenCalled();
  expect(room).not.toHaveBeenCalled();
  expect(exact).not.toHaveBeenCalled();

  projected.item.session_summary!.room_labels = undefined;
  projected.item.session_summary!.instructor_labels = [
    { person_id: id(7), name: "Yetkili eğitmen" },
  ];
  exact.mockResolvedValue({ ...session, room_labels: [{ room_id: id(6), name: "Atanmış salon" }] });
  expect((await readOverviewLabels(scope, [projected])).get(session.id)).toEqual({
    rooms: ["Atanmış salon"],
    instructors: ["Yetkili eğitmen"],
  });
  expect(exact).toHaveBeenCalledExactlyOnceWith(scope, session.id, true, undefined);
  expect(instructors).not.toHaveBeenCalled();
});

it("restricted room labels stay unknown while transport failure remains an error", async () => {
  instructors.mockResolvedValue({ session, instructors: [] });
  room.mockRejectedValue(
    new BackendError({ code: "FORBIDDEN", retryable: false, trace_id: id(10) }),
  );
  expect((await readOverviewLabels(scope, [entry])).get(session.id)).toEqual({
    instructors: [],
    rooms: [],
  });
  room.mockRejectedValue(new BackendError());
  await expect(readOverviewLabels(scope, [entry])).rejects.toThrow();
});
it("previews at most three native registered members, following only the selected session cursor", async () => {
  participants
    .mockResolvedValueOnce({ items: [row(20, "cancelled")], next_cursor: "next" })
    .mockResolvedValueOnce({
      items: [row(21), row(22), row(23), row(24)],
      next_cursor: "unneeded",
    });
  const { rows: result, visibleCount } = await readOverviewParticipants(scope, session.id);
  expect(result.map((r) => r.reservation.id)).toEqual([id(21), id(22), id(23)]);
  expect(visibleCount).toBeNull();
  expect(participants).toHaveBeenCalledTimes(2);
  expect(participants).toHaveBeenLastCalledWith(scope, session.id, undefined, "next");
});
it("counts registered members when an already-read roster page completes the list", async () => {
  participants.mockResolvedValueOnce({
    items: [row(20, "cancelled"), row(21), row(22, "completed"), row(23), row(24)],
    next_cursor: null,
  });
  const result = await readOverviewParticipants(scope, session.id);
  expect(result.rows.map((r) => r.reservation.id)).toEqual([id(21), id(22), id(23)]);
  expect(result.visibleCount).toBe(4);
  expect(participants).toHaveBeenCalledTimes(1);
});
it("shares the owning Query context through overview sources and subsequent cursor reads", async () => {
  const context = { client: new QueryClient(), signal: new AbortController().signal };
  range.mockResolvedValue({ entries: [entry], reads: [] });
  instructors.mockResolvedValue({ session, instructors: [] });
  room.mockResolvedValue({ name: "Atanmış salon" });
  participants
    .mockResolvedValueOnce({ items: [row(21)], next_cursor: "next" })
    .mockResolvedValueOnce({ items: [row(22)], next_cursor: null });

  await readOverviewDay(scope, "Europe/Istanbul", "2026-11-16T12:00:00Z", context);
  await readOverviewLabels(scope, [entry], context);
  await readOverviewParticipants(scope, session.id, context);

  expect(range).toHaveBeenCalledWith(
    scope,
    {
      starts_at: "2026-11-15T21:00:00Z",
      ends_at: "2026-11-16T21:00:00Z",
    },
    undefined,
    undefined,
    context,
    { managementLabels: true },
  );
  expect(instructors).toHaveBeenCalledExactlyOnceWith(scope, session.id, true, context);
  expect(room).toHaveBeenCalledExactlyOnceWith(scope, "room", id(6), context);
  expect(participants).toHaveBeenNthCalledWith(1, scope, session.id, undefined, undefined, context);
  expect(participants).toHaveBeenNthCalledWith(2, scope, session.id, undefined, "next", context);
});
it("rejects repeated native reservation evidence across preview pages", async () => {
  participants
    .mockResolvedValueOnce({ items: [row(21)], next_cursor: "next" })
    .mockResolvedValueOnce({ items: [row(21)], next_cursor: null });
  await expect(readOverviewParticipants(scope, session.id)).rejects.toThrow(
    "OVERVIEW_PARTICIPANTS_UNAVAILABLE",
  );
});
