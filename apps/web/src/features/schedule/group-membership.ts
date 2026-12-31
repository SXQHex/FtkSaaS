import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type {
  BookingCategory,
  Preview,
  RequestSeriesMembershipApply,
  SeriesMembershipImpact,
  SessionView,
} from "@ftksaas/api-contracts";
import { scopedBackend, type AccountReadContext, type ClientScope } from "../../lib/scoped-backend";
import { readGroupStudents } from "./group-students";

const common = (scope: ClientScope) => ({
  client_api_version: 1 as const,
  org_id: scope.orgId,
  center_id: scope.centerId,
});

export type MembershipChange = {
  personId: string;
  notify: boolean;
} & ({ action: "add"; category?: BookingCategory } | { action: "remove"; reason: string });

export type MembershipPreview = Preview & { series_membership: SeriesMembershipImpact };

/** Seçilen seanstan programın son seansına kadar her haftanın sonucu; kayıt oluşturmaz. */
export async function previewMembership(
  scope: ClientScope,
  sessionId: string,
  change: MembershipChange,
  context?: AccountReadContext,
): Promise<MembershipPreview> {
  const backend = await scopedBackend(scope, undefined, context);
  const preview = await backend.call("series_membership_preview_v1", {
    ...common(scope),
    request_id: uuidv7(),
    action: change.action,
    session_id: z.uuid().parse(sessionId),
    person_id: z.uuid().parse(change.personId),
    notify_member: change.notify,
    ...(change.action === "remove"
      ? { reason: z.string().trim().min(1).parse(change.reason) }
      : change.category
        ? { booking_category: change.category }
        : {}),
  });
  const impact = preview.series_membership;
  if (
    !impact ||
    impact.action !== change.action ||
    impact.person_id !== change.personId ||
    impact.notify_member !== change.notify ||
    new Set(impact.sessions.map((row) => row.session_id)).size !== impact.sessions.length
  )
    throw new Error("SCHEDULE_GROUP_PREVIEW_UNAVAILABLE");
  return { ...preview, series_membership: impact };
}

/** Haftaların sonucu; doluluk ve kimlik değişimi yeni onay istemez. */
export const sameMembershipOutcome = (before: MembershipPreview, after: MembershipPreview) => {
  const outcome = ({ series_membership: impact }: MembershipPreview) =>
    JSON.stringify(
      impact.sessions.map((row) => [row.session_id, row.status, row.reason, row.credits]),
    );
  return outcome(before) === outcome(after);
};

export interface MembershipIntent {
  scope: ClientScope;
  session: Pick<SessionView, "id" | "starts_at" | "ends_at"> & { class_id: string };
  name: string;
  impact: SeriesMembershipImpact;
  request: Omit<RequestSeriesMembershipApply, "request_id">;
}
export function membershipIntent(
  scope: ClientScope,
  session: MembershipIntent["session"],
  name: string,
  preview: MembershipPreview,
): MembershipIntent {
  if (preview.blockers.length) throw new Error("SCHEDULE_GROUP_PREVIEW_UNAVAILABLE");
  return {
    scope: { ...scope },
    session,
    name,
    impact: preview.series_membership,
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      preview: { id: preview.id, token: preview.token },
    },
  };
}
export async function writeMembership(intent: MembershipIntent) {
  const backend = await scopedBackend(intent.scope);
  return backend.call("series_membership_apply_v1", { ...intent.request, request_id: uuidv7() });
}
export async function readMembershipReceipt(intent: MembershipIntent) {
  const backend = await scopedBackend(intent.scope);
  const receipt = await backend.call("operation_status_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: intent.scope.orgId,
    operation: "series_membership_apply_v1",
    key: intent.request.operation_key,
  });
  if (
    receipt.operation !== "series_membership_apply_v1" ||
    receipt.key !== intent.request.operation_key ||
    (receipt.result_reference &&
      (receipt.result_reference.type !== "sessions" ||
        receipt.result_reference.id !== intent.session.id))
  )
    throw new Error("SCHEDULE_GROUP_RECEIPT_UNAVAILABLE");
  return receipt;
}
/** Üyelik sabit grup listesinden doğrulanır; hiçbir haftada yeri olmayan üye de listededir. */
export async function readMembershipResult({ scope, session, name, impact }: MembershipIntent) {
  const interval = { starts_at: session.starts_at, ends_at: session.ends_at };
  const seen = new Set<string>();
  let cursor: string | undefined;
  let open = false;
  do {
    const page = await readGroupStudents(scope, session.class_id, interval, name, cursor);
    open ||= page.items.some(
      (row) =>
        row.person_id === impact.person_id &&
        row.weekly_memberships?.some(
          (item) =>
            item.program_id === impact.program_id &&
            (item.ends_at === null || Date.parse(item.ends_at) > Date.parse(session.starts_at)),
        ),
    );
    cursor = page.next_cursor ?? undefined;
    if (cursor && seen.has(cursor)) throw new Error("SCHEDULE_GROUP_RESULT_UNAVAILABLE");
    if (cursor) seen.add(cursor);
  } while (cursor && !open);
  if (open !== (impact.action === "add")) throw new Error("SCHEDULE_GROUP_RESULT_UNAVAILABLE");
  return impact;
}
