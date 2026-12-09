import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import type {
  AutomationEmailTemplate,
  AutomationJobView,
  EntityType,
  AutomationRunPreview,
  AutomationRunTarget,
  JobState,
  Interval,
} from "@ftksaas/api-contracts";
import { getTemporal } from "../../lib/temporal";
export const automationDiscoveryKey = (scope: ClientScope) =>
  ["automation-discovery", scope.accountId, scope.orgId, scope.centerId] as const;

const count = z.number().int().nonnegative().safe(),
  version = z.number().int().positive().safe(),
  instant = z.iso.datetime({ offset: true });
const common = (scope: ClientScope) => ({
  client_api_version: 1 as const,
  org_id: scope.orgId,
  center_id: scope.centerId,
  request_id: uuidv7(),
});
const configScope = (scope: ClientScope) => ({
  kind: "center" as const,
  center_id: scope.centerId,
});
const summarySchema = z.object({
  audience_count: count,
  matched_count: count,
  using_automations: count,
});
export async function readSegmentDiscovery(
  scope: ClientScope,
  segmentId: string,
  mode: "matches" | "automations",
  cursor?: string,
  context?: AccountReadContext,
) {
  z.uuid().parse(segmentId);
  const page = await (
    await scopedBackend(scope, undefined, context)
  ).call("management_state_get_v1", {
    ...common(scope),
    operation: "segment_save_v1",
    selector: {
      operation: "segment_save_v1",
      key: {
        scope: configScope(scope),
        segment_id: segmentId,
        ...(mode === "matches"
          ? { discovery: mode, execution_center_id: scope.centerId }
          : { discovery: mode }),
      },
    },
    page: { limit: 20, sort: "created_at_asc", ...(cursor ? { cursor } : {}) },
  });
  instant.parse(page.as_of);
  if (page.items.length > 20 || (cursor && page.next_cursor === cursor))
    throw Error("AUTOMATION_DISCOVERY_UNAVAILABLE");
  const ids = new Set<string>();
  const items = page.items.map((row) => {
    const match = row.segment_match,
      reference = row.automation_reference;
    const id = mode === "matches" ? match?.person_id : reference?.id;
    if (
      !id ||
      ids.has(id) ||
      !row.exists ||
      row.entity?.id !== id ||
      row.entity.type !== (mode === "matches" ? "people" : "automations") ||
      row.operation !== (mode === "matches" ? "segment_save_v1" : "automation_save_v1")
    )
      throw Error("AUTOMATION_DISCOVERY_UNAVAILABLE");
    ids.add(z.uuid().parse(id));
    if (
      mode === "automations" &&
      (!reference ||
        row.versions.filter(
          (v) =>
            v.entity.type === "automations" &&
            v.entity.id === id &&
            v.version === reference.version,
        ).length !== 1)
    )
      throw Error("AUTOMATION_DISCOVERY_UNAVAILABLE");
    if (reference) version.parse(reference.version);
    return {
      id,
      name: z
        .string()
        .min(1)
        .parse(mode === "matches" ? match!.display_name : reference!.name),
      enabled: mode === "automations" ? z.boolean().parse(reference!.enabled) : undefined,
    };
  });
  const summary = mode === "matches" ? summarySchema.parse(page.segment_summary) : undefined;
  if (summary && summary.matched_count > summary.audience_count)
    throw Error("AUTOMATION_DISCOVERY_UNAVAILABLE");
  return { items, summary, nextCursor: page.next_cursor, asOf: page.as_of };
}
const jobSchema = z.object({
  id: z.uuid(),
  version,
  center_id: z.uuid(),
  person_id: z.uuid(),
  state: z.enum(["pending", "running", "retry_wait", "succeeded", "failed", "cancelled"]),
  attempts: count,
  next_attempt_at: instant.nullable(),
  safe_error_code: z.string().nullable(),
  result_reference: z
    .object({
      type: z.enum(["notifications", "crm_activities", "automation_runs", "outbox_jobs"]),
      id: z.uuid(),
    })
    .nullable(),
  retry_available: z.boolean(),
  created_at: instant,
  automation_id: z.uuid(),
  automation_version: version,
  automation_name: z.string().min(1),
  configuration_creator_person_id: z.uuid(),
  initiator_kind: z.enum(["automation", "manual"]),
  initiator_person_id: z.uuid().nullable().optional(),
  run_id: z.uuid().nullable().optional(),
  /** P14 email job of an email action: succeeded is provider acceptance, email_delivery is delivery. */
  email_job: z
    .object({
      id: z.uuid(),
      state: z.enum(["pending", "running", "retry_wait", "succeeded", "failed", "cancelled"]),
      progress_count: count,
      total_count: count.nullable(),
      result_reference: z
        .object({
          // EntityType is a published enum; only its string shape is checked here.
          type: z.custom<EntityType>((value) => typeof value === "string" && value.length > 0),
          id: z.uuid(),
        })
        .nullable(),
      safe_error_code: z.string().nullable(),
      email_delivery: z
        .object({
          state: z.enum(["accepted", "delayed", "delivered", "bounced", "complained", "failed"]),
          occurred_at: instant.nullable(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});
const queueSchema = z.object({
  total: count,
  pending: count,
  running: count,
  retry_wait: count,
  succeeded: count,
  failed: count,
  cancelled: count,
  notifications_created: count,
  followups_created: count,
  email_delivery: z.literal("not_supported"),
  /** Scope-wide live retryable jobs, before the state filter and cursor (WF16). */
  retry_available: count,
});
export async function readAutomationQueue(
  scope: ClientScope,
  filter: { automationId?: string; state: JobState | "all"; interval?: Interval },
  cursor?: string,
  context?: AccountReadContext,
) {
  const page = await (
    await scopedBackend(scope, undefined, context)
  ).call("management_state_get_v1", {
    ...common(scope),
    operation: "automation_save_v1",
    selector: {
      operation: "automation_save_v1",
      key: {
        scope: configScope(scope),
        discovery: "jobs",
        state: filter.state,
        ...(filter.interval ? { interval: filter.interval } : {}),
        ...(filter.automationId ? { automation_id: z.uuid().parse(filter.automationId) } : {}),
      },
    },
    page: { limit: 20, sort: "created_at_desc", ...(cursor ? { cursor } : {}) },
  });
  instant.parse(page.as_of);
  if (page.items.length > 20 || (cursor && page.next_cursor === cursor))
    throw Error("AUTOMATION_QUEUE_UNAVAILABLE");
  const ids = new Set<string>();
  const items = page.items.map((row) => {
    const job = jobSchema.parse(row.automation_job);
    if (
      !row.exists ||
      row.operation !== "automation_save_v1" ||
      row.entity?.type !== "outbox_jobs" ||
      row.entity.id !== job.id ||
      row.state !== job.state ||
      ids.has(job.id) ||
      (filter.automationId && job.automation_id !== filter.automationId) ||
      (filter.state !== "all" && job.state !== filter.state) ||
      row.versions.filter(
        (v) =>
          v.entity.type === "outbox_jobs" && v.entity.id === job.id && v.version === job.version,
      ).length !== 1
    )
      throw Error("AUTOMATION_QUEUE_UNAVAILABLE");
    if (
      job.initiator_kind === "manual"
        ? !job.initiator_person_id || !job.run_id
        : job.initiator_person_id !== undefined && job.initiator_person_id !== null
    )
      throw Error("AUTOMATION_QUEUE_UNAVAILABLE");
    ids.add(job.id);
    return { ...row.automation_job!, ...job } satisfies AutomationJobView;
  });
  const summary = queueSchema.parse(page.automation_queue_summary);
  if (
    summary.pending +
      summary.running +
      summary.retry_wait +
      summary.succeeded +
      summary.failed +
      summary.cancelled !==
      summary.total ||
    summary.notifications_created > summary.total ||
    summary.followups_created > summary.total ||
    summary.retry_available > summary.failed
  )
    throw Error("AUTOMATION_QUEUE_UNAVAILABLE");
  return { items, summary, nextCursor: page.next_cursor, asOf: page.as_of };
}

// A known native timestamp narrows this lookup to one database timestamp, never job history.
export async function readKnownAutomationJob(scope: ClientScope, before: AutomationJobView) {
  if (!before.created_at || !before.automation_id) throw Error("AUTOMATION_JOB_UNAVAILABLE");
  const temporal = await getTemporal();
  const interval = {
    starts_at: before.created_at,
    ends_at: temporal.Instant.from(before.created_at).add({ microseconds: 1 }).toString(),
  };
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await readAutomationQueue(
      scope,
      { automationId: before.automation_id, state: "all", interval },
      cursor,
    );
    const actual = page.items.find((row) => row.id === before.id);
    if (actual) {
      if (temporal.Instant.compare(actual.created_at, before.created_at) !== 0)
        throw Error("AUTOMATION_JOB_UNAVAILABLE");
      return actual;
    }
    cursor = page.nextCursor ?? undefined;
    if (cursor) {
      if (seen.has(cursor)) throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
      seen.add(cursor);
    }
  } while (cursor);
  throw Error("AUTOMATION_JOB_UNAVAILABLE");
}

const targetSchema = z.object({
  person_id: z.uuid(),
  display_name: z.string().min(1),
  outcome: z.enum(["eligible", "skipped"]),
  skip_reason: z
    .enum(["recent_run", "retry_pending", "email_not_allowed", "closure_restricted"])
    .nullable(),
});
const previewSchema = z.object({
  automation_id: z.uuid(),
  automation_version: version,
  execution_center_id: z.uuid(),
  action_kind: z.enum(["create_followup", "send_reminder"]),
  action_channel: z.enum(["in_app", "email"]),
  target_count: count,
  eligible_count: count,
  skipped_count: count,
  blocked_reason: z
    .enum([
      "billing_restricted",
      "center_unavailable",
      "trigger_not_supported",
      "segment_unavailable",
      "email_channel_unavailable",
      "template_unavailable",
      "assignee_unavailable",
      "policy_not_configured",
      "too_many_targets",
      "no_eligible_targets",
    ])
    .nullable(),
  preview_fingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
});
export const automationRunPreviewPageSize = 50;

/**
 * discovery:run_preview in the open center (WF16). Read-only: creates no job, run or receipt.
 * The page summary carries the fingerprint run_now must repeat; it is null whenever the run is
 * blocked, and a runnable preview has 1–200 eligible people.
 */
export async function readAutomationRunPreview(
  scope: ClientScope,
  automationId: string,
  cursor?: string,
  context?: AccountReadContext,
) {
  z.uuid().parse(automationId);
  const page = await (
    await scopedBackend(scope, undefined, context)
  ).call("management_state_get_v1", {
    ...common(scope),
    operation: "automation_save_v1",
    selector: {
      operation: "automation_save_v1",
      key: {
        scope: configScope(scope),
        automation_id: automationId,
        discovery: "run_preview",
        execution_center_id: scope.centerId,
      },
    },
    page: {
      limit: automationRunPreviewPageSize,
      sort: "created_at_asc",
      ...(cursor ? { cursor } : {}),
    },
  });
  instant.parse(page.as_of);
  if (page.items.length > automationRunPreviewPageSize || (cursor && page.next_cursor === cursor))
    throw Error("AUTOMATION_PREVIEW_UNAVAILABLE");
  const ids = new Set<string>();
  const items = page.items.map((row) => {
    const target = targetSchema.parse(row.automation_run_target);
    if (
      !row.exists ||
      row.operation !== "automation_save_v1" ||
      row.entity?.type !== "people" ||
      row.entity.id !== target.person_id ||
      ids.has(target.person_id) ||
      (target.outcome === "eligible") !== (target.skip_reason === null)
    )
      throw Error("AUTOMATION_PREVIEW_UNAVAILABLE");
    ids.add(target.person_id);
    return target satisfies AutomationRunTarget;
  });
  const preview = previewSchema.parse(page.automation_run_preview);
  if (
    preview.automation_id !== automationId ||
    preview.execution_center_id !== scope.centerId ||
    preview.eligible_count + preview.skipped_count !== preview.target_count ||
    (preview.blocked_reason === null) !== (preview.preview_fingerprint !== null) ||
    (preview.blocked_reason === null &&
      (preview.eligible_count < 1 || preview.eligible_count > 200))
  )
    throw Error("AUTOMATION_PREVIEW_UNAVAILABLE");
  return {
    items,
    preview: preview satisfies AutomationRunPreview,
    nextCursor: page.next_cursor,
    asOf: page.as_of,
  };
}

const templateSchema = z.object({
  template_key: z.string().regex(/^automation\.[a-z0-9_.-]{1,100}$/),
  scope: z.enum(["platform", "organization"]),
  title: z.string().min(1),
  language: z.string().min(1),
  version,
});

/**
 * discovery:templates: the selectable `automation.` email template catalog (max 100). An
 * organization template already replaces the platform one with the same code server-side.
 */
export async function readAutomationTemplates(scope: ClientScope, context?: AccountReadContext) {
  const page = await (
    await scopedBackend(scope, undefined, context)
  ).call("management_state_get_v1", {
    ...common(scope),
    operation: "automation_save_v1",
    selector: {
      operation: "automation_save_v1",
      key: { scope: configScope(scope), discovery: "templates" },
    },
    page: { limit: 20 },
  });
  instant.parse(page.as_of);
  const rows = page.automation_templates;
  if (!Array.isArray(rows) || rows.length > 100 || page.items.length || page.next_cursor)
    throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
  const keys = new Set<string>();
  return rows.map((row) => {
    const value = templateSchema.parse(row);
    if (keys.has(value.template_key)) throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
    keys.add(value.template_key);
    return value satisfies AutomationEmailTemplate;
  });
}
