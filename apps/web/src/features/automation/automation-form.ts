import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import type { AutomationDefinition, SegmentDefinition } from "@ftksaas/api-contracts";
import type { ClientScope } from "../../lib/scoped-backend";
import type { AutomationDraft, SegmentConditionKind, SegmentDraft } from "./automation-draft";
import { emptyAutomationDraft } from "./automation-draft";
import {
  automationEmailTemplateKey,
  segmentTriggerKinds,
  workAlertTriggerKinds,
  type AutomationRecord,
  type SegmentRecord,
} from "./automation";
/** Keeps a draft saveable when its trigger kind changes. */
export function draftForTrigger(previous: AutomationDraft, next: AutomationDraft): AutomationDraft {
  if (next.trigger === previous.trigger) return next;
  const kind = next.trigger as never;
  if (segmentTriggerKinds.has(kind))
    return {
      ...next,
      recipients: [],
      offsetDays: "",
      segmentId: next.segmentId === "__none__" ? "" : next.segmentId,
    };
  if (workAlertTriggerKinds.has(kind))
    // Work alerts take their timing from center settings, but the contract still
    // requires offset_days; the disabled field cannot be filled by the user.
    return { ...next, offsetDays: next.offsetDays === "" ? "0" : next.offsetDays };
  return { ...next, recipients: [] };
}

export function automationDraft(before?: AutomationRecord): AutomationDraft {
  if (!before) return { ...emptyAutomationDraft, recipients: [] };
  const d = before.definition;
  return {
    name: d.name,
    segmentId: d.segment_id ?? "__none__",
    trigger: d.trigger.kind,
    action:
      d.action.channel === "email"
        ? "email"
        : d.action.kind === "create_followup"
          ? "followup"
          : "inbox",
    template: d.action.kind === "send_reminder" ? d.action.template_key : "",
    text: d.action.kind === "create_followup" ? d.action.template_key : "",
    enabled: d.enabled,
    // Segment triggers carry no offset_days; an empty field never becomes 0.
    offsetDays: d.trigger.offset_days === undefined ? "" : String(d.trigger.offset_days),
    recipients: [...(d.trigger.recipient_person_ids ?? [])],
    assignee: d.action.assigned_to ?? "",
    title: d.action.title ?? "",
  };
}
const triggerKind = z.enum([
  "entitlement_expiring",
  "student_inactive",
  "lead_followup_due",
  "pending_request",
  "unclosed_attendance",
  "weekly",
  "segment_entry",
]);
const offsetDays = z.coerce.number().int().nonnegative().safe();
/**
 * Read catalogs the editor offers. When given, a chosen email template or assignee must be one
 * of the read rows (the backend still rechecks both, WF16). Omitted catalogs skip the check.
 */
export interface AutomationDefinitionCatalogs {
  /** discovery:templates template_key values. */
  templateKeys?: readonly string[];
  /** lead_save_v1 directory:assignees person ids. */
  assigneeIds?: readonly string[];
}
export function automationDefinition(
  scope: ClientScope,
  draft: AutomationDraft,
  before?: AutomationRecord,
  preparedKey?: string,
  catalogs: AutomationDefinitionCatalogs = {},
): AutomationDefinition {
  const kind = triggerKind.parse(draft.trigger);
  if (!["followup", "inbox", "email"].includes(draft.action))
    throw Error("AUTOMATION_ACTION_UNAVAILABLE");
  const segmentTrigger = segmentTriggerKinds.has(kind);
  if (segmentTrigger && draft.segmentId === "__none__") throw Error("AUTOMATION_SEGMENT_REQUIRED");
  if (workAlertTriggerKinds.has(kind) && draft.segmentId !== "__none__")
    throw Error("AUTOMATION_INVALID");
  const recipients = z.array(z.uuid()).max(50).parse(draft.recipients);
  if (new Set(recipients).size !== recipients.length) throw Error("AUTOMATION_INVALID");
  if (segmentTrigger && recipients.length) throw Error("AUTOMATION_INVALID");
  let action: AutomationDefinition["action"];
  if (draft.action === "email") {
    const key = automationEmailTemplateKey.safeParse(draft.template);
    if (!key.success || (catalogs.templateKeys && !catalogs.templateKeys.includes(key.data)))
      throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
    action = { kind: "send_reminder", channel: "email", template_key: key.data };
  } else if (draft.action === "inbox") {
    const sourceKey =
      preparedKey ??
      (before?.definition.action.kind === "send_reminder" &&
      before.definition.action.channel === "in_app"
        ? before.definition.action.template_key
        : undefined);
    if (!sourceKey || sourceKey !== draft.template) throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
    const title = (draft.title ?? "").trim();
    action = {
      kind: "send_reminder",
      channel: "in_app",
      template_key: sourceKey,
      ...(title ? { title: z.string().max(200).parse(title) } : {}),
    };
  } else {
    const assignee = draft.assignee.trim();
    if (assignee && catalogs.assigneeIds && !catalogs.assigneeIds.includes(assignee))
      throw Error("AUTOMATION_ASSIGNEE_UNAVAILABLE");
    action = {
      kind: "create_followup",
      channel: "in_app",
      template_key: z.string().trim().min(1).parse(draft.text),
      ...(assignee ? { assigned_to: z.uuid().parse(assignee) } : {}),
    };
  }
  return {
    name: z.string().trim().min(1).parse(draft.name),
    segment_id: draft.segmentId === "__none__" ? null : z.uuid().parse(draft.segmentId),
    trigger: {
      kind,
      ...(segmentTrigger
        ? {}
        : { offset_days: offsetDays.parse(z.string().regex(/^\d+$/).parse(draft.offsetDays)) }),
      ...(recipients.length ? { recipient_person_ids: recipients as [string, ...string[]] } : {}),
    },
    action,
    execution_center_ids: before ? [...before.definition.execution_center_ids] : [scope.centerId],
    enabled: draft.enabled,
  };
}
type SegmentRow = NonNullable<SegmentDefinition["all"]>[number];
const days = z.coerce.number().int().min(1).max(365).safe();
/** One native SegmentCondition per draft kind (WF16 segment conditions, XREQ-089 #11). */
function conditionKind(row: SegmentRow): { kind: SegmentConditionKind; value: string } | undefined {
  if (row.field === "remaining_credits" && row.operator === "lte" && typeof row.value === "number")
    return { kind: "remaining", value: String(row.value) };
  if (
    row.field === "entitlement_days_left" &&
    row.operator === "lte" &&
    typeof row.value === "number"
  )
    return { kind: "ending", value: String(row.value) };
  if (row.field === "has_open_debt" && row.operator === "eq" && row.value === true)
    return { kind: "debt", value: "" };
  if (row.field === "has_upcoming_reservation" && row.operator === "eq" && row.value === false)
    return { kind: "noNext", value: "" };
  if (
    row.field === "entitlement_kind" &&
    row.operator === "eq" &&
    (row.value === "credits" || row.value === "timed")
  )
    return { kind: "kind", value: row.value };
  return undefined;
}
const isActiveStudent = (row: SegmentRow) =>
  row.field === "active_student" && row.operator === "eq" && row.value === true;
export function segmentDraft(before?: SegmentRecord): SegmentDraft | undefined {
  if (!before) return { name: "", conditions: [] };
  if (before.definition.any?.length) return undefined;
  const conditions: SegmentDraft["conditions"] = [];
  for (const row of before.definition.all ?? []) {
    if (isActiveStudent(row)) continue;
    const mapped = conditionKind(row);
    if (!mapped || conditions.some((value) => value.kind === mapped.kind)) return undefined;
    conditions.push({ id: uuidv7(), ...mapped });
  }
  return conditions.length ? { name: before.name, conditions } : undefined;
}
function conditionRow(condition: SegmentDraft["conditions"][number]): SegmentRow {
  const digits = () => z.string().regex(/^\d+$/).parse(condition.value);
  switch (condition.kind) {
    case "remaining":
      return {
        field: "remaining_credits",
        operator: "lte",
        value: z.coerce.number().int().nonnegative().safe().parse(digits()),
      };
    case "ending":
      return { field: "entitlement_days_left", operator: "lte", value: days.parse(digits()) };
    case "debt":
      return { field: "has_open_debt", operator: "eq", value: true };
    case "noNext":
      return { field: "has_upcoming_reservation", operator: "eq", value: false };
    case "kind":
      return {
        field: "entitlement_kind",
        operator: "eq",
        value: z.enum(["credits", "timed"]).parse(condition.value),
      };
  }
}
export function segmentDefinition(draft: SegmentDraft, before?: SegmentRecord): SegmentDefinition {
  if (before && !segmentDraft(before)) throw Error("AUTOMATION_CONDITION_UNAVAILABLE");
  const kinds = draft.conditions.map((row) => row.kind);
  if (!kinds.length || new Set(kinds).size !== kinds.length)
    throw Error("AUTOMATION_CONDITION_UNAVAILABLE");
  const rows = draft.conditions.map(conditionRow);
  // Existing definitions retain their active-student semantics; a new segment explicitly matches active members only.
  return {
    all: [
      ...(!before || (before.definition.all ?? []).some(isActiveStudent)
        ? [{ field: "active_student" as const, operator: "eq" as const, value: true }]
        : []),
      ...rows,
    ],
  };
}
