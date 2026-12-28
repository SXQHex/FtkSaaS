import { expect, type Page, type Route } from "@playwright/test";
import type {
  AutomationDefinition,
  AutomationJobView,
  AutomationEmailTemplate,
  AutomationQueueSummary,
  AutomationRunPreview,
  AutomationRunSummary,
  AutomationRunTarget,
  ManagementStatePage,
  ManagementStateView,
  OperationStatusView,
  PreparationTemplates,
  SegmentDefinition,
  SuccessSettingsCatalogGet,
  SuccessSettingsPreparationResolve,
} from "@ftksaas/api-contracts";
import {
  request_settings_catalog_get_v1,
  request_settings_preparation_resolve_v1,
  success_settings_catalog_get_v1,
  success_settings_preparation_resolve_v1,
} from "@ftksaas/api-contracts/validators";
import { mockStudio, studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";

export const automationUrl = `${origin}/o/${I.org}/c/${I.center}/automation`;

// Deterministic native counterpart of the design-reference Otomasyon demo (app.js AUTO/SEG/JOBS).
// Synthetic names only. Clock: 4 Kas 2026 14:20 Europe/Istanbul; locale tr-TR comes from the
// Playwright config. Only WF16 native values are used: no email action, no weekly/segment-entry
// trigger, no manual run, no delete. Differences from the target are listed in the data handoff.
const n = (value: number) => `019ab7c0-0000-7000-8000-${String(value).padStart(12, "0")}`;
export const automationNow = "2026-11-04T11:20:00Z";
export const automationFixtureIds = {
  segments: { low: n(11), ending: n(12), debt: n(13), noLesson: n(14), creditLow: n(15) },
  automations: { packageEnding: n(21), lowFollowup: n(22), debt: n(23), noLesson: n(24) },
  jobs: {
    noLessonFailed: n(31),
    noLessonDone: n(32),
    packageFirst: n(33),
    packageSecond: n(34),
    followup: n(35),
    debtFailed: n(36),
  },
} as const;
const S = automationFixtureIds.segments,
  A = automationFixtureIds.automations,
  J = automationFixtureIds.jobs;

/**
 * What the Otomasyonlar tab is expected to show for the default mode, as AutomationRowModel
 * cells. `at` is only visible with `recentJobTimes: true` (recent_jobs lacks created_at today).
 */
export const automationFixtureExpected = {
  rows: [
    {
      name: "Paket bitişi hatırlatması",
      segment: "Paketi 30 gün içinde bitecekler",
      trigger: { kind: "entitlement_expiring", offsetDays: 7 },
      action: { kind: "inbox" },
      enabled: true,
      lastJob: "succeeded",
      at: "4 Kas 2026 08:00",
    },
    {
      name: "Hak azalınca takip görevi",
      segment: "Hakkı azalanlar",
      trigger: { kind: "entitlement_expiring", offsetDays: 3 },
      action: { kind: "followup", text: "Paket yenilemesi için ara" },
      enabled: true,
      lastJob: "succeeded",
      at: "4 Kas 2026 08:00",
    },
    {
      name: "Borç hatırlatması",
      segment: "Açık borcu olanlar",
      trigger: { kind: "student_inactive", offsetDays: 14 },
      action: { kind: "inbox" },
      enabled: false,
      lastJob: "failed",
      at: "1 Kas 2026 09:15",
    },
    {
      name: "Yaklaşan dersi olmayan üyeye mesaj",
      segment: "Yaklaşan dersi olmayanlar",
      trigger: { kind: "student_inactive", offsetDays: 14 },
      action: { kind: "inbox" },
      enabled: true,
      lastJob: "failed",
      at: "4 Kas 2026 08:02",
    },
  ],
  counts: { automations: 4, enabled: 3, segments: 5, retryableJobs: 1 },
} as const;

/**
 * Published center automation preparations (settings_catalog_get_v1). Names follow the
 * design-reference reminder templates; defaults use only WF16 native values (in-app channel,
 * entitlement_expiring/student_inactive triggers) and the template keys the fixture rows use.
 */
type AutomationPreparationRow = NonNullable<PreparationTemplates["automations"]>[number];
const preparation = (
  key: string,
  name: string,
  trigger: AutomationPreparationRow["template"]["defaults"]["trigger"],
): AutomationPreparationRow => ({
  source: { scope: "center", key, version: 3, center_id: I.center },
  template: {
    key,
    name,
    defaults: { trigger, action: { kind: "send_reminder", channel: "in_app", template_key: key } },
  },
});
export const automationFixturePreparations: readonly AutomationPreparationRow[] = [
  preparation("package-ending-reminder", "Paket bitiş hatırlatması", {
    kind: "entitlement_expiring",
    offset_days: 7,
  }),
  preparation("credits-low-notice", "Hak azaldı bildirimi", {
    kind: "entitlement_expiring",
    offset_days: 3,
  }),
  preparation("lesson-plan-reminder", "Ders planı hatırlatması", {
    kind: "student_inactive",
    offset_days: 14,
  }),
  preparation("debt-reminder", "Borç hatırlatması", { kind: "student_inactive", offset_days: 14 }),
];
/**
 * published: the four templates above; absent: contract-valid catalog without the optional
 * preparation_templates projection (no published template); error: SERVICE_UNAVAILABLE.
 */
export type AutomationPreparationMode = "published" | "absent" | "error";

export type AutomationFixtureMode =
  | "default"
  | "no-retry"
  | "empty"
  | "error"
  | "forbidden"
  | "starter"
  | "paged";

type SegmentState = { id: string; version: number; name: string; definition: SegmentDefinition };
type AutomationState = {
  id: string;
  version: number;
  state: "active";
  definition: AutomationDefinition;
  /** recent_runs (XREQ-089); only manual runs written in this fixture. */
  runs?: AutomationRunSummary[];
  /** automation_save_v1.delete: hidden from lists, still named in job history (WF16). */
  deleted?: boolean;
};
type JobState = AutomationJobView & { created_at: string; automation_id: string };

const active = { field: "active_student", operator: "eq", value: true } as const;
function initialSegments(): SegmentState[] {
  return [
    {
      id: S.low,
      version: 2,
      name: "Hakkı azalanlar",
      definition: { all: [active, { field: "remaining_credits", operator: "lte", value: 2 }] },
    },
    // Native segments use absolute instants; the target's relative "30 days" has no native form.
    {
      id: S.ending,
      version: 1,
      name: "Paketi 30 gün içinde bitecekler",
      definition: {
        all: [
          active,
          { field: "entitlement_ends_at", operator: "lte", value: "2026-12-04T21:00:00Z" },
        ],
      },
    },
    // Native conditions have no debt field: the name is synthetic, the condition stays native.
    { id: S.debt, version: 1, name: "Açık borcu olanlar", definition: { all: [active] } },
    // Native conditions have no upcoming-booking field; last attendance is the nearest native field.
    {
      id: S.noLesson,
      version: 1,
      name: "Yaklaşan dersi olmayanlar",
      definition: {
        all: [
          active,
          { field: "last_attended_at", operator: "lte", value: "2026-10-21T21:00:00Z" },
        ],
      },
    },
    {
      id: S.creditLow,
      version: 1,
      name: "Ders sayılı, hakkı az",
      definition: { all: [active, { field: "remaining_credits", operator: "lte", value: 6 }] },
    },
  ];
}
const definition = (
  name: string,
  segment: string,
  trigger: AutomationDefinition["trigger"],
  action: AutomationDefinition["action"],
  enabled: boolean,
): AutomationDefinition => ({
  name,
  segment_id: segment,
  trigger,
  action,
  execution_center_ids: [I.center],
  enabled,
});
function initialAutomations(): AutomationState[] {
  return [
    {
      id: A.packageEnding,
      version: 3,
      state: "active",
      definition: definition(
        "Paket bitişi hatırlatması",
        S.ending,
        { kind: "entitlement_expiring", offset_days: 7 },
        { kind: "send_reminder", channel: "in_app", template_key: "package-ending-reminder" },
        true,
      ),
    },
    {
      id: A.lowFollowup,
      version: 2,
      state: "active",
      definition: definition(
        "Hak azalınca takip görevi",
        S.low,
        { kind: "entitlement_expiring", offset_days: 3 },
        { kind: "create_followup", channel: "in_app", template_key: "Paket yenilemesi için ara" },
        true,
      ),
    },
    {
      id: A.debt,
      version: 4,
      state: "active",
      definition: definition(
        "Borç hatırlatması",
        S.debt,
        { kind: "student_inactive", offset_days: 14 },
        { kind: "send_reminder", channel: "in_app", template_key: "debt-reminder" },
        false,
      ),
    },
    {
      id: A.noLesson,
      version: 2,
      state: "active",
      definition: definition(
        "Yaklaşan dersi olmayan üyeye mesaj",
        S.noLesson,
        { kind: "student_inactive", offset_days: 14 },
        { kind: "send_reminder", channel: "in_app", template_key: "lesson-plan-reminder" },
        true,
      ),
    },
  ];
}
function initialJobs(retryable: boolean): JobState[] {
  const job = (
    id: string,
    automation: string,
    person: number,
    created_at: string,
    patch: Partial<AutomationJobView>,
  ): JobState => ({
    id,
    version: 2,
    center_id: I.center,
    person_id: n(40 + person),
    state: "succeeded",
    attempts: 1,
    next_attempt_at: null,
    safe_error_code: null,
    result_reference: null,
    retry_available: false,
    created_at,
    automation_id: automation,
    ...patch,
  });
  // Newest first, as the native projections order them (created_at desc, id desc).
  return [
    // Target "Kısmen tamamlandı" run of a4: one failed (retryable) and one succeeded native job.
    job(J.noLessonFailed, A.noLesson, 1, "2026-11-04T05:02:00.200000Z", {
      state: "failed",
      attempts: 3,
      version: 4,
      safe_error_code: "SERVICE_UNAVAILABLE",
      retry_available: retryable,
    }),
    job(J.noLessonDone, A.noLesson, 2, "2026-11-04T05:02:00.100000Z", {
      result_reference: { type: "notifications", id: n(51) },
    }),
    job(J.followup, A.lowFollowup, 3, "2026-11-04T05:00:00.300000Z", {
      result_reference: { type: "crm_activities", id: n(52) },
    }),
    job(J.packageFirst, A.packageEnding, 4, "2026-11-04T05:00:00.200000Z", {
      result_reference: { type: "notifications", id: n(53) },
    }),
    job(J.packageSecond, A.packageEnding, 5, "2026-11-04T05:00:00.100000Z", {
      result_reference: { type: "notifications", id: n(54) },
    }),
    // Target "Başarısız, yeniden denenemez": the automation is disabled, so native retry is closed.
    job(J.debtFailed, A.debt, 2, "2026-11-01T06:15:00.000000Z", {
      state: "failed",
      attempts: 3,
      version: 4,
      safe_error_code: "POLICY_NOT_CONFIGURED",
    }),
  ];
}

/** discovery:templates (XREQ-089): one published platform reminder template. */
export const automationFixtureEmailTemplates: readonly AutomationEmailTemplate[] = [
  {
    template_key: "automation.package_renewal",
    scope: "platform",
    title: "Paket yenileme hatırlatması",
    language: "tr",
    version: 1,
  },
];
/** lead_save_v1 directory:assignees: the signed-in manager. */
export const automationFixtureAssignees = [
  { person_id: I.self, display_name: "Ayşe Yılmaz" },
] as const;
/** discovery:run_preview targets of the "ready" preview. */
export const automationFixtureRunTargets: readonly AutomationRunTarget[] = [
  { person_id: n(71), display_name: "Deniz Kaya", outcome: "eligible", skip_reason: null },
  { person_id: n(72), display_name: "Ece Demir", outcome: "eligible", skip_reason: null },
  { person_id: n(73), display_name: "Kerem Zorlu", outcome: "skipped", skip_reason: "recent_run" },
];

export async function mockAutomation(
  page: Page,
  options: {
    mode?: AutomationFixtureMode;
    /**
     * recent_jobs omits created_at today (see the data handoff api_gaps). true previews the
     * requested projection; it is contract-valid because created_at is optional in the DTO.
     */
    recentJobTimes?: boolean;
    /** Holds management reads until release() so the loading state can be captured. */
    hold?: boolean;
    /** Abort the first native write after applying it (lost ACK). */
    unknownWrite?: boolean;
    /**
     * After the first acknowledged write, fail the next exact automation readback once with
     * SERVICE_UNAVAILABLE (saved-unread); the following read returns the applied record.
     */
    unreadAfterWrite?: boolean;
    /** Center automation preparation catalog (default "published"). */
    preparations?: AutomationPreparationMode;
    /** Open the automation route in an isolated authenticated fixture (default true). */
    navigate?: boolean;
    /** discovery:run_preview outcome (default "ready"). */
    runPreview?: "ready" | "blocked";
    /** XREQ-089 #10: segment list rows carry list_summary (default false: on-demand reads). */
    listSummary?: boolean;
    emailEffects?: boolean;
  } = {},
) {
  const studio = await mockStudio(page);
  const mode = options.mode ?? "default";
  const state = {
    studio,
    mode,
    segments: mode === "empty" ? [] : initialSegments(),
    automations: mode === "empty" ? [] : initialAutomations(),
    jobs: mode === "empty" ? [] : initialJobs(mode !== "no-retry"),
    reads: [] as { operation: string; key: Record<string, unknown>; cursor?: string }[],
    /** settings_catalog_get_v1 and settings_preparation_resolve_v1 requests, in order. */
    preparationReads: [] as { operation: string; key?: string }[],
    preparations: options.preparations ?? ("published" as AutomationPreparationMode),
    writes: [] as Record<string, unknown>[],
    receipts: new Map<
      string,
      { operation: string; type: "automations" | "segments"; id: string }
    >(),
    unknownWrite: Boolean(options.unknownWrite),
    /** discovery:run_preview: "ready" two eligible + one skipped; "blocked" segment_unavailable. */
    runPreview: options.runPreview ?? ("ready" as "ready" | "blocked"),
    unreadAfterWrite: false,
    serial: 60,
  };
  let release = () => {};
  let gate = options.hold ? new Promise<void>((resolve) => (release = resolve)) : undefined;
  const send = (route: Route, data: unknown) =>
    route.fulfill({ json: { ok: true, data, trace_id: I.role } });
  const reject = (route: Route, code: string, status = 403, retryable = false) =>
    route.fulfill({ status, json: { ok: false, error: { code, retryable, trace_id: I.role } } });
  const view = (
    type: "automations" | "segments" | "outbox_jobs" | "people" | "automation_runs",
    id: string,
    version: number,
    current: unknown,
    extra: Partial<ManagementStateView> = {},
  ): ManagementStateView => ({
    operation: type === "segments" || type === "people" ? "segment_save_v1" : "automation_save_v1",
    entity: { type, id },
    exists: true,
    state: "active",
    versions: [{ entity: { type, id }, version }],
    as_of: automationNow,
    current: current as ManagementStateView["current"],
    ...extra,
  });
  const recentJobs = (automation: string) =>
    state.jobs
      .filter((job) => job.automation_id === automation)
      .slice(0, 20)
      .map(({ created_at, automation_id: _automation, ...job }) =>
        options.recentJobTimes ? { ...job, created_at } : job,
      );
  const pageOf = (items: ManagementStateView[], next_cursor: string | null = null) =>
    ({ items, next_cursor, as_of: automationNow }) satisfies ManagementStatePage;

  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1)!,
      r = route.request().postDataJSON();
    if (op === "settings_catalog_get_v1" && r.scope === "center") {
      expect(request_settings_catalog_get_v1(r), "settings_catalog_get_v1 request").toBe(true);
      expect(r.org_id).toBe(I.org);
      expect(r.center_id).toBe(I.center);
      state.preparationReads.push({ operation: op });
      if (state.preparations === "error") return reject(route, "SERVICE_UNAVAILABLE", 503, true);
      const envelope = {
        ok: true,
        trace_id: I.role,
        data: {
          scope: "center",
          catalog_version: 26,
          fields: [],
          defaults: {},
          brand_packages: [],
          limitations: [],
          ...(state.preparations === "published"
            ? {
                preparation_templates: {
                  availability: [],
                  packages: [],
                  package_currency_suggestion: "TRY",
                  automations: [...automationFixturePreparations],
                },
              }
            : {}),
        },
      } satisfies SuccessSettingsCatalogGet;
      expect(success_settings_catalog_get_v1(envelope), "settings catalog fixture").toBe(true);
      return route.fulfill({ json: envelope });
    }
    if (op === "settings_preparation_resolve_v1" && r.kind === "automation") {
      expect(
        request_settings_preparation_resolve_v1(r),
        "settings_preparation_resolve_v1 request",
      ).toBe(true);
      expect(r.org_id).toBe(I.org);
      expect(r.center_id).toBe(I.center);
      state.preparationReads.push({ operation: op, key: r.source.key });
      const row =
        state.preparations === "published"
          ? automationFixturePreparations.find(
              ({ source }) =>
                source.key === r.source.key &&
                source.scope === r.source.scope &&
                source.version === r.source.version &&
                source.center_id === r.source.center_id,
            )
          : undefined;
      if (!row) return reject(route, "NOT_FOUND", 404);
      const envelope = {
        ok: true,
        trace_id: I.role,
        data: { kind: "automation", source: row.source, defaults: row.template.defaults },
      } satisfies SuccessSettingsPreparationResolve;
      expect(success_settings_preparation_resolve_v1(envelope), "preparation fixture").toBe(true);
      return route.fulfill({ json: envelope });
    }
    if (
      op === "management_state_get_v1" &&
      r.operation === "lead_save_v1" &&
      r.selector?.key?.directory === "assignees"
    )
      return send(
        route,
        pageOf(
          automationFixtureAssignees.map((row) =>
            view("people", row.person_id, 1, null, {
              operation: "lead_save_v1",
              crm_discovery: { kind: "assignee", ...row },
            }),
          ),
        ),
      );
    if (
      op === "management_state_get_v1" &&
      ["automation_save_v1", "segment_save_v1"].includes(r.operation)
    ) {
      expect(r.selector.operation).toBe(r.operation);
      expect(r.selector.key.scope).toEqual({ kind: "center", center_id: I.center });
      const key = r.selector.key as Record<string, unknown>;
      state.reads.push({
        operation: r.operation,
        key,
        ...(r.page?.cursor ? { cursor: r.page.cursor } : {}),
      });
      if (gate) await gate;
      if (state.mode === "starter") return reject(route, "PLAN_FEATURE_UNAVAILABLE");
      if (state.mode === "forbidden") return reject(route, "FORBIDDEN");
      if (state.mode === "error") return reject(route, "SERVICE_UNAVAILABLE", 503);
      if (key.discovery === "jobs") {
        const limit = r.page.cursor && !key.run_id && !key.interval ? 200 : 10;
        expect(r.page.limit).toBe(limit);
        const scoped = state.jobs.filter((job) => {
          const interval = key.interval as { starts_at: string; ends_at: string } | undefined;
          return (
            (!key.automation_id || job.automation_id === key.automation_id) &&
            (!key.run_id || job.run_id === key.run_id) &&
            (!interval ||
              (job.created_at >= interval.starts_at && job.created_at < interval.ends_at))
          );
        });
        const count = (value: JobState["state"]) =>
          scoped.filter((job) => job.state === value).length;
        const summary: AutomationQueueSummary = {
          total: scoped.length,
          pending: count("pending"),
          running: count("running"),
          retry_wait: count("retry_wait"),
          succeeded: count("succeeded"),
          failed: count("failed"),
          cancelled: count("cancelled"),
          retry_available: scoped.filter((job) => job.retry_available).length,
          ...(key.include_retry_fingerprint
            ? {
                retry_fingerprint: scoped.some(
                  (job) => job.state === "failed" && job.retry_available,
                )
                  ? "b".repeat(64)
                  : null,
              }
            : {}),
          notifications_created: scoped.filter(
            (job) => job.result_reference?.type === "notifications",
          ).length,
          followups_created: scoped.filter((job) => job.result_reference?.type === "crm_activities")
            .length,
          email_delivery: "not_supported",
        };
        const items = scoped
          .filter((job) => key.state === "all" || job.state === key.state)
          .map((job) => {
            const automation = state.automations.find((row) => row.id === job.automation_id)!;
            return view("outbox_jobs", job.id, job.version, null, {
              state: job.state,
              automation_job: {
                ...job,
                automation_version: automation.version,
                automation_name: automation.definition.name,
                configuration_creator_person_id: I.self,
                initiator_kind: job.initiator_kind ?? "automation",
              },
            });
          });
        const offset = r.page.cursor ? Number(String(r.page.cursor).replace("jobs-page-", "")) : 0;
        const end = offset + limit;
        return send(route, {
          ...pageOf(items.slice(offset, end), end < items.length ? `jobs-page-${end}` : null),
          automation_queue_summary: summary,
        });
      }
      // XREQ-089 #10: same truth as the on-demand matches (0) and automations discoveries.
      const listSummary = (segmentId: string) => {
        const users = state.automations.filter(
          (row) => !row.deleted && row.definition.segment_id === segmentId,
        );
        return {
          execution_center_id: I.center,
          matched_count: 0,
          using_automations: users.length,
          automations: users.slice(0, 3).map((row) => ({
            automation_id: row.id,
            name: row.definition.name,
            enabled: row.definition.enabled,
          })),
        };
      };
      if (key.discovery === "runs") {
        expect(r.page.limit).toBe(10);
        // XREQ-089 #13: runs written by run_now in this fixture, newest first.
        const runs = state.automations
          .flatMap((row) => row.runs ?? [])
          .filter((run) => !key.automation_id || run.automation_id === key.automation_id)
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return send(
          route,
          pageOf(
            runs.map((run) =>
              view("automation_runs", run.run_id, 1, null, { automation_run: run }),
            ),
          ),
        );
      }
      if (key.discovery === "templates")
        return send(route, {
          ...pageOf([]),
          automation_templates: [...automationFixtureEmailTemplates],
        });
      if (key.discovery === "run_preview") {
        const automation = state.automations.find((row) => row.id === key.automation_id)!;
        expect(key.execution_center_id).toBe(I.center);
        const blocked = state.runPreview === "blocked";
        const targets = blocked ? [] : automationFixtureRunTargets;
        const eligible = targets.filter((row) => row.outcome === "eligible").length;
        return send(route, {
          ...pageOf(
            targets.map((target) =>
              view("people", target.person_id, 1, null, {
                operation: "automation_save_v1",
                automation_run_target: target,
              }),
            ),
          ),
          automation_run_preview: {
            automation_id: automation.id,
            automation_version: automation.version,
            execution_center_id: I.center,
            action_kind: automation.definition.action.kind,
            action_channel: automation.definition.action.channel,
            target_count: targets.length,
            eligible_count: eligible,
            skipped_count: targets.length - eligible,
            blocked_reason: blocked ? "segment_unavailable" : null,
            preview_fingerprint: blocked ? null : "a".repeat(64),
          } satisfies AutomationRunPreview,
        });
      }
      if (key.discovery === "automations") {
        const users = state.automations.filter(
          (row) => !row.deleted && row.definition.segment_id === key.segment_id,
        );
        return send(
          route,
          pageOf(
            users.map((row) =>
              view("automations", row.id, row.version, null, {
                automation_reference: {
                  id: row.id,
                  version: row.version,
                  name: row.definition.name,
                  enabled: row.definition.enabled,
                },
              }),
            ),
          ),
        );
      }
      if (
        options.emailEffects &&
        key.include_email_effect &&
        (key.discovery === "preview" || key.discovery === "matches")
      ) {
        const people = [
          {
            display_name: "Sentetik izin kapalı",
            permission: "disabled",
            quiet_until: null,
            timezone: null,
          },
          {
            display_name: "Sentetik izin belirsiz",
            permission: "unavailable",
            quiet_until: null,
            timezone: null,
          },
          {
            display_name: "Sentetik sessiz saat",
            permission: "allowed",
            quiet_until: "2026-11-04T12:00:00Z",
            timezone: "Europe/Istanbul",
          },
        ] as const;
        return send(route, {
          ...pageOf(
            people.map(({ display_name, ...email_effect }, index) =>
              view("people", n(101 + index), 1, null, {
                segment_match: { person_id: n(101 + index), display_name, email_effect },
              }),
            ),
          ),
          segment_summary: { audience_count: 3, matched_count: 3, using_automations: 0 },
        });
      }
      if (key.discovery === "preview") {
        // XREQ-089 #12: unsaved definition preview; read-only, never counts using automations.
        expect(key.execution_center_id).toBe(I.center);
        expect(key).not.toHaveProperty("segment_id");
        expect((key.definition as SegmentDefinition).all?.length).toBeGreaterThan(0);
        return send(route, {
          ...pageOf([]),
          segment_summary: { audience_count: 0, matched_count: 0, using_automations: 0 },
        });
      }
      if (key.discovery === "matches")
        return send(route, {
          ...pageOf([]),
          segment_summary: { audience_count: 0, matched_count: 0, using_automations: 0 },
        });
      expect(r.page.limit).toBe(10);
      if (r.operation === "segment_save_v1") {
        const all = state.segments.filter((row) => !key.segment_id || row.id === key.segment_id);
        const offset = r.page.cursor === "segment-page-2" ? 10 : 0;
        const rows = all.slice(offset, offset + 10);
        return send(
          route,
          pageOf(
            rows.map((row) =>
              view("segments", row.id, row.version, {
                operation: "segment_save_v1",
                values: {
                  segment_id: row.id,
                  scope: key.scope,
                  name: row.name,
                  definition: row.definition,
                  ...(options.listSummary ? { list_summary: listSummary(row.id) } : {}),
                },
              }),
            ),
            all.length > offset + rows.length ? "segment-page-2" : null,
          ),
        );
      }
      if (key.automation_id && state.unreadAfterWrite) {
        state.unreadAfterWrite = false;
        return reject(route, "SERVICE_UNAVAILABLE", 503, true);
      }
      const all = state.automations.filter(
        (row) => !row.deleted && (!key.automation_id || row.id === key.automation_id),
      );
      const paged = state.mode === "paged" && !key.automation_id;
      const limit = paged ? 2 : 10;
      const offset = r.page.cursor === "automation-page-2" ? limit : 0;
      const rows = all.slice(offset, offset + limit);
      return send(
        route,
        pageOf(
          rows.map((row) =>
            view("automations", row.id, row.version, {
              operation: "automation_save_v1",
              values: {
                automation_id: row.id,
                scope: key.scope,
                definition: row.definition,
                recent_jobs: recentJobs(row.id),
                ...(row.runs ? { recent_runs: row.runs } : {}),
              },
            }),
          ),
          all.length > offset + rows.length ? "automation-page-2" : null,
        ),
      );
    }
    if (op === "automation_save_v1" || op === "segment_save_v1") {
      state.writes.push(r);
      let primary: string, version: number;
      if (op === "segment_save_v1") {
        const row = state.segments.find((value) => value.id === r.segment_id);
        if (row) {
          expect(r.expected_version).toBe(row.version);
          Object.assign(row, { name: r.name, definition: r.definition, version: row.version + 1 });
          primary = row.id;
          version = row.version;
          if (r.delete) state.segments = state.segments.filter((item) => item.id !== row.id);
        } else {
          primary = n(++state.serial);
          version = 1;
          state.segments.push({ id: primary, version, name: r.name, definition: r.definition });
        }
      } else {
        const row = state.automations.find((value) => value.id === r.automation_id);
        if (r.run_now) {
          expect(r.expected_version).toBe(row!.version);
          expect(r.run_now).toEqual({
            execution_center_id: I.center,
            preview_fingerprint: "a".repeat(64),
          });
          const eligible = automationFixtureRunTargets.filter(
            (target) => target.outcome === "eligible",
          );
          const runId = n(++state.serial);
          row!.runs = [
            {
              run_id: runId,
              initiator_kind: "manual",
              initiator_person_id: I.self,
              center_id: I.center,
              automation_version: row!.version,
              created_at: automationNow,
              state: "in_progress",
              job_count: eligible.length,
              succeeded_count: 0,
              failed_count: 0,
              cancelled_count: 0,
              in_progress_count: eligible.length,
              retry_available_count: 0,
              email_accepted_count: 0,
              email_delivered_count: 0,
              automation_id: row!.id,
              automation_name: row!.definition.name,
              initiator_display_name: "Ayşe Yılmaz",
              target_count: eligible.length,
            },
            ...(row!.runs ?? []),
          ];
          state.jobs.unshift(
            ...eligible.map((target): JobState => ({
              id: n(++state.serial),
              version: 1,
              center_id: I.center,
              person_id: target.person_id,
              automation_id: row!.id,
              run_id: runId,
              initiator_kind: "manual",
              initiator_person_id: I.self,
              state: "pending",
              attempts: 0,
              next_attempt_at: null,
              safe_error_code: null,
              result_reference: null,
              retry_available: false,
              created_at: automationNow,
            })),
          );
          primary = row!.id;
          version = row!.version;
        } else if (r.delete) {
          expect(r.expected_version).toBe(row!.version);
          row!.deleted = true;
          row!.version++;
          primary = row!.id;
          version = row!.version;
        } else if (r.retry_run) {
          expect(row?.version).toBe(r.expected_version);
          expect(r.retry_run.preview_fingerprint).toBe("b".repeat(64));
          for (const job of state.jobs) {
            if (job.run_id === r.retry_run.run_id && job.state === "failed" && job.retry_available)
              Object.assign(job, {
                state: "pending",
                version: job.version + 1,
                retry_available: false,
              });
          }
          primary = row!.id;
          version = row!.version;
        } else if (r.retry_job) {
          const job = state.jobs.find((value) => value.id === r.retry_job.id)!;
          expect(row?.version).toBe(r.expected_version);
          expect(r.retry_job.version).toBe(job.version);
          Object.assign(job, {
            state: "pending",
            attempts: 0,
            version: job.version + 1,
            retry_available: false,
          });
          primary = row!.id;
          version = row!.version;
        } else if (row) {
          expect(r.expected_version).toBe(row.version);
          row.definition = r.definition;
          row.version++;
          primary = row.id;
          version = row.version;
        } else {
          primary = n(++state.serial);
          version = 1;
          state.automations.push({
            id: primary,
            version,
            state: "active",
            definition: r.definition,
          });
        }
      }
      if (options.unreadAfterWrite && state.writes.length === 1) state.unreadAfterWrite = true;
      state.receipts.set(r.operation_key, {
        operation: op,
        type: op === "segment_save_v1" ? "segments" : "automations",
        id: primary,
      });
      if (state.unknownWrite) {
        state.unknownWrite = false;
        return route.abort("failed");
      }
      return send(route, {
        operation_id: n(90),
        primary_id: primary,
        version,
        replayed: false,
        related: [],
      });
    }
    if (
      op === "operation_status_get_v1" &&
      ["automation_save_v1", "segment_save_v1"].includes(r.operation)
    ) {
      const receipt = state.receipts.get(r.key);
      if (!receipt || receipt.operation !== r.operation) return reject(route, "NOT_FOUND", 404);
      return send(route, {
        operation: r.operation,
        key: r.key,
        status: "succeeded",
        result_available: true,
        result_reference: { type: receipt.type, id: receipt.id },
      } satisfies OperationStatusView);
    }
    return route.fallback();
  });
  const controls = {
    state,
    release: () => {
      gate = undefined;
      release();
    },
    setMode: (value: AutomationFixtureMode) => {
      state.mode = value;
    },
    setPreparations: (value: AutomationPreparationMode) => {
      state.preparations = value;
    },
  };
  if (options.navigate === false) return controls;
  // Login is covered by the auth flows. Each automation test keeps its own
  // native session and scope/read/write mocks, without replaying the login UI.
  await studio.native.seedSession(automationUrl);
  await page.clock.setFixedTime(new Date(automationNow));
  await openAutomation(page);
  return controls;
}

/** Deep link to the automation route of the fixture center. */
export async function openAutomation(page: Page) {
  await page.goto(automationUrl);
  await expect(page).toHaveURL(automationUrl);
  await expect(page.getByRole("heading", { name: "Otomasyon", exact: true })).toBeVisible();
}
