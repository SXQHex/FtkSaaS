import { v7 as uuidv7 } from "uuid";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import { queryBackendRead } from "../../lib/backend";
import { getTemporal } from "../../lib/temporal";
import type { Operations } from "@ftksaas/api-contracts";
import type {
  ChangeScope,
  Interval,
  DutyInput,
  Preview,
  SessionPatch,
  SessionView,
  SessionCapacity,
  Mutation,
} from "@ftksaas/api-contracts";
import type { ScheduleCreateDraft } from "./schedule-create-sheet";
import type { readScheduleSources } from "./schedule-read";
import { readScheduleSession, readScheduleReplacements } from "./schedule-read";
import { readOffers } from "../earnings/instructor-offers";
import { programOffsetChoices, scheduleInterval } from "./schedule-time";
import { partnerCapacity } from "./schedule-capacity";

type Sources = Awaited<ReturnType<typeof readScheduleSources>>;
type PartnerLimits = { total: number; categories: { leader: number; follower: number } };
function partnerLimits(capacity?: SessionCapacity): PartnerLimits | undefined {
  const categories = capacity?.categories;
  if (capacity && categories && "leader" in categories)
    return { total: capacity.total, categories };
}

const common = (scope: ClientScope) => ({
  client_api_version: 1 as const,
  request_id: uuidv7(),
  org_id: scope.orgId,
  center_id: scope.centerId,
});
const integer = (value: string, positive = false) => {
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    (positive && Number(value) < 1)
  )
    throw new Error("SCHEDULE_INVALID");
  return Number(value);
};
export type ScheduleWriteOperation =
  | "session_create_v1"
  | "program_apply_v1"
  | "session_change_apply_v1"
  | "session_cancel_apply_v1"
  | "replacement_session_create_v1";
export type ScheduleIntent = {
  scope: ClientScope;
  expectedPrimaryId?: string;
  expectedSessions: {
    id: string;
    version?: number;
    interval?: Interval;
    assignments?: DutyInput[];
    partnerCapacity?: PartnerLimits;
    state?: "planned" | "cancelled";
  }[];
} & {
  [K in ScheduleWriteOperation]: { operation: K; request: Operations[K]["request"] };
}[ScheduleWriteOperation];
export interface ScheduleReview {
  scope: ClientScope;
  operation: "program_apply_v1" | "session_change_apply_v1" | "session_cancel_apply_v1";
  preview: Preview;
  sessionId?: string;
  sourceVersion?: number;
  notifyMembers?: boolean;
  partnerCapacity?: PartnerLimits;
}
function createValues(sources: Sources, draft: ScheduleCreateDraft) {
  const lesson = sources.resources.classes.find((item) => item.id === draft.classId && item.active);
  const room = sources.resources.rooms.find((item) => item.id === draft.roomId && item.active);
  const instructor = sources.instructors.find(
    (item) => item.person.id === draft.instructorId && item.assignable,
  );
  if (!lesson || !room || !instructor) throw new Error("SCHEDULE_INVALID");
  const categories = draft.capacityCategories;
  const paired =
    (draft.mode === "weekly" || draft.format !== "private") &&
    sources.resources.disciplines.find((item) => item.id === lesson.disciplineId)?.studio?.paired;
  const capacity: SessionCapacity = paired
    ? partnerCapacity(categories)
    : { total: integer(draft.capacity) };
  if (!paired && draft.mode === "weekly" && categories && "male" in categories)
    capacity.categories = { male: integer(categories.male), female: integer(categories.female) };
  return {
    lesson,
    room,
    assignments: [{ person_id: instructor.person.id, duty: "instructor" as const }],
    capacity,
  };
}
export async function singleSessionIntent(
  sources: Sources,
  draft: ScheduleCreateDraft,
  timezone = sources.center.timezone,
): Promise<ScheduleIntent> {
  const value = createValues(sources, draft);
  if (draft.format !== "group" && draft.format !== "private") throw new Error("SCHEDULE_INVALID");
  const interval = await scheduleInterval(
    timezone,
    draft.date,
    draft.time,
    integer(draft.duration, true),
    draft.offset,
  );
  return {
    scope: { ...sources.scope },
    operation: "session_create_v1",
    expectedSessions: [],
    request: {
      ...common(sources.scope),
      operation_key: uuidv7(),
      class_id: value.lesson.id,
      discipline_id: value.lesson.disciplineId,
      format: draft.format,
      interval,
      resources: [{ kind: "room", id: value.room.id }],
      assignments: value.assignments,
      inherit_class_assignments: false,
      capacity: value.capacity,
    },
  };
}
export async function previewScheduleProgram(
  sources: Sources,
  draft: ScheduleCreateDraft,
  timezone = sources.center.timezone,
): Promise<ScheduleReview> {
  const value = createValues(sources, draft),
    temporal = await getTemporal();
  const from = temporal.PlainDate.from(draft.date),
    until = from.add({ weeks: integer(draft.weeks, true) });
  const weekdays = [...new Set(draft.weekdays.map(Number))].sort((a, b) => a - b);
  if (!weekdays.length || weekdays.some((day) => !Number.isSafeInteger(day) || day < 1 || day > 7))
    throw new Error("SCHEDULE_INVALID");
  const offsets = await programOffsetChoices({
    timezone,
    startsOn: from.toString(),
    endsOn: until.toString(),
    time: draft.time,
    weekdays,
    selected: draft.offsets ?? {},
  });
  const backend = await scopedBackend(sources.scope);
  const preview = await backend.call("program_preview_v1", {
    ...common(sources.scope),
    class_id: value.lesson.id,
    schedule: {
      timezone,
      weekdays: weekdays as [number, ...number[]],
      local_start: temporal.PlainTime.from(draft.time).toString({ smallestUnit: "second" }),
      starts_on: from.toString(),
      ends_on: until.toString(),
      ...(draft.duration !== "" ? { duration_minutes: integer(draft.duration, true) } : {}),
      room_id: value.room.id,
      assignments: value.assignments,
      inherit_class_assignments: false,
      capacity: value.capacity,
      ...(offsets.length ? { offset_choices: offsets } : {}),
    },
  });
  if (
    !preview.sessions?.length ||
    preview.sessions.some((item) => !item.session_id) ||
    new Set(preview.sessions.map((item) => item.session_id)).size !== preview.sessions.length
  )
    throw new Error("SCHEDULE_PREVIEW_UNAVAILABLE");
  return {
    scope: { ...sources.scope },
    operation: "program_apply_v1",
    preview,
    partnerCapacity: partnerLimits(value.capacity),
  };
}
export async function previewScheduleChange(
  scope: ClientScope,
  session: SessionView,
  patch: SessionPatch,
  change: { scope: "single" | "this_and_future"; reason: string; notifyMembers: boolean },
  readContext?: AccountReadContext,
): Promise<ScheduleReview> {
  const reason = change.reason.trim();
  if (!reason || !Object.keys(patch).length) throw new Error("SCHEDULE_INVALID");
  const backend = await scopedBackend(scope, undefined, readContext);
  const preview = await queryBackendRead(
    backend,
    "session_change_preview_v1",
    {
      ...common(scope),
      session_id: session.id,
      patch: structuredClone(patch),
      scope: change.scope,
      reason,
      notify_members: change.notifyMembers,
    },
    readContext?.signal,
  );
  if (!preview.sessions?.some((item) => item.session_id === session.id))
    throw new Error("SCHEDULE_PREVIEW_UNAVAILABLE");
  validateSessionDependency(preview, session);
  return {
    scope: { ...scope },
    operation: "session_change_apply_v1",
    preview,
    sessionId: session.id,
    sourceVersion: session.version,
    notifyMembers: change.notifyMembers,
    partnerCapacity: partnerLimits(patch.capacity),
  };
}
export async function previewScheduleCancel(
  scope: ClientScope,
  session: SessionView,
  reason: string,
  notifyMembers: boolean,
  changeScope: ChangeScope = "single",
): Promise<ScheduleReview> {
  if (!reason.trim()) throw new Error("SCHEDULE_INVALID");
  const backend = await scopedBackend(scope);
  const preview = await backend.call("session_cancel_preview_v1", {
    ...common(scope),
    session_id: session.id,
    reason: reason.trim(),
    notify_members: notifyMembers,
    ...(changeScope === "this_and_future" ? { scope: changeScope } : {}),
  });
  validateSessionDependency(preview, session);
  if (
    (changeScope === "this_and_future" &&
      (preview.session_cancellation?.scope !== changeScope ||
        !preview.session_cancellation.sessions.some((row) => row.session_id === session.id))) ||
    !preview.effects.some(
      (effect) =>
        effect.entity.type === "sessions" &&
        effect.entity.id === session.id &&
        effect.action === "cancel",
    )
  )
    throw new Error("SCHEDULE_PREVIEW_UNAVAILABLE");
  return {
    scope: { ...scope },
    operation: "session_cancel_apply_v1",
    preview,
    sessionId: session.id,
    sourceVersion: session.version,
  };
}
function validateSessionDependency(preview: Preview, session: SessionView) {
  const versions = preview.dependencies.versions.filter(
    (value) => value.entity.type === "sessions" && value.entity.id === session.id,
  );
  if (versions.length !== 1 || versions[0]?.version !== session.version)
    throw new Error("SCHEDULE_PREVIEW_STALE");
}
export function scheduleApplyIntent(review: ScheduleReview): ScheduleIntent {
  const preview = review.preview;
  if (
    !preview.id ||
    !preview.token ||
    preview.blockers.length ||
    !Number.isFinite(Date.parse(preview.expires_at)) ||
    Date.parse(preview.expires_at) <= Date.now()
  )
    throw new Error("SCHEDULE_PREVIEW_UNAVAILABLE");
  const expectedSessions =
    review.operation === "session_cancel_apply_v1"
      ? (preview.session_cancellation?.sessions ?? [{ session_id: review.sessionId! }]).map(
          ({ session_id: id }) => ({
            id,
            version: preview.dependencies.versions.find(
              ({ entity }) => entity.type === "sessions" && entity.id === id,
            )?.version,
            state: "cancelled" as const,
          }),
        )
      : preview.sessions!.map((item) => ({
          id: item.session_id,
          version:
            review.operation === "program_apply_v1"
              ? undefined
              : (item.expected_version ??
                preview.dependencies.versions.find(
                  (entry) =>
                    entry.entity.type === "sessions" && entry.entity.id === item.session_id,
                )?.version),
          interval: structuredClone(item.interval),
          ...(review.partnerCapacity
            ? { partnerCapacity: structuredClone(review.partnerCapacity) }
            : {}),
          ...(review.operation === "session_change_apply_v1"
            ? { assignments: structuredClone(item.assignments) }
            : {}),
          state: "planned" as const,
        }));
  if (
    !expectedSessions.length ||
    new Set(expectedSessions.map((item) => item.id)).size !== expectedSessions.length ||
    (review.operation !== "program_apply_v1" &&
      expectedSessions.some(
        (item) => !item.id || !Number.isSafeInteger(item.version) || (item.version ?? 0) < 1,
      ))
  )
    throw new Error("SCHEDULE_PREVIEW_UNAVAILABLE");
  return {
    scope: { ...review.scope },
    operation: review.operation,
    expectedPrimaryId: review.sessionId,
    request: {
      ...common(review.scope),
      operation_key: uuidv7(),
      preview: { id: preview.id, token: preview.token },
    },
    expectedSessions,
  };
}
export async function replacementSessionIntent(
  scope: ClientScope,
  source: SessionView,
  interval: Interval,
  roomId: string,
): Promise<ScheduleIntent> {
  if (source.state !== "cancelled" || !roomId) throw new Error("SCHEDULE_INVALID");
  const backend = await scopedBackend(scope),
    latest = await backend.call("session_get_v1", { ...common(scope), session_id: source.id });
  if (latest.id !== source.id || latest.state !== "cancelled" || latest.version !== source.version)
    throw new Error("SCHEDULE_PREVIEW_STALE");
  return {
    scope: { ...scope },
    operation: "replacement_session_create_v1",
    expectedSessions: [],
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      replaces_id: source.id,
      interval: { ...interval },
      resources: [{ kind: "room", id: roomId }],
      capacity: { total: source.capacity.total, categories: source.capacity.categories ?? null },
    },
  };
}
export async function writeSchedule(intent: ScheduleIntent): Promise<Mutation> {
  const backend = await scopedBackend(intent.scope);
  const requestId = uuidv7();
  const result = await (async () => {
    switch (intent.operation) {
      case "session_create_v1":
        return backend.call(intent.operation, { ...intent.request, request_id: requestId });
      case "program_apply_v1":
        return backend.call(intent.operation, { ...intent.request, request_id: requestId });
      case "session_change_apply_v1":
        return backend.call(intent.operation, { ...intent.request, request_id: requestId });
      case "session_cancel_apply_v1":
        return backend.call(intent.operation, { ...intent.request, request_id: requestId });
      case "replacement_session_create_v1":
        return backend.call(intent.operation, { ...intent.request, request_id: requestId });
    }
  })();
  if (
    !result.primary_id ||
    (intent.expectedPrimaryId && result.primary_id !== intent.expectedPrimaryId)
  )
    throw new Error("SCHEDULE_ACK_UNAVAILABLE");
  return result;
}
export async function readScheduleReceipt(intent: ScheduleIntent) {
  const backend = await scopedBackend(intent.scope);
  const result = await backend.call("operation_status_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: intent.scope.orgId,
    operation: intent.operation,
    key: intent.request.operation_key,
  });
  const type = intent.operation === "program_apply_v1" ? "program_versions" : "sessions";
  if (
    result.operation !== intent.operation ||
    result.key !== intent.request.operation_key ||
    (result.result_reference &&
      (result.result_reference.type !== type ||
        (intent.expectedPrimaryId && result.result_reference.id !== intent.expectedPrimaryId)))
  )
    throw new Error("SCHEDULE_RECEIPT_UNAVAILABLE");
  return result;
}
export async function readScheduleResult(intent: ScheduleIntent, primaryId?: string) {
  const duties = (values: DutyInput[]) =>
    values
      .map((row) => `${row.person_id}:${row.duty}`)
      .sort()
      .join(",");
  async function matchesDuties(session: SessionView, requested: DutyInput[]) {
    const actual = [...session.assignments];
    if (duties(actual) === duties(requested)) return true;
    if (
      session.state !== "planned" ||
      session.instructor_required === undefined ||
      !requested.some((d) => d.duty === "instructor")
    )
      return false;
    // Paid sessions keep the previous instructor until the proposed replacement accepts.
    const offers = await readOffers(intent.scope, { session_id: session.id });
    const hasInstructor = (rows: DutyInput[], person: string) =>
      rows.some((d) => d.duty === "instructor" && d.person_id === person);
    for (const offer of offers) {
      if (
        offer.state !== "pending" ||
        !hasInstructor(requested, offer.person_id) ||
        hasInstructor(actual, offer.person_id)
      )
        continue;
      const occurrence = offer.sessions.find((s) => s.session_id === session.id);
      if (
        !occurrence ||
        offer.format !== session.format ||
        offer.discipline_id !== session.discipline_id ||
        !temporal.Instant.from(occurrence.starts_at).equals(
          temporal.Instant.from(session.starts_at),
        ) ||
        !temporal.Instant.from(occurrence.ends_at).equals(temporal.Instant.from(session.ends_at))
      )
        return false;
      if (offer.replaces_person_id) {
        const previous = actual.findIndex(
          (d) => d.duty === "instructor" && d.person_id === offer.replaces_person_id,
        );
        if (previous < 0 || hasInstructor(requested, offer.replaces_person_id)) return false;
        actual.splice(previous, 1);
      }
      actual.push({ person_id: offer.person_id, duty: "instructor" });
    }
    return duties(actual) === duties(requested);
  }
  const temporal = await getTemporal();
  const expected = [...intent.expectedSessions];
  if (
    intent.operation === "session_create_v1" ||
    intent.operation === "replacement_session_create_v1"
  ) {
    if (!primaryId) throw new Error("SCHEDULE_REREAD_UNAVAILABLE");
    expected.push({
      id: primaryId,
      interval: intent.request.interval,
      state: "planned",
      partnerCapacity:
        intent.operation === "session_create_v1"
          ? partnerLimits(intent.request.capacity)
          : undefined,
    });
  }
  if (intent.operation === "replacement_session_create_v1") {
    const replacements = await readScheduleReplacements(intent.scope, intent.request.replaces_id);
    if (!replacements.some((row) => row.id === primaryId))
      throw new Error("SCHEDULE_REREAD_UNAVAILABLE");
  }
  for (let index = 0; index < expected.length; index += 4)
    await Promise.all(
      expected.slice(index, index + 4).map(async (item) => {
        const session = await readScheduleSession(intent.scope, item.id);
        const assignments =
          item.assignments ??
          (intent.operation === "session_create_v1" && session.instructor_required !== undefined
            ? intent.request.assignments
            : undefined);
        const paired = item.partnerCapacity;
        const current = paired ? partnerLimits(session.capacity) : undefined;
        if (
          session.state !== item.state ||
          (item.version !== undefined && session.version <= item.version) ||
          (paired &&
            (!current ||
              current.total !== paired.total ||
              current.categories.leader !== paired.categories.leader ||
              current.categories.follower !== paired.categories.follower)) ||
          (assignments && !(await matchesDuties(session, assignments))) ||
          (item.interval &&
            (!temporal.Instant.from(session.starts_at).equals(
              temporal.Instant.from(item.interval.starts_at),
            ) ||
              !temporal.Instant.from(session.ends_at).equals(
                temporal.Instant.from(item.interval.ends_at),
              )))
        )
          throw new Error("SCHEDULE_REREAD_UNAVAILABLE");
      }),
    );
}
