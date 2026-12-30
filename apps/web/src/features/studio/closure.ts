import type { AccountReadContext } from "../../lib/scoped-backend";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { getTemporal } from "../../lib/temporal";
import { managementStateRequest } from "../../lib/management-state-request";
import { studioBackend, type StudioScope } from "./studio";
import type { CenterView, Interval, StudioImpact, StudioResource } from "@ftksaas/api-contracts";

/** Rows shown for each kind of affected item; totals cover the rest. */
export const closureImpactRows = 5;

export interface ClosureDraft {
  kind: "center" | "room" | "person";
  target: string;
  from: string;
  to: string;
  reason: string;
  startOffset: string;
  endOffset: string;
  sessionAction?: "keep" | "cancel";
  notifyMembers?: boolean;
}
export interface ClosureContext {
  scope: StudioScope;
  center: CenterView;
}
export interface ClosureIntent {
  scope: StudioScope;
  key: string;
  version: number;
  resource: StudioResource;
  interval: Interval;
  reason: string;
  sessionAction: "keep" | "cancel";
  notifyMembers?: boolean;
  impactProof?: string;
}
export class ClosureTimeError extends Error {
  startOffsets: string[];
  endOffsets: string[];
  constructor(startOffsets: string[], endOffsets: string[]) {
    super("CLOSURE_AMBIGUOUS");
    this.startOffsets = startOffsets;
    this.endOffsets = endOffsets;
  }
}
export async function readClosureContext(
  scope: StudioScope,
  readContext?: AccountReadContext,
  signal = readContext?.signal,
): Promise<ClosureContext> {
  const backend = await studioBackend(scope, signal, readContext);
  const page = await backend.call("centers_list_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    page: { limit: 1 },
  });
  const [center] = page.items;
  if (
    page.items.length !== 1 ||
    page.next_cursor ||
    center?.id !== scope.centerId ||
    !center.accessible ||
    !Number.isSafeInteger(center.version) ||
    center.version < 1 ||
    !center.timezone
  )
    throw new Error("STUDIO_UNAVAILABLE");
  return { scope: { ...scope }, center };
}
const periodSchema = z.object({
  kind: z.enum(["center", "room", "person"]),
  target: z.string(),
  from: z.iso.date(),
  to: z.iso.date(),
  startOffset: z.string(),
  endOffset: z.string(),
});
export async function closurePeriod(
  context: ClosureContext,
  draft: Pick<ClosureDraft, "kind" | "target" | "from" | "to" | "startOffset" | "endOffset">,
): Promise<{ resource: StudioResource; interval: Interval }> {
  const value = periodSchema.parse(draft);
  const temporal = await getTemporal();
  const from = temporal.PlainDate.from(value.from);
  const inclusiveEnd = temporal.PlainDate.from(value.to);
  if (temporal.PlainDate.compare(from, inclusiveEnd) > 0) throw new Error("CLOSURE_INVALID");
  const until = inclusiveEnd.add({ days: 1 });
  const boundary = (date: typeof from, offset: string) => {
    const fields = {
      year: date.year,
      month: date.month,
      day: date.day,
      hour: 0,
      timeZone: context.center.timezone,
    };
    const earlier = temporal.ZonedDateTime.from(fields, { disambiguation: "earlier" });
    const later = temporal.ZonedDateTime.from(fields, { disambiguation: "later" });
    const expected = date.toPlainDateTime("00:00");
    // Never shift a nonexistent midnight/date; explicit offsets cannot bypass it.
    if (!earlier.toPlainDateTime().equals(expected) || !later.toPlainDateTime().equals(expected))
      throw new Error("CLOSURE_DATE_UNAVAILABLE");
    const offsets =
      earlier.epochNanoseconds === later.epochNanoseconds ? [] : [earlier.offset, later.offset];
    try {
      const instant = temporal.ZonedDateTime.from(
        { ...fields, ...(offset ? { offset } : {}) },
        { disambiguation: "reject", offset: "reject", overflow: "reject" },
      );
      return { instant, offsets };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      if (!offsets.length) throw new Error("CLOSURE_INVALID_OFFSET");
      return { instant: undefined, offsets };
    }
  };
  const start = boundary(from, value.startOffset),
    end = boundary(until, value.endOffset);
  if (!start.instant || !end.instant) throw new ClosureTimeError(start.offsets, end.offsets);
  if (start.instant.epochNanoseconds >= end.instant.epochNanoseconds)
    throw new Error("CLOSURE_INVALID");
  return {
    resource: {
      kind: value.kind,
      id: value.kind === "center" ? context.center.id : z.uuid().parse(value.target),
    },
    interval: {
      starts_at: start.instant.toInstant().toString(),
      ends_at: end.instant.toInstant().toString(),
    },
  };
}

export async function closureIntent(
  context: ClosureContext,
  draft: ClosureDraft,
  impact?: StudioImpact,
): Promise<ClosureIntent> {
  const period = await closurePeriod(context, draft);
  const reason = z.string().trim().min(1).parse(draft.reason);
  const sessionAction = draft.sessionAction ?? "keep";
  if (sessionAction === "cancel" && !impact?.proof) throw new Error("CLOSURE_IMPACT_UNAVAILABLE");
  return {
    ...period,
    scope: { ...context.scope },
    key: uuidv7(),
    version: impact?.center_version ?? context.center.version,
    reason,
    sessionAction,
    ...(sessionAction === "cancel" &&
      impact && {
        impactProof: impact.proof,
        notifyMembers: draft.notifyMembers,
      }),
  };
}
export async function saveClosure(intent: ClosureIntent) {
  const backend = await studioBackend(intent.scope);
  const result = await backend.call("availability_exception_save_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: intent.scope.orgId,
    center_id: intent.scope.centerId,
    operation_key: intent.key,
    expected_version: intent.version,
    resource: intent.resource,
    interval: intent.interval,
    reason: intent.reason,
    session_action: intent.sessionAction,
    ...(intent.impactProof && { impact_proof: intent.impactProof }),
    ...(intent.notifyMembers !== undefined && { notify_members: intent.notifyMembers }),
  });
  if (!result.primary_id) throw new Error("STUDIO_ACK_UNAVAILABLE");
  return result.primary_id;
}

export async function readClosureImpact(
  scope: StudioScope,
  resource: StudioResource,
  interval: Interval,
  signal?: AbortSignal,
) {
  const backend = await studioBackend(scope, signal);
  const page = await backend.call(
    "management_state_get_v1",
    managementStateRequest(
      scope,
      { operation: "availability_exception_save_v1", key: { resource, impact_interval: interval } },
      { limit: closureImpactRows },
    ),
  );
  if (!page.availability_impact) throw new Error("STUDIO_UNAVAILABLE");
  return page.availability_impact;
}
