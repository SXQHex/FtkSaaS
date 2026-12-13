import { queryOptions } from "@tanstack/react-query";
import {
  automationPageSize,
  automationRunSchema,
  readAutomationQueue,
  readKnownAutomationJob,
  runIsConsistent,
} from "./automation-discovery";
import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import { BackendError } from "../../lib/backend";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import type {
  AutomationDefinition,
  AutomationJobView,
  AutomationRunPreview,
  AutomationRunSummary,
  AutomationTrigger,
  SegmentDefinition,
  RequestAutomationSave,
  RequestSegmentSave,
  ManagementSelector,
} from "@ftksaas/api-contracts";
const count = z.number().int().nonnegative().safe(),
  version = z.number().int().positive().safe(),
  instant = z.iso.datetime({ offset: true });
const condition = z.object({
  field: z.enum([
    "last_attended_at",
    "entitlement_ends_at",
    "remaining_credits",
    "lead_source",
    "lead_interest",
    "active_student",
    "center_id",
    "entitlement_days_left",
    "has_open_debt",
    "has_upcoming_reservation",
    "entitlement_kind",
  ]),
  operator: z.enum(["eq", "neq", "lt", "lte", "gt", "gte", "in", "is_null"]),
  value: z.union([z.string(), z.number().finite(), z.boolean(), z.array(z.string())]).optional(),
});
const segmentDefinition = z.object({
  all: z.array(condition).optional(),
  any: z.array(condition).optional(),
});
/** WF16 segment triggers: they require segment_id and take no offset_days or recipients. */
export const segmentTriggerKinds: ReadonlySet<AutomationTrigger["kind"]> = new Set([
  "weekly",
  "segment_entry",
]);
/** WF16 work alerts: explicit recipients, no segment, send_reminder/in_app only. */
export const workAlertTriggerKinds: ReadonlySet<AutomationTrigger["kind"]> = new Set([
  "pending_request",
  "unclosed_attendance",
]);
/** AutomationAction.template_key pattern of the published automation email catalog (contract.json). */
export const automationEmailTemplateKey = z.string().regex(/^automation\.[a-z0-9_.-]{1,100}$/);
const definition = z.object({
  name: z.string().trim().min(1),
  segment_id: z.uuid().nullish(),
  trigger: z.object({
    kind: z.enum([
      "entitlement_expiring",
      "student_inactive",
      "lead_followup_due",
      "pending_request",
      "unclosed_attendance",
      "weekly",
      "segment_entry",
    ]),
    offset_days: count.optional(),
    recipient_person_ids: z.array(z.uuid()).min(1).max(50).optional(),
  }),
  action: z.object({
    kind: z.enum(["create_followup", "send_reminder"]),
    channel: z.enum(["in_app", "email"]),
    template_key: z.string().trim().min(1),
    title: z.string().min(1).max(200).optional(),
    assigned_to: z.uuid().optional(),
  }),
  execution_center_ids: z.array(z.uuid()).min(1),
  enabled: z.boolean(),
});
/**
 * The conditional AutomationTrigger/AutomationAction rules of contract.json and WF16, checked
 * on reads (a violating row is not a usable source) and before every write. Returns the
 * client error code, never a fabricated server code.
 */
export function automationDefinitionIssue(
  value: AutomationDefinition,
): "AUTOMATION_INVALID" | "AUTOMATION_SEGMENT_REQUIRED" | "AUTOMATION_ACTION_UNAVAILABLE" | null {
  if (!definition.safeParse(value).success) return "AUTOMATION_INVALID";
  const { trigger, action } = value;
  if (segmentTriggerKinds.has(trigger.kind)) {
    if (trigger.offset_days !== undefined || trigger.recipient_person_ids !== undefined)
      return "AUTOMATION_INVALID";
    if (value.segment_id == null) return "AUTOMATION_SEGMENT_REQUIRED";
  } else if (trigger.offset_days === undefined) return "AUTOMATION_INVALID";
  if (action.channel === "email") {
    if (action.kind !== "send_reminder" || action.title !== undefined)
      return "AUTOMATION_ACTION_UNAVAILABLE";
    if (!automationEmailTemplateKey.safeParse(action.template_key).success)
      return "AUTOMATION_INVALID";
  }
  if (action.title !== undefined && action.kind !== "send_reminder") return "AUTOMATION_INVALID";
  if (
    action.assigned_to !== undefined &&
    (action.kind !== "create_followup" || action.channel !== "in_app")
  )
    return "AUTOMATION_INVALID";
  return null;
}
const job = z.object({
  id: z.uuid(),
  version,
  center_id: z.uuid(),
  person_id: z.uuid(),
  state: z.enum(["pending", "running", "retry_wait", "succeeded", "failed", "cancelled"]),
  attempts: count,
  next_attempt_at: instant.nullable(),
  safe_error_code: z.string().nullable(),
  result_reference: z.object({ type: z.string(), id: z.uuid() }).nullable(),
  retry_available: z.boolean(),
  created_at: instant.optional(),
  initiator_kind: z.enum(["automation", "manual"]).optional(),
  initiator_person_id: z.uuid().nullable().optional(),
  run_id: z.uuid().nullable().optional(),
});
export interface SegmentRecord {
  id: string;
  version: number;
  state: string;
  name: string;
  definition: SegmentDefinition;
  /** XREQ-089 #10 list_summary: live open-center count and the first three using automations. */
  summary?: SegmentRowSummary;
}
export interface SegmentRowSummary {
  matchedCount: number | null;
  usingAutomations: number;
  automations: { id: string; name: string; enabled: boolean }[];
}
const segmentListSummary = z.object({
  execution_center_id: z.uuid().nullable(),
  matched_count: z.number().int().nonnegative().safe().nullable(),
  using_automations: z.number().int().nonnegative().safe(),
  automations: z
    .array(z.object({ automation_id: z.uuid(), name: z.string().min(1), enabled: z.boolean() }))
    .max(3),
});
export interface AutomationRecord {
  id: string;
  version: number;
  state: string;
  definition: AutomationDefinition;
  jobs: AutomationJobView[] | undefined;
  /** recent_runs, newest first (max 10); undefined when the projection omits it. */
  runs?: AutomationRunSummary[];
}
const common = (scope: ClientScope) => ({
  client_api_version: 1 as const,
  org_id: scope.orgId,
  center_id: scope.centerId,
});
const configurationScope = (scope: ClientScope) => ({
  kind: "center" as const,
  center_id: scope.centerId,
});
async function readPage(
  scope: ClientScope,
  selector: ManagementSelector,
  cursor?: string,
  context?: AccountReadContext,
) {
  return (await scopedBackend(scope, undefined, context)).call("management_state_get_v1", {
    ...common(scope),
    request_id: uuidv7(),
    operation: selector.operation,
    selector,
    page: { limit: automationPageSize, ...(cursor ? { cursor } : {}) },
  });
}
export function segmentPageQuery(scope: ClientScope, cursor?: string) {
  return queryOptions({
    queryKey: ["automation", scope.accountId, scope.orgId, scope.centerId, "segments", cursor],
    queryFn: (context) => readSegments(scope, undefined, cursor, context),
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export async function readSegments(
  scope: ClientScope,
  id?: string,
  cursor?: string,
  context?: AccountReadContext,
) {
  const page = await readPage(
      scope,
      {
        operation: "segment_save_v1",
        key: {
          scope: configurationScope(scope),
          ...(id ? { segment_id: z.uuid().parse(id) } : {}),
        },
      },
      cursor,
      context,
    ),
    seen = new Set<string>();
  const items = page.items.map((row) => {
    const current = row.current?.operation === "segment_save_v1" ? row.current.values : undefined,
      entity = row.entity,
      versions = row.versions.filter(
        (v) => v.entity.type === "segments" && v.entity.id === entity?.id,
      );
    if (
      !row.exists ||
      row.operation !== "segment_save_v1" ||
      entity?.type !== "segments" ||
      !entity.id ||
      seen.has(entity.id) ||
      versions.length !== 1 ||
      !current?.definition ||
      current.segment_id !== entity.id ||
      current.scope?.kind !== "center" ||
      current.scope.center_id !== scope.centerId ||
      !current.name ||
      (id && entity.id !== id)
    )
      throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
    seen.add(z.uuid().parse(entity.id));
    segmentDefinition.parse(current.definition);
    const listed = current.list_summary
      ? segmentListSummary.parse(current.list_summary)
      : undefined;
    if (
      listed &&
      (listed.automations.length > listed.using_automations ||
        (listed.execution_center_id !== null && listed.execution_center_id !== scope.centerId))
    )
      throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
    return {
      id: entity.id,
      version: version.parse(versions[0]!.version),
      state: row.state ?? "",
      name: current.name,
      definition: current.definition,
      ...(listed
        ? {
            summary: {
              matchedCount: listed.matched_count,
              usingAutomations: listed.using_automations,
              automations: listed.automations.map((row) => ({
                id: row.automation_id,
                name: row.name,
                enabled: row.enabled,
              })),
            },
          }
        : {}),
    } satisfies SegmentRecord;
  });
  return { items, next_cursor: page.next_cursor };
}
export async function readAutomations(
  scope: ClientScope,
  id?: string,
  cursor?: string,
  context?: AccountReadContext,
) {
  const page = await readPage(
      scope,
      {
        operation: "automation_save_v1",
        key: {
          scope: configurationScope(scope),
          ...(id ? { automation_id: z.uuid().parse(id) } : {}),
        },
      },
      cursor,
      context,
    ),
    seen = new Set<string>();
  const items = page.items.map((row) => {
    const current =
        row.current?.operation === "automation_save_v1" ? row.current.values : undefined,
      entity = row.entity,
      versions = row.versions.filter(
        (v) => v.entity.type === "automations" && v.entity.id === entity?.id,
      );
    if (
      !row.exists ||
      row.operation !== "automation_save_v1" ||
      entity?.type !== "automations" ||
      !entity.id ||
      seen.has(entity.id) ||
      versions.length !== 1 ||
      !current?.definition ||
      current.automation_id !== entity.id ||
      current.scope?.kind !== "center" ||
      current.scope.center_id !== scope.centerId ||
      (id && entity.id !== id)
    )
      throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
    seen.add(z.uuid().parse(entity.id));
    if (automationDefinitionIssue(current.definition)) throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
    if (current.recent_jobs !== undefined) {
      if (current.recent_jobs.length > 20) throw Error("AUTOMATION_JOBS_UNAVAILABLE");
      const ids = new Set<string>();
      for (const value of current.recent_jobs) {
        job.parse(value);
        if (value.center_id !== scope.centerId || ids.has(value.id))
          throw Error("AUTOMATION_JOBS_UNAVAILABLE");
        ids.add(value.id);
      }
    }
    if (current.recent_runs !== undefined) {
      if (current.recent_runs.length > 10) throw Error("AUTOMATION_JOBS_UNAVAILABLE");
      const ids = new Set<string>();
      for (const value of current.recent_runs) {
        automationRunSchema.parse(value);
        if (value.center_id !== scope.centerId || ids.has(value.run_id) || !runIsConsistent(value))
          throw Error("AUTOMATION_JOBS_UNAVAILABLE");
        ids.add(value.run_id);
      }
    }
    return {
      id: entity.id,
      version: version.parse(versions[0]!.version),
      state: row.state ?? "",
      definition: current.definition,
      jobs: current.recent_jobs,
      ...(current.recent_runs !== undefined ? { runs: current.recent_runs } : {}),
    } satisfies AutomationRecord;
  });
  return { items, next_cursor: page.next_cursor };
}
async function segmentAt(scope: ClientScope, id: string) {
  const page = await readSegments(scope, id);
  if (page.items.length !== 1 || page.next_cursor) throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
  return page.items[0]!;
}
export async function automationAt(scope: ClientScope, id: string) {
  const page = await readAutomations(scope, id);
  if (page.items.length !== 1 || page.next_cursor) throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
  return page.items[0]!;
}
const conflict = () =>
  new BackendError({ code: "VERSION_CONFLICT", retryable: false, trace_id: uuidv7() });
export type AutomationIntent =
  | {
      operation: "automation_save_v1";
      scope: ClientScope;
      request: Omit<RequestAutomationSave, "request_id">;
      before?: AutomationRecord;
      retry?: AutomationJobView;
      retryRun?: { id: string; fingerprint: string };
    }
  | {
      operation: "segment_save_v1";
      scope: ClientScope;
      request: Omit<RequestSegmentSave, "request_id">;
      before?: SegmentRecord;
    };
export async function segmentIntent(
  scope: ClientScope,
  name: string,
  value: SegmentDefinition,
  reviewed: boolean,
  before?: SegmentRecord,
): Promise<AutomationIntent> {
  if (!reviewed) throw Error("AUTOMATION_REVIEW_REQUIRED");
  z.string().trim().min(1).parse(name);
  segmentDefinition.parse(value);
  const conditions = [...(value.all ?? []), ...(value.any ?? [])];
  if (
    !conditions.length ||
    conditions.some((row) => row.operator !== "is_null" && row.value === undefined)
  )
    throw Error("AUTOMATION_INVALID");
  if (before) {
    const current = await segmentAt(scope, before.id);
    if (current.version !== before.version) throw conflict();
  }
  return {
    operation: "segment_save_v1",
    scope: { ...scope },
    ...(before ? { before: structuredClone(before) } : {}),
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      scope: configurationScope(scope),
      name: name.trim(),
      definition: structuredClone(value),
      ...(before ? { segment_id: before.id, expected_version: before.version } : {}),
    },
  };
}
export async function segmentDeleteIntent(
  scope: ClientScope,
  before: SegmentRecord,
): Promise<AutomationIntent> {
  const current = await segmentAt(scope, before.id);
  if (current.version !== before.version) throw conflict();
  return {
    operation: "segment_save_v1",
    scope: { ...scope },
    before: current,
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      scope: configurationScope(scope),
      segment_id: current.id,
      expected_version: current.version,
      name: current.name,
      definition: current.definition,
      delete: true,
    },
  };
}

export async function automationRetryRunIntent(
  scope: ClientScope,
  before: AutomationRecord,
  retryRun: { id: string; fingerprint: string },
): Promise<AutomationIntent> {
  const current = await automationAt(scope, before.id);
  if (current.version !== before.version) throw conflict();
  z.uuid().parse(retryRun.id);
  fingerprint.parse(retryRun.fingerprint);
  return {
    operation: "automation_save_v1",
    scope: { ...scope },
    before: current,
    retryRun,
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      scope: configurationScope(scope),
      automation_id: current.id,
      expected_version: current.version,
      definition: current.definition,
      retry_run: { run_id: retryRun.id, preview_fingerprint: retryRun.fingerprint },
    },
  };
}

export async function automationIntent(
  scope: ClientScope,
  value: AutomationDefinition,
  reviewed: boolean,
  before?: AutomationRecord,
  retry?: AutomationJobView,
): Promise<AutomationIntent> {
  if (!reviewed) throw Error("AUTOMATION_REVIEW_REQUIRED");
  definition.parse(value);
  if (
    value.execution_center_ids.some((id) => id !== scope.centerId) ||
    new Set(value.execution_center_ids).size !== value.execution_center_ids.length
  )
    throw Error("AUTOMATION_INVALID");
  const issue = automationDefinitionIssue(value);
  if (issue) throw Error(issue);
  if (
    workAlertTriggerKinds.has(value.trigger.kind) &&
    (value.action.kind !== "send_reminder" ||
      value.action.channel !== "in_app" ||
      !value.trigger.recipient_person_ids?.length ||
      value.segment_id != null)
  )
    throw Error("AUTOMATION_INVALID");
  if (before) {
    const current = await automationAt(scope, before.id);
    if (current.version !== before.version) throw conflict();
    if (retry) {
      const actual =
        retry.automation_id && retry.created_at
          ? await readKnownAutomationJob(scope, retry)
          : current.jobs?.find((row) => row.id === retry.id);
      if (
        !actual ||
        actual.version !== retry.version ||
        (actual.automation_id !== undefined && actual.automation_id !== current.id) ||
        (actual.automation_version !== undefined &&
          actual.automation_version !== current.version) ||
        !actual.retry_available ||
        actual.result_reference !== null ||
        !current.definition.enabled ||
        current.state !== "active" ||
        actual.state !== "failed" ||
        !sameDefinition(current.definition, value)
      )
        throw conflict();
    }
  } else if (retry) throw Error("AUTOMATION_INVALID");
  return {
    operation: "automation_save_v1",
    scope: { ...scope },
    ...(before ? { before: structuredClone(before) } : {}),
    ...(retry ? { retry: structuredClone(retry) } : {}),
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      scope: configurationScope(scope),
      definition: structuredClone(value),
      ...(before ? { automation_id: before.id, expected_version: before.version } : {}),
      ...(retry ? { retry_job: { id: retry.id, version: retry.version } } : {}),
    },
  };
}
export function sameDefinition(a: AutomationDefinition, b: AutomationDefinition) {
  return (
    a.name === b.name &&
    (a.segment_id ?? null) === (b.segment_id ?? null) &&
    a.enabled === b.enabled &&
    a.trigger.kind === b.trigger.kind &&
    a.trigger.offset_days === b.trigger.offset_days &&
    a.action.title === b.action.title &&
    a.action.assigned_to === b.action.assigned_to &&
    JSON.stringify(a.trigger.recipient_person_ids ?? []) ===
      JSON.stringify(b.trigger.recipient_person_ids ?? []) &&
    a.action.kind === b.action.kind &&
    a.action.channel === b.action.channel &&
    a.action.template_key === b.action.template_key &&
    JSON.stringify(a.execution_center_ids) === JSON.stringify(b.execution_center_ids)
  );
}
function sameSegment(a: SegmentDefinition, b: SegmentDefinition) {
  return (["all", "any"] as const).every((key) => {
    const left = a[key] ?? [],
      right = b[key] ?? [];
    return (
      left.length === right.length &&
      left.every(
        (condition, index) =>
          condition.field === right[index]!.field &&
          condition.operator === right[index]!.operator &&
          JSON.stringify(condition.value) === JSON.stringify(right[index]!.value),
      )
    );
  });
}
export async function writeAutomation(intent: AutomationIntent) {
  const backend = await scopedBackend(intent.scope);
  if (intent.operation === "automation_save_v1")
    return backend.call(intent.operation, { ...intent.request, request_id: uuidv7() });
  return backend.call(intent.operation, { ...intent.request, request_id: uuidv7() });
}
export async function readAutomationReceipt(
  intent:
    | AutomationIntent
    | Pick<AutomationCommandIntent, "operation" | "scope" | "request" | "before">,
) {
  const expected = intent.operation === "automation_save_v1" ? "automations" : "segments",
    value = await (
      await scopedBackend(intent.scope)
    ).call("operation_status_get_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: intent.scope.orgId,
      operation: intent.operation,
      key: intent.request.operation_key,
    });
  if (
    value.operation !== intent.operation ||
    value.key !== intent.request.operation_key ||
    (value.result_reference &&
      (value.result_reference.type !== expected ||
        (intent.before && value.result_reference.id !== intent.before.id)))
  )
    throw Error("AUTOMATION_RECEIPT_UNAVAILABLE");
  return value;
}
export async function readAutomationResult(intent: AutomationIntent, id?: string) {
  const target = z.uuid().parse(id);
  // run_now/delete have their own typed readback (readAutomationCommandResult).
  if (
    intent.operation === "automation_save_v1" &&
    (intent.request.run_now || intent.request.delete)
  )
    throw Error("AUTOMATION_RESULT_UNREAD");
  if (intent.before && target !== intent.before.id) throw Error("AUTOMATION_RESULT_UNREAD");
  if (intent.operation === "segment_save_v1") {
    if (intent.request.delete) {
      const page = await readSegments(intent.scope, target);
      if (page.items.length || page.next_cursor) throw Error("AUTOMATION_RESULT_UNREAD");
      return { id: target };
    }
    const value = await segmentAt(intent.scope, target);
    if (
      (intent.before && value.version <= intent.before.version) ||
      value.name !== intent.request.name ||
      !sameSegment(value.definition, intent.request.definition)
    )
      throw Error("AUTOMATION_RESULT_UNREAD");
    return value;
  }
  if (intent.retryRun) {
    const current = await readAutomationQueue(intent.scope, {
      automationId: target,
      runId: intent.retryRun.id,
      state: "all",
      includeRetryFingerprint: true,
    });
    if (
      current.summary.retry_fingerprint === undefined ||
      current.summary.retry_fingerprint === intent.retryRun.fingerprint
    )
      throw Error("AUTOMATION_RESULT_UNREAD");
    return { id: target };
  }
  const value = await automationAt(intent.scope, target);
  if (!sameDefinition(value.definition, intent.request.definition))
    throw Error("AUTOMATION_RESULT_UNREAD");
  if (intent.retry) {
    const job =
      intent.retry.automation_id && intent.retry.created_at
        ? await readKnownAutomationJob(intent.scope, intent.retry)
        : value.jobs?.find((row) => row.id === intent.retry!.id);
    if (value.version !== intent.before!.version || !job || job.version <= intent.retry.version)
      throw Error("AUTOMATION_RESULT_UNREAD");
  } else if (intent.before && value.version <= intent.before.version)
    throw Error("AUTOMATION_RESULT_UNREAD");
  return value;
}
export async function readAutomationPreparations(scope: ClientScope, context?: AccountReadContext) {
  const catalog = await (
    await scopedBackend(scope, undefined, context)
  ).call("settings_catalog_get_v1", { ...common(scope), request_id: uuidv7(), scope: "center" });
  if (catalog.scope !== "center") throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
  // SettingsCatalog.preparation_templates and its automations list are optional in the published
  // contract: an omitted projection means no published automation template, not a failure. Query
  // v5 rejects an undefined result, so the omission maps to an empty list; failures still throw.
  // https://tanstack.com/query/latest/docs/framework/react/guides/query-functions
  const rows = catalog.preparation_templates?.automations ?? [];
  if (!Array.isArray(rows)) throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
  return rows;
}
export async function resolveAutomationPreparation(
  scope: ClientScope,
  source: import("@ftksaas/api-contracts").PreparationSourceReference,
) {
  const result = await (
    await scopedBackend(scope)
  ).call("settings_preparation_resolve_v1", {
    ...common(scope),
    request_id: uuidv7(),
    kind: "automation",
    source,
  });
  if (
    result.kind !== "automation" ||
    result.source.key !== source.key ||
    result.source.scope !== source.scope ||
    result.source.version !== source.version ||
    result.source.center_id !== source.center_id
  )
    throw Error("AUTOMATION_TEMPLATE_UNAVAILABLE");
  return result;
}

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * Versioned run_now/delete (WF16, XREQ-089). Both repeat the exact read definition with its
 * read version; run_now is additionally bound to the preview fingerprint of the same version.
 */
export type AutomationCommandIntent = {
  operation: "automation_save_v1";
  kind: "run" | "delete";
  scope: ClientScope;
  request: Omit<RequestAutomationSave, "request_id"> & {
    automation_id: string;
    expected_version: number;
  };
  before: AutomationRecord;
  /** run: run ids visible before the write; the readback must show a new manual run. */
  knownRunIds?: string[];
};

/**
 * Manual run preflight: the exact current read, its version must be the preview's version, and
 * the preview must be runnable (no blocked_reason, a contract fingerprint). The run itself does
 * not enable the automation (WF16) and is allowed while enabled=false.
 */
export async function automationRunIntent(
  scope: ClientScope,
  automationId: string,
  preview: AutomationRunPreview,
): Promise<AutomationCommandIntent> {
  if (
    preview.automation_id !== automationId ||
    preview.execution_center_id !== scope.centerId ||
    preview.blocked_reason !== null ||
    !fingerprint.safeParse(preview.preview_fingerprint).success
  )
    throw Error("AUTOMATION_RUN_BLOCKED");
  const current = await automationAt(scope, automationId);
  if (current.version !== preview.automation_version)
    throw new BackendError({ code: "PREVIEW_STALE", retryable: false, trace_id: uuidv7() });
  if (current.state !== "active") throw Error("AUTOMATION_RUN_BLOCKED");
  return {
    operation: "automation_save_v1",
    kind: "run",
    scope: { ...scope },
    before: structuredClone(current),
    knownRunIds: (current.runs ?? []).map((row) => row.run_id),
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      scope: configurationScope(scope),
      definition: structuredClone(current.definition),
      automation_id: current.id,
      expected_version: current.version,
      run_now: {
        execution_center_id: scope.centerId,
        preview_fingerprint: preview.preview_fingerprint!,
      },
    },
  };
}

/** Delete preflight: the version the manager reviewed must still be the current one. */
export async function automationDeleteIntent(
  scope: ClientScope,
  before: AutomationRecord,
): Promise<AutomationCommandIntent> {
  const current = await automationAt(scope, before.id);
  if (current.version !== before.version) throw conflict();
  return {
    operation: "automation_save_v1",
    kind: "delete",
    scope: { ...scope },
    before: structuredClone(current),
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      scope: configurationScope(scope),
      definition: structuredClone(current.definition),
      automation_id: current.id,
      expected_version: current.version,
      delete: true,
    },
  };
}

export async function writeAutomationCommand(intent: AutomationCommandIntent) {
  return (await scopedBackend(intent.scope)).call("automation_save_v1", {
    ...intent.request,
    request_id: uuidv7(),
  });
}

export type AutomationCommandResult =
  | { kind: "run"; record: AutomationRecord; run: AutomationRunSummary }
  | { kind: "delete"; id: string };

/**
 * Mandatory typed readback.
 * - run: same version and definition, and a manual run in this center that was not visible
 *   before the write (the backend returns the automation id, not the run id).
 * - delete: the exact read no longer lists the definition (deleted definitions are hidden).
 */
export async function readAutomationCommandResult(
  intent: AutomationCommandIntent,
  id?: string,
): Promise<AutomationCommandResult> {
  const target = z.uuid().parse(id);
  if (target !== intent.before.id) throw Error("AUTOMATION_RESULT_UNREAD");
  if (intent.kind === "delete") {
    const page = await readAutomations(intent.scope, target);
    if (page.items.length || page.next_cursor) throw Error("AUTOMATION_RESULT_UNREAD");
    return { kind: "delete", id: target };
  }
  const record = await automationAt(intent.scope, target);
  const known = new Set(intent.knownRunIds ?? []);
  const started = record.runs?.find(
    (row) =>
      row.initiator_kind === "manual" &&
      !known.has(row.run_id) &&
      row.center_id === intent.scope.centerId &&
      row.automation_version === intent.request.expected_version,
  );
  if (
    record.version !== intent.request.expected_version ||
    !sameDefinition(record.definition, intent.request.definition) ||
    !started
  )
    throw Error("AUTOMATION_RESULT_UNREAD");
  return { kind: "run", record, run: started };
}
