import type { Page } from "@playwright/test";
import {
  mockCompletion,
  nativeMutation,
  nativePage,
  uid,
  type CompletionRequest,
} from "./pro-completion-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

/** Hedef çizimin saati: 4 Kasım 2026 14:20, Europe/Istanbul. */
export const auditNow = "2026-11-04T11:20:00Z";
const plus = (value: string, minutes: number) =>
  new Date(Date.parse(value) + minutes * 60_000).toISOString();

/** Kaynak yalnız eskiden yeniye sayfalar; aralık ve imleç kaynağın kurallarıyla uygulanır. */
export function ascendingPage<Row extends { created_at: string }>(
  rows: Row[],
  request: { interval?: { starts_at: string; ends_at: string }; page: { cursor?: string | null } },
  limit = 200,
) {
  const range = request.interval;
  const inside = rows
    .filter(
      (row) =>
        !range ||
        (Date.parse(row.created_at) >= Date.parse(range.starts_at) &&
          Date.parse(row.created_at) < Date.parse(range.ends_at)),
    )
    .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at));
  const start = Number(request.page.cursor ?? 0);
  return {
    items: inside.slice(start, start + limit),
    next_cursor: inside.length > start + limit ? String(start + limit) : null,
  };
}

/** Otomasyon çalışması olmayan merkez; denetim testlerinin çoğu yalnız kendi kaynağını izler. */
export function mockAudit(page: Page, handler: (request: CompletionRequest) => Promise<void>) {
  return mockCompletion(page, async (request) => {
    const key =
      request.op === "management_state_get_v1" &&
      request.r.selector.operation === "automation_save_v1"
        ? (request.r.selector.key as { discovery?: string })
        : undefined;
    if (key?.discovery === "runs") return request.send(nativePage([]));
    return handler(request);
  });
}

export const auditTarget = {
  session: uid(80),
  preview: uid(2041),
  run: uid(2040),
  payment: uid(2039),
  importJob: uid(2038),
  report: uid(2037),
  product: uid(2036),
  refund: uid(2035),
  automation: uid(700),
} as const;
const T = auditTarget;

const record = (
  id: number,
  created_at: string,
  actor_display: string,
  action: string,
  module: string,
  type: string,
  subject: string,
  title?: string,
  operation: string | null = null,
  changes: { field: string; old_value: unknown; new_value: unknown }[] = [
    { field: "version", old_value: null, new_value: 2 },
  ],
) => ({
  id: uid(id),
  action,
  subject: { type, id: subject },
  actor_display,
  created_at,
  reason: null,
  diff: { changes },
  module,
  result: "recorded",
  operation_id: operation,
  subject_title: title ?? type,
  operation_state: operation ? "succeeded" : null,
});
const collection = uid(501),
  payment = uid(502),
  sale = uid(503),
  role = uid(504);
const records = [
  record(
    4838,
    "2026-11-04T10:58:00Z",
    "Ayşe Y.",
    "collection_record_v1",
    "M07",
    "cash_movements",
    collection,
  ),
  record(
    4760,
    "2026-11-04T09:40:00Z",
    "Ayşe Y.",
    "attendance_correct_apply_v1",
    "M05",
    "sessions",
    uid(81),
  ),
  record(
    4602,
    "2026-11-04T07:02:00Z",
    "Mehmet K.",
    "role_assign_v1",
    "M02",
    "role_assignments",
    role,
  ),
  record(
    4305,
    "2026-11-03T13:05:00Z",
    "Ayşe Y.",
    "document_version_publish_v1",
    "M14",
    "document_versions",
    uid(505),
  ),
  record(
    4270,
    "2026-11-03T12:30:00Z",
    "Ayşe Y.",
    "credit_adjust_v1",
    "M06",
    "entitlement_accounts",
    uid(506),
  ),
  record(
    4244,
    "2026-11-02T16:44:00Z",
    "Ayşe Y.",
    "sale_refund_apply_v1",
    "M07",
    "sales",
    sale,
    undefined,
    T.refund,
  ),
  record(
    4210,
    "2026-11-02T11:10:00Z",
    "Ayşe Y.",
    "freeze_apply_v1",
    "M06",
    "entitlement_accounts",
    uid(507),
  ),
  record(
    4130,
    "2026-11-01T06:30:00Z",
    "Ayşe Y.",
    "product_publish_v1",
    "M06",
    "product_versions",
    uid(508),
    "12 derslik paket",
    T.product,
  ),
  record(
    4120,
    "2026-10-30T14:20:00Z",
    "Ayşe Y.",
    "instructor_payment_correct_v1",
    "M08",
    "instructor_payments",
    payment,
    undefined,
    T.payment,
  ),
  record(
    4100,
    "2026-10-27T10:00:00Z",
    "Ayşe Y.",
    "event_publish_v1",
    "M13",
    "events",
    uid(509),
    "Tango Milonga Atölyesi",
  ),
  record(
    4050,
    "2026-10-21T07:15:00Z",
    "Mehmet K.",
    "student_deactivate_v1",
    "M03",
    "people",
    uid(510),
    "Aylin Polat",
  ),
  record(
    4048,
    "2026-10-12T13:48:00Z",
    "Ayşe Y.",
    "session_change_apply_v1",
    "M04",
    "sessions",
    uid(82),
  ),
  ...Array.from({ length: 9 }, (_, index) =>
    record(
      4000 + index,
      plus("2026-10-11T08:00:00Z", -index * 180),
      "Ayşe Y.",
      "settings_update_v1",
      "M01",
      "centers",
      I.center,
      "Kadıköy",
    ),
  ),
];

const row = (
  id: string,
  created_at: string,
  kind: string,
  operation: string,
  state: string,
  extra = {},
) => ({
  kind,
  id,
  created_at,
  operation,
  state,
  expires_at: null as string | null,
  progress_count: null,
  total_count: null,
  safe_error_code: null,
  next_attempt_at: null,
  result_reference: null,
  retry_mode: "none",
  ...extra,
});
const done = (type: string, id: string) => ({
  expires_at: "2026-12-04T11:00:00Z",
  result_reference: { type, id },
});
const run = {
  run_id: T.run,
  automation_id: T.automation,
  automation_name: "Yeni dönem duyurusu",
  automation_version: 3,
  initiator_kind: "manual",
  initiator_person_id: I.self,
  initiator_display_name: "Ayşe Y.",
  center_id: I.center,
  created_at: "2026-11-04T11:08:00Z",
  state: "partial",
  target_count: 42,
  job_count: 42,
  succeeded_count: 38,
  failed_count: 4,
  cancelled_count: 0,
  in_progress_count: 0,
  retry_available_count: 4,
  email_accepted_count: 38,
  email_delivered_count: 38,
};
const failedJobs = Array.from({ length: 4 }, (_, index) => ({
  id: uid(710 + index),
  version: 4,
  center_id: I.center,
  person_id: uid(720 + index),
  state: "failed",
  attempts: 3,
  next_attempt_at: null,
  safe_error_code: "EMAIL_REJECTED",
  result_reference: null,
  retry_available: true,
  created_at: "2026-11-04T11:08:00Z",
  automation_id: T.automation,
  automation_version: 3,
  automation_name: run.automation_name,
  configuration_creator_person_id: I.self,
  initiator_kind: "manual",
  initiator_person_id: I.self,
  run_id: T.run,
}));
const totals: unknown[] = [];
const session = (id: string, title: string, starts_at: string) => ({
  id,
  class_id: uid(83),
  format: "group",
  starts_at,
  ends_at: plus(starts_at, 60),
  state: "planned",
  attendance_state: "open",
  assignments: [{ person_id: uid(85), duty: "instructor" }],
  version: 4,
  discipline_id: uid(86),
  capacity: { total: 12, held: 12, remaining: 0, categories: null },
  title,
  room_labels: [{ room_id: uid(84), name: "Salon A" }],
  person_labels: [{ person_id: uid(85), name: "Elif Kara" }],
});
const sessions = [
  session(T.session, "Salsa orta", "2026-11-06T15:00:00Z"),
  session(uid(81), "Salsa orta", "2026-11-03T15:00:00Z"),
  session(uid(82), "Bachata orta", "2026-10-14T17:00:00Z"),
];

/** Hedef çizimin satırları: aynı adlar, tutarlar ve saatlerle, yayımlanmış yanıt biçiminde. */
export async function mockAuditTarget(page: Page, options: { runs?: "forbidden" | "error" } = {}) {
  await page.clock.install({ time: auditNow });
  const expires_at = plus(auditNow, 11);
  const retries: unknown[] = [];
  const operations = [
    row(T.preview, "2026-11-04T11:09:00Z", "preview", "session_change_preview_v1", "current", {
      expires_at,
    }),
    row(
      T.payment,
      "2026-11-04T11:07:00Z",
      "operation",
      "instructor_payment_correct_v1",
      "succeeded",
      done("instructor_payments", payment),
    ),
    row(T.importJob, "2026-11-04T11:06:00Z", "job", "import_rows_process_v1", "failed", {
      safe_error_code: "TEMPORARY_FAILURE",
      import_result: {
        outcome: "not_applied",
        total_rows: 7,
        applied_rows: 0,
        replayed_rows: 0,
        skipped_rows: 0,
        failed_rows: 0,
        unprocessed_rows: 7,
      },
    }),
    row(T.report, "2026-11-04T11:05:00Z", "job", "report_build_v1", "running", {
      progress_count: 35,
      total_count: 100,
      report_file: {
        report_kind: "instructor_balances",
        detail: null,
        interval: { starts_at: "2026-10-31T21:00:00Z", ends_at: auditNow },
        currency: null,
        ready_at: null,
        expires_at: null,
        deleted_at: null,
        filename: null,
        exported_rows: null,
        skipped_rows: null,
      },
    }),
    row(
      T.refund,
      "2026-11-02T16:44:00Z",
      "operation",
      "sale_refund_apply_v1",
      "succeeded",
      done("sales", sale),
    ),
    row(
      T.product,
      "2026-11-01T06:30:00Z",
      "operation",
      "product_publish_v1",
      "succeeded",
      done("product_versions", uid(508)),
    ),
  ];
  const movement = (
    id: string,
    name: string,
    amount_minor: string,
    kind: string,
    occurred_at: string,
    source_sale_id: string | null,
  ) => ({
    id,
    entity: { type: "cash_movements", id },
    person_id: uid(600),
    display_name: name,
    created_at: occurred_at,
    occurred_at,
    version: 1,
    kind,
    amount_minor,
    currency: "TRY",
    source_sale_id,
    product_name: "8 derslik paket",
    method: "card_pos",
    due_at: null,
  });
  const movements = [
    movement(collection, "Burak Kaya", "180000", "collection", "2026-11-04T10:57:00Z", uid(511)),
    movement(uid(512), "Mert Aydın", "45000", "refund", "2026-11-02T16:44:00Z", sale),
  ];
  const fixture = await mockCompletion(page, async ({ op, r, send, fail }) => {
    if (op === "audit_list_v1") {
      const named = records.filter((item) => !r.query || item.subject.id === r.query);
      await send({ ...ascendingPage(named, r), as_of: auditNow });
    }
    if (op === "tracking_directory_get_v1") {
      const found = operations.filter(
        (item) => (r.kind === "all" || item.kind === r.kind) && (!r.query || item.id === r.query),
      );
      await send({
        ...ascendingPage(found, r),
        summary: {
          total: 6,
          previews: 1,
          operations: 3,
          jobs: 2,
          attention: 1,
          running: 1,
          retry: 0,
          completed: 3,
        },
        as_of: auditNow,
      });
    }
    if (op === "preview_get_v1")
      await send({
        id: T.preview,
        token: "sentetik-onizleme",
        scope_hash: "sentetik",
        dependencies: { versions: [], policy_hashes: [], permission_hash: "sentetik" },
        effects: [],
        blockers: [],
        expires_at,
        sessions: [
          {
            session_id: T.session,
            expected_version: 4,
            interval: { starts_at: "2026-11-06T16:00:00Z", ends_at: "2026-11-06T17:00:00Z" },
            resources: [{ kind: "room", id: uid(84) }],
            assignments: [{ person_id: uid(85), duty: "instructor" }],
            capacity: { total: 12, categories: null },
          },
        ],
      });
    if (op === "session_get_v1") {
      const found = sessions.find((item) => item.id === r.session_id);
      await (found ? send(found) : fail("NOT_FOUND"));
    }
    if (op === "reservation_list_v1")
      await send(
        nativePage(
          Array.from({ length: 13 }, (_, index) => ({
            id: uid(620 + index),
            session_id: r.session_id,
            person_id: uid(640 + index),
            state: index === 12 ? "cancelled" : "active",
            mode: "flexible",
            version: 1,
          })),
        ),
      );
    if (op === "finance_directory_get_v1") {
      const range = r.interval!;
      await send({
        view: r.view,
        items: movements.filter(
          (item) =>
            (!r.kind || item.kind === r.kind) &&
            item.occurred_at >= range.starts_at &&
            item.occurred_at < range.ends_at,
        ),
        totals,
        next_cursor: null,
        as_of: auditNow,
      });
    }
    if (op === "instructor_finance_directory_get_v1")
      await send({
        view: r.view,
        items: [
          {
            kind: "payment",
            id: payment,
            person_id: uid(601),
            display_name: "Ceren Bulut",
            root_payment_id: uid(513),
            version: 1,
            previous_id: uid(513),
            direction: "increase",
            amount_minor: "135000",
            currency: "TRY",
            occurred_at: r.interval!.starts_at,
            payment: null,
            reason: null,
          },
        ],
        totals,
        closed_session_count: 0,
        next_cursor: null,
        as_of: auditNow,
      });
    if (op === "roles_list_v1" && r.include_person_display_names)
      await send(
        nativePage([
          {
            id: role,
            person_id: uid(602),
            person_display_name: "Merve Tan",
            role: "staff",
            center_id: I.center,
            state: "active",
            version: 1,
          },
        ]),
      );
    if (op === "management_state_get_v1" && r.selector.operation === "automation_save_v1") {
      const key = r.selector.key as {
        discovery?: string;
        state?: string;
        scope: unknown;
        include_retry_fingerprint?: boolean;
      };
      const view = (type: string, id: string, version: number, extra: object) => ({
        operation: "automation_save_v1",
        entity: { type, id },
        exists: true,
        state: "active",
        versions: [{ entity: { type, id }, version }],
        current: null,
        as_of: auditNow,
        ...extra,
      });
      if (options.runs && key.discovery === "runs")
        return fail(
          options.runs === "forbidden" ? "PLAN_FEATURE_UNAVAILABLE" : "SERVICE_UNAVAILABLE",
        );
      if (key.discovery === "runs")
        await send(
          nativePage(
            key.state === "all" || key.state === run.state
              ? [view("automation_runs", T.run, 1, { automation_run: run })]
              : [],
          ),
        );
      else if (key.discovery === "jobs")
        await send({
          ...nativePage(
            failedJobs.map((job) =>
              view("outbox_jobs", job.id, job.version, { state: job.state, automation_job: job }),
            ),
          ),
          automation_queue_summary: {
            total: 42,
            pending: 0,
            running: 0,
            retry_wait: 0,
            succeeded: 38,
            failed: 4,
            cancelled: 0,
            retry_available: 4,
            ...(key.include_retry_fingerprint ? { retry_fingerprint: "b".repeat(64) } : {}),
            notifications_created: 38,
            followups_created: 0,
            email_delivery: "not_supported",
          },
        });
      else if (!key.discovery)
        await send(
          nativePage([
            view("automations", T.automation, 3, {
              current: {
                operation: "automation_save_v1",
                values: {
                  automation_id: T.automation,
                  scope: key.scope,
                  definition: {
                    name: run.automation_name,
                    segment_id: uid(701),
                    trigger: { kind: "student_inactive", offset_days: 14 },
                    action: {
                      kind: "send_reminder",
                      channel: "in_app",
                      template_key: "donem-duyurusu",
                    },
                    execution_center_ids: [I.center],
                    enabled: true,
                  },
                },
              },
            }),
          ]),
        );
    }
    if (op === "automation_save_v1") {
      retries.push(r);
      await send(nativeMutation(T.automation));
    }
  });
  return { ...fixture, retries };
}
