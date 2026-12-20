import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Preview, SessionView } from "@ftksaas/api-contracts";
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: vi.fn(async () => ({ call })) }));
import {
  scheduleApplyIntent,
  readScheduleReceipt,
  readScheduleResult,
  writeSchedule,
  replacementSessionIntent,
  previewScheduleChange,
  type ScheduleIntent,
} from "./schedule-command";
const scope = { accountId: "fixture-account", orgId: "fixture-org", centerId: "fixture-center" };
const interval = { starts_at: "2026-11-15T09:00:00Z", ends_at: "2026-11-15T10:00:00Z" };
const preview = (): Preview => ({
  id: "fixture-preview",
  token: "synthetic-capability",
  scope_hash: "synthetic-scope",
  expires_at: "2099-01-01T00:00:00Z",
  blockers: [],
  effects: [],
  dependencies: {
    policy_hashes: [],
    permission_hash: "synthetic-permission",
    versions: [{ entity: { type: "sessions", id: "fixture-session" }, version: 3 }],
  },
  sessions: [
    {
      session_id: "fixture-session",
      interval,
      resources: [],
      assignments: [],
      capacity: { total: 12 },
    },
  ],
});
const intent = () =>
  scheduleApplyIntent({
    scope,
    operation: "session_change_apply_v1",
    preview: preview(),
    sessionId: "fixture-session",
    sourceVersion: 3,
  });
beforeEach(() => {
  call.mockReset();
});
describe("reviewed native schedule writes and rereads", () => {
  it("reads a replacement receipt through only public operation/key fields and checks its durable source link", async () => {
    const source: SessionView = {
      id: "source",
      class_id: null,
      discipline_id: "discipline",
      format: "group",
      attendance_state: "open",
      assignments: [],
      ...interval,
      state: "cancelled",
      version: 3,
      capacity: {
        total: 12,
        held: 0,
        remaining: 12,
        category_held: null,
        category_remaining: null,
        room_capacity: null,
      },
    };
    call.mockResolvedValueOnce(source);
    const value = await replacementSessionIntent(scope, source, interval, "room");
    call.mockResolvedValueOnce({
      operation: "replacement_session_create_v1",
      key: value.request.operation_key,
      status: "succeeded",
      result_reference: { type: "sessions", id: "replacement" },
    });
    await readScheduleReceipt(value);
    expect(call).toHaveBeenLastCalledWith("operation_status_get_v1", {
      client_api_version: 1,
      request_id: expect.any(String),
      org_id: scope.orgId,
      operation: "replacement_session_create_v1",
      key: value.request.operation_key,
    });
    call.mockImplementation(async (operation) =>
      operation === "management_state_get_v1"
        ? {
            items: [
              {
                exists: true,
                entity: { type: "sessions", id: "replacement" },
                state: "planned",
                versions: [{ entity: { type: "sessions", id: "replacement" }, version: 1 }],
                current: {
                  operation: "replacement_session_create_v1",
                  values: { replaces_id: source.id, interval },
                },
              },
            ],
            next_cursor: null,
          }
        : {
            ...source,
            id: "replacement",
            state: "planned",
            ...interval,
            version: 1,
            capacity: { total: 12, held: 0, remaining: 12 },
          },
    );
    await readScheduleResult(value, "replacement");
    expect(
      call.mock.calls.filter(([operation]) => operation === "replacement_session_create_v1"),
    ).toHaveLength(0);
  });
  it.each(["expired", "blocked"])(
    "rejects an %s preview before creating a write intent",
    (condition) => {
      const value = preview();
      if (condition === "expired") value.expires_at = "2000-01-01T00:00:00Z";
      else
        value.blockers.push({
          code: "RESOURCE_CONFLICT",
          retryable: false,
          trace_id: "synthetic-trace",
        });
      expect(() =>
        scheduleApplyIntent({ scope, operation: "program_apply_v1", preview: value }),
      ).toThrow("SCHEDULE_PREVIEW_UNAVAILABLE");
      expect(call).not.toHaveBeenCalled();
    },
  );
  it("pins every changed session to a known source version", () => {
    const value = preview();
    value.dependencies.versions = [];
    expect(() =>
      scheduleApplyIntent({
        scope,
        operation: "session_change_apply_v1",
        preview: value,
        sessionId: "fixture-session",
        sourceVersion: 3,
      }),
    ).toThrow("SCHEDULE_PREVIEW_UNAVAILABLE");
  });
  it("freezes a reviewed future-scope change and requires a current readback of every affected occurrence", async () => {
    const p = preview();
    const futureId = "fixture-future-session";
    const futureInterval = {
      starts_at: "2026-11-22T09:00:00Z",
      ends_at: "2026-11-22T10:00:00Z",
    };
    p.sessions!.push({
      ...structuredClone(p.sessions![0]!),
      session_id: futureId,
      interval: { ...futureInterval },
    });
    p.dependencies.versions.push({ entity: { type: "sessions", id: futureId }, version: 2 });
    const occurrence = (id: string, version: number, time: typeof interval): SessionView => ({
      id,
      class_id: null,
      discipline_id: "fixture-discipline",
      format: "group",
      state: "planned",
      attendance_state: "open",
      ...time,
      assignments: [],
      version,
      capacity: {
        total: 12,
        held: 0,
        remaining: 12,
        category_held: null,
        category_remaining: null,
        room_capacity: null,
      },
    });
    const source = occurrence("fixture-session", 3, interval);
    call.mockResolvedValueOnce(p);
    const review = await previewScheduleChange(
      scope,
      source,
      { interval },
      { scope: "this_and_future", reason: "  Program değişikliği  ", notifyMembers: true },
    );
    expect(call).toHaveBeenCalledExactlyOnceWith(
      "session_change_preview_v1",
      expect.objectContaining({
        org_id: scope.orgId,
        center_id: scope.centerId,
        session_id: source.id,
        patch: { interval },
        scope: "this_and_future",
        reason: "Program değişikliği",
        notify_members: true,
      }),
    );
    const value = scheduleApplyIntent(review);
    expect(value.expectedSessions).toEqual([
      { id: source.id, version: 3, interval, assignments: [], state: "planned" },
      { id: futureId, version: 2, interval: futureInterval, assignments: [], state: "planned" },
    ]);
    expect(value.request).toMatchObject({
      preview: { id: p.id, token: p.token },
      operation_key: expect.any(String),
    });
    p.sessions![1]!.interval.starts_at = "2026-11-22T10:00:00Z";
    expect(value.expectedSessions[1]!.interval).toEqual(futureInterval);

    let futureVersion = 2;
    call.mockClear();
    call.mockImplementation(async (operation: string, request: { session_id: string }) => {
      expect(operation).toBe("session_get_v1");
      return request.session_id === futureId
        ? occurrence(futureId, futureVersion, futureInterval)
        : occurrence(source.id, 4, interval);
    });
    const expectBothReads = () => {
      expect(call).toHaveBeenCalledTimes(2);
      expect(new Set(call.mock.calls.map(([, request]) => request.session_id))).toEqual(
        new Set([source.id, futureId]),
      );
    };
    await expect(readScheduleResult(value)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
    expectBothReads();
    futureVersion = 3;
    call.mockClear();
    await expect(readScheduleResult(value)).resolves.toBeUndefined();
    expectBothReads();
  });
  it("retries an unknown writer with exactly the same key and payload, using a new request id", async () => {
    const value = intent();
    call.mockResolvedValue({ primary_id: "fixture-session" });
    await writeSchedule(value);
    await writeSchedule(value);
    const first = call.mock.calls[0]![1],
      second = call.mock.calls[1]![1];
    expect(first.operation_key).toBe(second.operation_key);
    expect(first.request_id).not.toBe(second.request_id);
    expect({ ...first, request_id: "ignored" }).toEqual({ ...second, request_id: "ignored" });
  });
  it("rejects a receipt for a different operation or primary object", async () => {
    const value = intent();
    call.mockResolvedValue({
      operation: value.operation,
      key: value.request.operation_key,
      result_reference: { type: "sessions", id: "different-session" },
    });
    await expect(readScheduleReceipt(value)).rejects.toThrow("SCHEDULE_RECEIPT_UNAVAILABLE");
    expect(call.mock.calls.every(([operation]) => operation === "operation_status_get_v1")).toBe(
      true,
    );
  });
  it("does not report an unchanged version as successful read-after-write", async () => {
    const value = intent();
    const session: SessionView = {
      id: "fixture-session",
      class_id: null,
      discipline_id: "fixture-discipline",
      format: "group",
      state: "planned",
      attendance_state: "open",
      ...interval,
      assignments: [],
      version: 3,
      capacity: {
        total: 12,
        held: 0,
        remaining: 12,
        category_held: null,
        category_remaining: null,
        room_capacity: null,
      },
    };
    call.mockResolvedValue(session);
    await expect(readScheduleResult(value)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
    call.mockResolvedValue({ ...session, version: 4 });
    await expect(readScheduleResult(value)).resolves.toBeUndefined();
  });
  it("keeps an expired new-session receipt without a result id unread instead of sending a new writer", async () => {
    const value: ScheduleIntent = {
      scope,
      operation: "session_create_v1",
      expectedSessions: [],
      request: {
        client_api_version: 1,
        request_id: "synthetic-request",
        operation_key: "synthetic-key",
        org_id: scope.orgId,
        center_id: scope.centerId,
        discipline_id: "fixture-discipline",
        format: "group",
        interval,
        resources: [],
        assignments: [],
        inherit_class_assignments: false,
        capacity: { total: 12 },
      },
    };
    await expect(readScheduleResult(value)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
    expect(call).not.toHaveBeenCalled();
  });
});

it("rejects a newer matching-time session with stale duties, but accepts reordered native duties without demanding optional agreement metadata", async () => {
  const p = preview();
  p.sessions![0]!.assignments = [
    { person_id: "new-instructor", duty: "instructor", agreement_id: "native-agreement" },
    { person_id: "assistant", duty: "assistant" },
  ];
  const value = scheduleApplyIntent({
    scope,
    operation: "session_change_apply_v1",
    preview: p,
    sessionId: "fixture-session",
    sourceVersion: 3,
  });
  const source: SessionView = {
    id: "fixture-session",
    class_id: null,
    discipline_id: "fixture-discipline",
    format: "group",
    attendance_state: "open",
    state: "planned",
    version: 4,
    ...interval,
    assignments: [
      { person_id: "old-instructor", duty: "instructor" },
      { person_id: "assistant", duty: "assistant" },
    ],
    capacity: {
      total: 12,
      held: 0,
      remaining: 12,
      category_held: null,
      category_remaining: null,
      room_capacity: null,
    },
  };
  call.mockResolvedValue(source);
  await expect(readScheduleResult(value)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
  source.assignments = [
    { person_id: "assistant", duty: "assistant" },
    { person_id: "new-instructor", duty: "instructor" },
  ];
  await expect(readScheduleResult(value)).resolves.toBeUndefined();
  source.assignments = [{ person_id: "new-instructor", duty: "instructor" }];
  await expect(readScheduleResult(value)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
  expect(call.mock.calls.every(([operation]) => operation === "session_get_v1")).toBe(true);
});

it("requires an exact pending proposal for paid replacements and preserves assistant checks", async () => {
  const review = preview();
  review.sessions![0]!.assignments = [
    { person_id: "new", duty: "instructor" },
    { person_id: "helper", duty: "assistant" },
  ];
  const intent = scheduleApplyIntent({
    scope,
    operation: "session_change_apply_v1",
    preview: review,
    sessionId: "fixture-session",
    sourceVersion: 3,
  });
  const session = {
    id: "fixture-session",
    version: 4,
    state: "planned",
    format: "group",
    discipline_id: "dance",
    instructor_required: false,
    ...interval,
    capacity: { total: 10, held: 0, remaining: 10 },
    assignments: [
      { person_id: "old", duty: "instructor" },
      { person_id: "helper", duty: "assistant" },
    ],
  };
  const offer = {
    id: "019a7b00-0000-7000-8000-000000000970",
    version: 1,
    format: "group",
    discipline_id: "dance",
    state: "pending",
    person_id: "new",
    replaces_person_id: "old",
    sessions: [{ session_id: session.id, ...interval }],
  };
  call.mockImplementation(async (op) =>
    op === "session_get_v1" ? session : { items: [offer], total_count: 1, next_cursor: null },
  );
  await expect(readScheduleResult(intent)).resolves.toBeUndefined();
  expect(call).toHaveBeenCalledWith(
    "instructor_offers_list_v1",
    expect.objectContaining({ session_id: session.id }),
  );
  offer.state = "declined";
  await expect(readScheduleResult(intent)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
  offer.state = "pending";
  offer.sessions[0]!.starts_at = "2026-11-15T09:30:00Z";
  await expect(readScheduleResult(intent)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
  offer.sessions[0]!.starts_at = interval.starts_at;
  session.assignments.pop();
  await expect(readScheduleResult(intent)).rejects.toThrow("SCHEDULE_REREAD_UNAVAILABLE");
});
