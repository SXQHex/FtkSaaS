import { beforeEach, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { SessionView, AttendanceView, ReservationView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { i18n } from "../../i18n";
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({
  scopedBackend: vi.fn(async () => ({ call, read: call })),
}));
import {
  readMemberReservations,
  readProfileReservations,
  memberReservationRows,
} from "./reservations";
const id = (n: number) => `019a7b00-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(2), orgId: id(3), centerId: id(4) },
  personId = id(6);
const row = (n = 20): ReservationView => ({
  id: id(n),
  session_id: id(30),
  person_id: personId,
  state: "completed",
  mode: "flexible",
  version: 2,
});
const session = (): SessionView => ({
  id: id(30),
  class_id: null,
  discipline_id: id(9),
  format: "group",
  starts_at: "2026-11-16T10:00:00Z",
  ends_at: "2026-11-16T11:00:00Z",
  state: "occurred",
  attendance_state: "closed",
  assignments: [],
  capacity: {
    total: 8,
    held: 1,
    remaining: 7,
    category_held: null,
    category_remaining: null,
    room_capacity: null,
  },
  version: 4,
  shared_participants: [
    { person_id: id(99), display_name: "Other member synthetic", email: "other@example.invalid" },
  ],
});
const entry = (person = personId): AttendanceView["entries"][number] => ({
  reservation_id: id(20),
  person_id: person,
  result: person === personId ? "attended" : "blocked",
  version: 1,
  protected: false,
  eligibility_snapshot: null,
});
const attendance = (): AttendanceView => ({
  session_id: id(30),
  session_version: 4,
  closure_state: "closed",
  revision: 1,
  entries: [entry(), entry(id(99))],
});
let rows: ReservationView[], nativeSession: SessionView, nativeAttendance: AttendanceView;
beforeEach(() => {
  call.mockReset();
  rows = [row()];
  nativeSession = session();
  nativeAttendance = attendance();
  call.mockImplementation(async (op) => {
    if (op === "reservation_list_v1")
      return { items: rows, next_cursor: "native-next", as_of: "2026-11-16T13:00:00+03:00" };
    if (op === "session_get_v1") return nativeSession;
    if (op === "attendance_get_v1") return nativeAttendance;
    throw new Error("UNEXPECTED_READ");
  });
});
it("reads only the requested native cursor page and discards other members and session contact metadata", async () => {
  rows = [row(), { ...row(21), state: "cancelled" }];
  const result = await readMemberReservations(scope, personId, "native-current");
  expect(call.mock.calls[0]).toEqual([
    "reservation_list_v1",
    expect.objectContaining({
      org_id: scope.orgId,
      center_id: scope.centerId,
      person_id: personId,
      page: { limit: 20, sort: "created_at_desc", cursor: "native-current" },
    }),
  ]);
  expect(call.mock.calls.filter((x) => x[0] === "reservation_list_v1")).toHaveLength(1);
  expect(call.mock.calls.filter((x) => x[0] === "session_get_v1")).toHaveLength(1);
  expect(call.mock.calls.filter((x) => x[0] === "attendance_get_v1")).toHaveLength(1);
  expect(result.items[0]!.attendance).toEqual({ result: "attended" });
  expect(result.items[1]!.attendance).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("Other member");
  expect(JSON.stringify(result)).not.toContain("other@example.invalid");
  expect(result.nextCursor).toBe("native-next");
  expect(result.partial).toBe(false);
});
it("keeps reservation cursors bound to their original owner across linked history", async () => {
  const formerPersonId = id(7);
  const person = { id: personId, linked_person_ids: [personId, formerPersonId] };
  const context = { client: new QueryClient(), signal: new AbortController().signal };
  const stamp = "2026-11-16T13:00:00+03:00";
  const primaryRows = Array.from({ length: 19 }, (_, index) => row(index + 100));
  const firstLinked = { ...row(140), person_id: formerPersonId };
  const secondLinked = { ...row(141), person_id: formerPersonId };
  const answer = (
    operation: string,
    request: { person_id?: string; page: { cursor?: string; limit?: number } },
  ) => {
    if (operation === "session_get_v1") return nativeSession;
    expect(operation).toBe("reservation_list_v1");
    if (request.person_id === personId)
      return { items: primaryRows, next_cursor: null, as_of: stamp };
    expect(request.person_id).toBe(formerPersonId);
    if (!request.page.cursor) {
      expect(request.page.limit).toBe(1);
      return { items: [firstLinked], next_cursor: "linked-cursor", as_of: stamp };
    }
    expect(request.page).toMatchObject({ cursor: "linked-cursor", limit: 20 });
    return { items: [secondLinked], next_cursor: null, as_of: stamp };
  };
  call.mockImplementation(async (operation, request) =>
    operation === "page_reads_get_v1"
      ? {
          results: request.reads.map((read: { operation: string; request: never }) => ({
            operation: read.operation,
            result: { ok: true, data: answer(read.operation, read.request), trace_id: id(9) },
          })),
        }
      : answer(operation, request),
  );
  const options = { includeAttendance: false };
  const first = await readProfileReservations(scope, person, undefined, "past", options, context);
  expect(first.items.map(({ reservation }) => reservation)).toEqual([...primaryRows, firstLinked]);
  expect(first.nextCursor).toEqual({ personId: formerPersonId, cursor: "linked-cursor" });
  const second = await readProfileReservations(
    scope,
    person,
    first.nextCursor!,
    "past",
    options,
    context,
  );
  expect(second.items.map(({ reservation }) => reservation)).toEqual([secondLinked]);
  expect(second.nextCursor).toBeNull();
  await expect(
    readProfileReservations(scope, person, { personId: id(8) }, "past", options, context),
  ).rejects.toThrow("PROFILE_RESERVATIONS_UNAVAILABLE");
});
it("only opts in to the native self projection when a caller requests it", async () => {
  await readMemberReservations(scope, personId, undefined, "past");
  expect(call.mock.calls[0]![1]).not.toHaveProperty("include_self_summary");
  call.mockClear();

  await readMemberReservations(scope, personId, "native-current", "past", {
    includeSelfSummary: true,
  });
  expect(call.mock.calls[0]).toEqual([
    "reservation_list_v1",
    expect.objectContaining({
      org_id: scope.orgId,
      center_id: scope.centerId,
      person_id: personId,
      time_filter: "past",
      include_self_summary: true,
      page: { limit: 20, sort: "created_at_desc", cursor: "native-current" },
    }),
  ]);
  expect(call.mock.calls.map(([operation]) => operation)).toEqual([
    "reservation_list_v1",
    "session_get_v1",
    "attendance_get_v1",
  ]);
});
it("uses the signed-in member's closed attendance and session snapshot in the same reservation row", async () => {
  rows[0]!.self_summary = {
    title: "Sentetik ders",
    starts_at: nativeSession.starts_at,
    ends_at: nativeSession.ends_at,
    session_version: nativeSession.version,
    session_state: nativeSession.state,
    discipline_id: nativeSession.discipline_id,
    format: nativeSession.format,
    attendance_state: "closed",
    attendance_result: "attended",
    cancellation: {
      status: "not_configured",
      source: "reservation_policy",
      policy_version_id: null,
      terms: null,
      cutoff_at: null,
    },
  };
  const result = await readMemberReservations(scope, personId, undefined, "past", {
    includeSelfSummary: true,
  });
  expect(result.items[0]).toMatchObject({
    session: { id: nativeSession.id, version: nativeSession.version, format: "group" },
    attendance: { result: "attended" },
    attendanceAvailable: true,
  });
  expect(call).toHaveBeenCalledExactlyOnceWith(
    "reservation_list_v1",
    expect.objectContaining({ person_id: personId, include_self_summary: true }),
  );
});
it.each(["all", "upcoming", "past"] as const)(
  "delegates %s to the native reader without filtering the returned cursor page",
  async (filter) => {
    // This lesson overlaps the server cutoff. The frontend must retain the
    // backend's partition decision instead of using its own clock or end time.
    nativeSession.starts_at = "2026-11-16T09:45:00Z";
    nativeSession.ends_at = "2026-11-16T11:00:00Z";
    const result = await readMemberReservations(scope, personId, "native-current", filter);
    expect(call.mock.calls[0]).toEqual([
      "reservation_list_v1",
      expect.objectContaining({
        time_filter: filter,
        person_id: personId,
        page: { limit: 20, sort: "created_at_desc", cursor: "native-current" },
      }),
    ]);
    expect(call.mock.calls[0]![1]).not.toHaveProperty("interval");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.reservation.id).toBe(id(20));
    expect(result.asOf).toBe("2026-11-16T13:00:00+03:00");
    expect(result.nextCursor).toBe("native-next");
  },
);
it("rejects a foreign person, repeated reservation identity, session identity or changed attendance snapshot", async () => {
  rows = [{ ...row(), person_id: id(90) }];
  await expect(readMemberReservations(scope, personId)).rejects.toThrow(
    "PROFILE_RESERVATIONS_UNAVAILABLE",
  );
  rows = [row(), row()];
  await expect(readMemberReservations(scope, personId)).rejects.toThrow(
    "PROFILE_RESERVATIONS_UNAVAILABLE",
  );
  rows = [row()];
  nativeSession.id = id(90);
  await expect(readMemberReservations(scope, personId)).rejects.toThrow(
    "PROFILE_SESSION_UNAVAILABLE",
  );
  nativeSession = session();
  nativeAttendance.closure_state = "open";
  await expect(readMemberReservations(scope, personId)).rejects.toThrow(
    "PROFILE_ATTENDANCE_CHANGED",
  );
  nativeAttendance = attendance();
  nativeAttendance.session_version = 5;
  await expect(readMemberReservations(scope, personId)).rejects.toThrow(
    "PROFILE_ATTENDANCE_CHANGED",
  );
});
it("keeps denied attendance unknown without turning the whole member page into empty success", async () => {
  const original = call.getMockImplementation()!;
  call.mockImplementation(async (op) => {
    if (op === "attendance_get_v1")
      throw new BackendError({ code: "FORBIDDEN", retryable: false, trace_id: id(80) });
    return original(op);
  });
  const result = await readMemberReservations(scope, personId);
  expect(result.partial).toBe(true);
  expect(result.items[0]!.session?.id).toBe(id(30));
  expect(result.items[0]!.attendanceAvailable).toBe(false);
  const view = memberReservationRows(
    result.items,
    "Europe/Istanbul",
    [{ id: id(9), name: "Tango" }],
    i18n.t,
  );
  expect(view[0]!.attendance).toBe("—");
  expect(view[0]!.lesson).toBe("Tango · Grup dersi");
  expect(view[0]!.date).toContain("13:00");
  expect(view[0]!.credit).toBe("—");
});
it("propagates session revocation instead of treating it as a missing attendance row", async () => {
  call.mockImplementation(async (op) => {
    if (op === "reservation_list_v1")
      return { items: rows, next_cursor: null, as_of: "2026-11-16T10:00:00Z" };
    throw new BackendError({ code: "SESSION_REVOKED", retryable: false, trace_id: id(80) });
  });
  await expect(readMemberReservations(scope, personId)).rejects.toMatchObject({
    code: "SESSION_REVOKED",
  });
});
it("rejects a repeated native cursor and does not read or filter all history", async () => {
  call.mockResolvedValueOnce({
    items: [row()],
    next_cursor: "repeat",
    as_of: "2026-11-16T10:00:00Z",
  });
  await expect(readMemberReservations(scope, personId, "repeat")).rejects.toThrow(
    "PROFILE_RESERVATIONS_UNAVAILABLE",
  );
  expect(call).toHaveBeenCalledTimes(1);
});
it("labels an open attendance result as draft and distinguishes actual empty attendance", async () => {
  nativeSession.attendance_state = "open";
  nativeAttendance.closure_state = "open";
  let result = await readMemberReservations(scope, personId);
  expect(memberReservationRows(result.items, "Europe/Istanbul", [], i18n.t)[0]!.attendance).toBe(
    "Taslak · Geldi",
  );
  nativeAttendance.entries = [];
  result = await readMemberReservations(scope, personId);
  expect(memberReservationRows(result.items, "Europe/Istanbul", [], i18n.t)[0]).toMatchObject({
    attendance: "-",
    attendanceExplanation: "Yoklama kaydı yok",
  });
});
it("uses server lesson order and the same opted-in source summary on continuation pages", async () => {
  const result = await readMemberReservations(scope, personId, "own-second", "upcoming", {
    sort: "starts_at_asc",
    includeSourceSummary: true,
  });
  expect(call.mock.calls[0]).toEqual([
    "reservation_list_v1",
    expect.objectContaining({
      person_id: personId,
      center_id: scope.centerId,
      time_filter: "upcoming",
      include_source_summary: true,
      page: { limit: 20, sort: "starts_at_asc", cursor: "own-second" },
    }),
  ]);
  expect(result.nextCursor).toBe("native-next");
  expect(JSON.stringify(result)).not.toContain("other@example.invalid");
});

it("omits attendance when upcoming reservations have no attendance consumer", async () => {
  const result = await readMemberReservations(scope, personId, undefined, "upcoming", {
    includeAttendance: false,
  });
  expect(call.mock.calls.map(([operation]) => operation)).toEqual([
    "reservation_list_v1",
    "session_get_v1",
  ]);
  expect(result.items[0]!.session?.id).toBe(nativeSession.id);
  expect(result.partial).toBe(false);
});
