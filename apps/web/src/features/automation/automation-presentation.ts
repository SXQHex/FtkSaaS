import type {
  AutomationEmailTemplate,
  AutomationJobView,
  AutomationRunPreview,
  AutomationRunSummary,
  AutomationRunTarget,
  AutomationTrigger,
  JobState,
} from "@ftksaas/api-contracts";
import type { AutomationRecord, SegmentRecord } from "./automation";
import type common from "../../locales/tr/common.json";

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

export type AutomationRunState = AutomationRunSummary["state"];

/** Run badge tone. partial has no own tone in the target: it uses the plain (neutral) badge. */
export const automationRunTone: Readonly<Record<AutomationRunState, AutomationJobTone>> = {
  succeeded: "ok",
  failed: "bad",
  partial: "neutral",
  in_progress: "soft",
  cancelled: "neutral",
};

/**
 * Trigger kinds without offset_days: work alerts take their timing from center settings, segment
 * triggers (weekly, segment_entry) from segment membership (WF16).
 */
const triggersWithoutOffset: ReadonlySet<AutomationTrigger["kind"]> = new Set([
  "pending_request",
  "unclosed_attendance",
  "weekly",
  "segment_entry",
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
  /** null for work alerts and segment triggers: they take no offset_days. */
  offsetDays: number | null;
}

/** A name looked up in a read catalog (email templates, CRM assignees). */
export type AutomationCatalogCell =
  | { kind: "loading" }
  | { kind: "named"; name: string }
  /** The id/key is not in the read catalog (failed read, later page or removed entry). */
  | { kind: "unresolved" };

export type AutomationActionCell =
  /** create_followup: template_key is the CRM follow-up text; assignee from directory:assignees. */
  | { kind: "followup"; text: string; assignee: { kind: "none" } | AutomationCatalogCell }
  /**
   * send_reminder/in_app: template_key is a stable source key, never a display title. title is the
   * optional native display title ("Gelen kutusu uyarısı: <title>"), null when not saved.
   */
  | { kind: "inbox"; title: string | null }
  /** send_reminder/email: template title from discovery:templates ("E-posta: <title>"). */
  | { kind: "email"; templateKey: string; template: AutomationCatalogCell };

export type AutomationLastJobCell =
  /** Neither recent_runs nor recent_jobs was projected for this row. */
  | { kind: "unknown" }
  /** No run and no job is visible in this center yet ("Henüz çalışmadı"). */
  | { kind: "never" }
  /** recent_runs[0]: the last run (one manual start or one scheduled pass) as a whole. */
  | {
      kind: "run";
      state: AutomationRunState;
      tone: AutomationJobTone;
      /** "4 Kas 08:00" in the center time zone. */
      at: string;
      initiator: "automation" | "manual";
      jobCount: number;
      succeededCount: number;
      failedCount: number;
      retryableCount: number;
      emailAccepted: number;
      emailDelivered: number;
    }
  /** Legacy fallback: newest recent_jobs entry when no run summary exists (run_id null jobs). */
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
  /** Son işler pill and banner: automation_queue_summary.retry_available of the whole scope. */
  retryableJobs: ExactCount;
  hasMultiplePages: boolean;
}

interface NativePage<T> {
  items: T[];
  next_cursor?: string | null;
}

const unknownCount: ExactCount = { exact: false };
const exact = (value: number): ExactCount => ({ exact: true, value });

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
/** Read status of a catalog used for row names (same values as SegmentPageStatus). */
export type AutomationCatalogStatus = SegmentPageStatus;

export interface AutomationRowCatalogs {
  templates?: {
    rows: readonly AutomationEmailTemplate[] | undefined;
    status: AutomationCatalogStatus;
  };
  assignees?: {
    rows: readonly { id: string; name: string }[] | undefined;
    status: AutomationCatalogStatus;
  };
}

function catalogCell(
  name: string | undefined,
  status: AutomationCatalogStatus,
): AutomationCatalogCell {
  if (name !== undefined && status !== "error") return { kind: "named", name };
  return status === "pending" || status === "idle" ? { kind: "loading" } : { kind: "unresolved" };
}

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
  return {
    kind,
    offsetDays: triggersWithoutOffset.has(kind) || offset_days === undefined ? null : offset_days,
  };
}

export function automationActionCell(
  record: AutomationRecord,
  catalogs: AutomationRowCatalogs = {},
): AutomationActionCell {
  const { action } = record.definition;
  if (action.channel === "email") {
    const templates = catalogs.templates;
    const row = templates?.rows?.find((value) => value.template_key === action.template_key);
    return {
      kind: "email",
      templateKey: action.template_key,
      template: catalogCell(row?.title, templates?.status ?? "idle"),
    };
  }
  if (action.kind === "send_reminder") return { kind: "inbox", title: action.title ?? null };
  const assignees = catalogs.assignees;
  return {
    kind: "followup",
    text: action.template_key,
    assignee: action.assigned_to
      ? catalogCell(
          assignees?.rows?.find((value) => value.id === action.assigned_to)?.name,
          assignees?.status ?? "idle",
        )
      : { kind: "none" },
  };
}

export function automationLastJobCell(
  record: AutomationRecord,
  timeZone: string,
): AutomationLastJobCell {
  // recent_runs is newest first; its first entry is the automation's last run (WF16). Jobs
  // without a run (run_id null) predate run records, so a run is always the newer source.
  const run = record.runs?.[0];
  if (run)
    return {
      kind: "run",
      state: run.state,
      tone: automationRunTone[run.state],
      at: formatAutomationJobTime(run.created_at, timeZone),
      initiator: run.initiator_kind,
      jobCount: run.job_count,
      succeededCount: run.succeeded_count,
      failedCount: run.failed_count,
      retryableCount: run.retry_available_count,
      emailAccepted: run.email_accepted_count,
      emailDelivered: run.email_delivered_count,
    };
  if (record.jobs === undefined) return record.runs ? { kind: "never" } : { kind: "unknown" };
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
  catalogs: AutomationRowCatalogs = {},
): AutomationRowModel {
  return {
    id: record.id,
    name: record.definition.name,
    segment: automationSegmentCell(record.definition.segment_id, segments, segmentStatus),
    trigger: automationTriggerCell(record),
    action: automationActionCell(record, catalogs),
    lastJob: automationLastJobCell(record, timeZone),
    enabled: record.definition.enabled,
  };
}

export interface AutomationRetrySource {
  status: AutomationCatalogStatus;
  /** automation_queue_summary.retry_available of the scope-wide jobs read. */
  retryAvailable: number | undefined;
  /** The summary was marked stale by a write and not read again yet. */
  invalidated: boolean;
}

export function automationDirectorySummary(input: {
  page: NativePage<AutomationRecord> | undefined;
  pageIndex: number;
  /** The automations page was invalidated by a write and not read again yet. */
  invalidated: boolean;
  segmentPage: NativePage<SegmentRecord> | undefined;
  segmentStatus: SegmentPageStatus;
  /** Scope-wide retryable count; without it the count stays unknown. */
  retry?: AutomationRetrySource;
}): AutomationDirectorySummary {
  const { page, pageIndex, segmentPage, segmentStatus, retry } = input;
  const hasMultiplePages = pageIndex > 0 || !!page?.next_cursor;
  const complete = !!page && !hasMultiplePages;
  const segments =
    segmentStatus === "success" && segmentPage && !segmentPage.next_cursor
      ? exact(segmentPage.items.length)
      : unknownCount;
  // WF16: the queue summary counts live retry_available jobs of the whole configuration scope
  // before any state filter or cursor, so it is exact on every directory page.
  const retryableJobs =
    retry?.status === "success" && !retry.invalidated && retry.retryAvailable !== undefined
      ? exact(retry.retryAvailable)
      : unknownCount;
  if (!complete)
    return {
      automations: unknownCount,
      enabledAutomations: unknownCount,
      segments,
      retryableJobs,
      hasMultiplePages,
    };
  return {
    automations: exact(page.items.length),
    enabledAutomations: exact(page.items.filter((record) => record.definition.enabled).length),
    segments,
    retryableJobs,
    hasMultiplePages,
  };
}

/** Son işler "Başlatan": scheduled work or a manual start with the starter's catalog name. */
export type AutomationJobInitiatorCell =
  | { kind: "automation" }
  | { kind: "manual"; person: AutomationCatalogCell }
  /** Older job rows without initiator data. */
  | { kind: "unknown" };

export function automationJobInitiatorCell(
  job: Pick<AutomationJobView, "initiator_kind" | "initiator_person_id">,
  people?: {
    rows: readonly { id: string; name: string }[] | undefined;
    status: AutomationCatalogStatus;
  },
): AutomationJobInitiatorCell {
  if (job.initiator_kind === "automation") return { kind: "automation" };
  if (job.initiator_kind !== "manual" || !job.initiator_person_id) return { kind: "unknown" };
  const name = people?.rows?.find((row) => row.id === job.initiator_person_id)?.name;
  return { kind: "manual", person: catalogCell(name, people?.status ?? "idle") };
}

export type AutomationRunPreviewState =
  /** blocked_reason other than no_eligible_targets: the run cannot start ("Çalıştırılamaz"). */
  | "blocked"
  /** no_eligible_targets: nobody new to process ("Yeni üye yok"). */
  | "empty"
  /** A fingerprint exists: "<eligible> üye için çalıştır" can be confirmed. */
  | "ready";

export interface AutomationRunPreviewModel {
  state: AutomationRunPreviewState;
  blockedReason: AutomationRunPreview["blocked_reason"];
  action: "followup" | "inbox" | "email";
  counts: { targets: number; eligible: number; skipped: number };
  rows: {
    personId: string;
    name: string;
    outcome: AutomationRunTarget["outcome"];
    skipReason: AutomationRunTarget["skip_reason"];
    emailEffect?: AutomationRunTarget["email_effect"];
  }[];
}

/** Pure dialog model of discovery:run_preview pages (summary from the first page). */
export function automationRunPreviewModel(
  pages: readonly { items: readonly AutomationRunTarget[]; preview: AutomationRunPreview }[],
): AutomationRunPreviewModel | null {
  const preview = pages[0]?.preview;
  if (!preview) return null;
  return {
    state:
      preview.blocked_reason === null
        ? "ready"
        : preview.blocked_reason === "no_eligible_targets"
          ? "empty"
          : "blocked",
    blockedReason: preview.blocked_reason,
    action:
      preview.action_channel === "email"
        ? "email"
        : preview.action_kind === "create_followup"
          ? "followup"
          : "inbox",
    counts: {
      targets: preview.target_count,
      eligible: preview.eligible_count,
      skipped: preview.skipped_count,
    },
    rows: pages.flatMap((page) =>
      page.items.map((row) => ({
        personId: row.person_id,
        name: row.display_name,
        outcome: row.outcome,
        skipReason: row.skip_reason,
        emailEffect: row.email_effect,
      })),
    ),
  };
}

type JobReason = keyof typeof common.automation.jobReasons;
const jobReasons = new Map<string, JobReason>([
  ["SERVICE_UNAVAILABLE", "temporary"],
  ["TEMPORARY_FAILURE", "temporary"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "sourceMissing"],
  ["VALIDATION_FAILED", "invalid"],
  ["POLICY_NOT_CONFIGURED", "settingsMissing"],
  ["PLAN_FEATURE_UNAVAILABLE", "planUnavailable"],
  ["PLAN_LIMIT_REACHED", "planLimit"],
  ["BILLING_OPERATION_RESTRICTED", "subscription"],
  ["SUBSCRIPTION_NOT_STARTED", "subscription"],
  ["INVALID_STATE_TRANSITION", "sourceChanged"],
  ["AUTOMATION_DELETED", "deleted"],
  ["NOTIFICATION_UNAVAILABLE", "notificationUnavailable"],
  ["EMAIL_REJECTED", "emailRejected"],
  ["DELIVERY_OUTCOME_UNKNOWN", "emailOutcomeUnknown"],
]);

export function automationJobReason(code: string | null | undefined) {
  // Worker reasons can expand independently of the application.
  return jobReasons.get(code ?? "") ?? "unknown";
}
