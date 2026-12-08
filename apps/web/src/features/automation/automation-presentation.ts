import type { AutomationTrigger, JobState } from "@ftksaas/api-contracts";
import type { AutomationRecord, SegmentRecord } from "./automation";

// Pure view models for the "Otomasyonlar" tab. Copy stays in i18n: every cell returns a
// semantic kind the integrator maps to a message key, plus already-native values (names,
// task text, center-local time). Nothing here invents a count or a title the contract lacks.

export type AutomationJobTone = "ok" | "bad" | "soft" | "neutral";

export const automationJobTone: Readonly<Record<JobState, AutomationJobTone>> = {
  succeeded: "ok",
  failed: "bad",
  pending: "soft",
  retry_wait: "soft",
  running: "neutral",
  cancelled: "neutral",
};

/** Native trigger kinds whose timing comes from center work-alert settings, not offset_days (WF16). */
const workAlertTriggers: ReadonlySet<AutomationTrigger["kind"]> = new Set([
  "pending_request",
  "unclosed_attendance",
]);

export type AutomationSegmentCell =
  /** segment_id is null: the native event scope applies without a segment. */
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "named"; name: string }
  /** The id is not in the read center segment page (org scope, later page or failed read). */
  | { kind: "unresolved" };

export interface AutomationTriggerCell {
  kind: AutomationTrigger["kind"];
  /** null for work alerts: offset_days is not used by the native trigger. */
  offsetDays: number | null;
}

export type AutomationActionCell =
  /** create_followup: template_key is the CRM follow-up text the manager typed. */
  | { kind: "followup"; text: string }
  /** send_reminder/in_app: template_key is a stable source key, never a display title. */
  | { kind: "inbox" }
  /** Read-only legacy email channel; the native editor cannot save it. */
  | { kind: "email" };

export type AutomationLastJobCell =
  /** recent_jobs was not projected for this row. */
  | { kind: "unknown" }
  /** recent_jobs is an empty array: no visible job in this center yet. */
  | { kind: "never" }
  | {
      kind: "job";
      state: JobState;
      tone: AutomationJobTone;
      /** "4 Kas 08:00" in the center time zone; null while recent_jobs lacks created_at. */
      at: string | null;
      retryAvailable: boolean;
    };

export interface AutomationRowModel {
  id: string;
  name: string;
  segment: AutomationSegmentCell;
  trigger: AutomationTriggerCell;
  action: AutomationActionCell;
  lastJob: AutomationLastJobCell;
  enabled: boolean;
}

export type ExactCount = { exact: true; value: number } | { exact: false };

export interface AutomationDirectorySummary {
  /** Tab pill and footer total: exact only for a single native page. */
  automations: ExactCount;
  /** Footer "<M> açık": same completeness rule as automations. */
  enabledAutomations: ExactCount;
  /** Segmentler pill: exact only when the already read first segment page has no continuation. */
  segments: ExactCount;
  /** Son işler pill and banner: exact only when every recent_jobs list is provably complete. */
  retryableJobs: ExactCount;
  hasMultiplePages: boolean;
}

interface NativePage<T> {
  items: T[];
  next_cursor?: string | null;
}

const unknownCount: ExactCount = { exact: false };
const exact = (value: number): ExactCount => ({ exact: true, value });
/** recent_jobs is capped at 20 by the contract; a full list may hide older jobs. */
const recentJobsLimit = 20;

/** Formats a native instant as "4 Kas 08:00" (no year) in the given IANA time zone. */
export function formatAutomationJobTime(instant: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("hour")}:${part("minute")}`;
}

export type SegmentPageStatus = "idle" | "pending" | "error" | "success";

export function automationSegmentCell(
  segmentId: string | null | undefined,
  segments: NativePage<SegmentRecord> | undefined,
  status: SegmentPageStatus,
): AutomationSegmentCell {
  if (!segmentId) return { kind: "none" };
  const row =
    status === "error" ? undefined : segments?.items.find((item) => item.id === segmentId);
  if (row) return { kind: "named", name: row.name };
  return status === "pending" ? { kind: "loading" } : { kind: "unresolved" };
}

export function automationTriggerCell(record: AutomationRecord): AutomationTriggerCell {
  const { kind, offset_days } = record.definition.trigger;
  return { kind, offsetDays: workAlertTriggers.has(kind) ? null : offset_days };
}

export function automationActionCell(record: AutomationRecord): AutomationActionCell {
  const { action } = record.definition;
  if (action.channel === "email") return { kind: "email" };
  return action.kind === "create_followup"
    ? { kind: "followup", text: action.template_key }
    : { kind: "inbox" };
}

export function automationLastJobCell(
  record: AutomationRecord,
  timeZone: string,
): AutomationLastJobCell {
  if (record.jobs === undefined) return { kind: "unknown" };
  // The native projection orders recent_jobs by created_at desc, id desc.
  const job = record.jobs[0];
  if (!job) return { kind: "never" };
  return {
    kind: "job",
    state: job.state,
    tone: automationJobTone[job.state],
    at: job.created_at ? formatAutomationJobTime(job.created_at, timeZone) : null,
    retryAvailable: job.retry_available && job.state === "failed",
  };
}

export function automationRowModel(
  record: AutomationRecord,
  segments: NativePage<SegmentRecord> | undefined,
  segmentStatus: SegmentPageStatus,
  timeZone: string,
): AutomationRowModel {
  return {
    id: record.id,
    name: record.definition.name,
    segment: automationSegmentCell(record.definition.segment_id, segments, segmentStatus),
    trigger: automationTriggerCell(record),
    action: automationActionCell(record),
    lastJob: automationLastJobCell(record, timeZone),
    enabled: record.definition.enabled,
  };
}

export function automationDirectorySummary(input: {
  page: NativePage<AutomationRecord> | undefined;
  pageIndex: number;
  /** The automations page was invalidated by a write and not read again yet. */
  invalidated: boolean;
  segmentPage: NativePage<SegmentRecord> | undefined;
  segmentStatus: SegmentPageStatus;
}): AutomationDirectorySummary {
  const { page, pageIndex, invalidated, segmentPage, segmentStatus } = input;
  const hasMultiplePages = pageIndex > 0 || !!page?.next_cursor;
  const complete = !!page && !hasMultiplePages;
  const segments =
    segmentStatus === "success" && segmentPage && !segmentPage.next_cursor
      ? exact(segmentPage.items.length)
      : unknownCount;
  if (!complete)
    return {
      automations: unknownCount,
      enabledAutomations: unknownCount,
      segments,
      retryableJobs: unknownCount,
      hasMultiplePages,
    };
  // retry_available is per job; automation_queue_summary has no retryable count. The sum is the
  // scope total only when every automation is on this page and each recent_jobs list is shorter
  // than its cap (so no older job is hidden). Stale data after another tab's write is not exact.
  const jobsComplete =
    !invalidated &&
    page.items.every((record) => record.jobs !== undefined && record.jobs.length < recentJobsLimit);
  return {
    automations: exact(page.items.length),
    enabledAutomations: exact(page.items.filter((record) => record.definition.enabled).length),
    segments,
    retryableJobs: jobsComplete
      ? exact(
          page.items.reduce(
            (total, record) =>
              total +
              record.jobs!.filter((job) => job.retry_available && job.state === "failed").length,
            0,
          ),
        )
      : unknownCount,
    hasMultiplePages,
  };
}

export type AutomationUnsupportedFeature =
  | "runNow"
  | "delete"
  | "triggerSegmentEntry"
  | "triggerWeekly"
  | "emailAction"
  | "taskAssignee";

/**
 * Target-drawing controls without a native WF16 path (XREQ-061 user decision). They are drawn
 * disabled with `automation.nativeLimit` as the shared explanation; no request is sent and no
 * preview, run, delete or email result is simulated. `i18nKey` points at existing copy where it
 * exists; `targetLabel` is the design-reference label for keys the integrator still adds.
 */
export const automationUnsupported: Readonly<
  Record<
    AutomationUnsupportedFeature,
    { supported: false; reason: "WF16"; i18nKey: string | null; targetLabel: string }
  >
> = {
  runNow: { supported: false, reason: "WF16", i18nKey: null, targetLabel: "Şimdi çalıştır" },
  delete: {
    supported: false,
    reason: "WF16",
    i18nKey: "automation.deleteAutomation",
    targetLabel: "Otomasyonu sil",
  },
  triggerSegmentEntry: {
    supported: false,
    reason: "WF16",
    i18nKey: null,
    targetLabel: "Üye segmente girdiğinde",
  },
  triggerWeekly: {
    supported: false,
    reason: "WF16",
    i18nKey: null,
    targetLabel: "Segmentteyken, haftada en çok bir kez",
  },
  emailAction: {
    supported: false,
    reason: "WF16",
    i18nKey: "automation.actions.email",
    targetLabel: "Üyeye e-posta gönder",
  },
  taskAssignee: {
    supported: false,
    reason: "WF16",
    i18nKey: "automation.assignee",
    targetLabel: "Görev sorumlusu",
  },
};
