import type { Page } from "@playwright/test";
import type {
  AccountDeletionSummary,
  NotificationDispatchSummary,
  OrganizationDeletionSummary,
  SuccessAccountGet,
  TrackingReportFile,
} from "@ftksaas/api-contracts";
import * as validators from "@ftksaas/api-contracts/validators";
import { mockCompletion, nativeMutation, nativePage, uid } from "./pro-completion-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

/** Hedef çizimin saati: 4 Kasım 2026 14:20, Europe/Istanbul. */
export const auditNow = "2026-11-04T11:20:00Z";
const plus = (value: string, minutes: number) =>
  new Date(Date.parse(value) + minutes * 60_000).toISOString();

/** Kaynağın varsayılanı eskiden yeniyedir; sıralama, aralık ve imleç kaynağın kurallarıyla uygulanır. */
export function directoryPage<Row extends { created_at: string }>(
  rows: Row[],
  request: {
    interval?: { starts_at: string; ends_at: string };
    page: { cursor?: string | null; limit?: number; sort?: string };
  },
  limit = request.page.limit ?? 200,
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
  if (request.page.sort === "created_at_desc") inside.reverse();
  const start = Number(request.page.cursor ?? 0);
  return {
    items: inside.slice(start, start + limit),
    next_cursor: inside.length > start + limit ? String(start + limit) : null,
    total_count: inside.length,
  };
}

export const auditTarget = {
  session: uid(80),
  dispatch: uid(2041),
  run: uid(2040),
  retriedReport: uid(2039),
  importJob: uid(2038),
  report: uid(2037),
  auditExport: uid(2036),
  automation: uid(700),
} as const;
const T = auditTarget;

const chrome =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const istanbul = {
  country: "TR",
  city: "İstanbul",
  asn: 9121,
  provider: "Sentetik Sağlayıcı",
  country_changed: false,
};
type FieldChange = { field: string; old_value: unknown; new_value: unknown; label?: string };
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
  details: { changes?: FieldChange[]; [field: string]: unknown } = {},
) => ({
  id: uid(id),
  action,
  subject: { type, id: subject },
  actor_display,
  created_at,
  reason: null,
  diff: { changes: [{ field: "version", old_value: null, new_value: 2 }] },
  module,
  result: "recorded",
  operation_id: operation,
  ...(title ? { subject_title: title } : {}),
  subject_person_display: null,
  operation_state: operation ? "succeeded" : null,
  actor_session: {
    device: chrome,
    label: null,
    started_at: plus(created_at, -30),
    active: true,
    location: istanbul,
  },
  record_code: uid(id).replaceAll("-", "").slice(-8).toUpperCase(),
  settings_sections: null,
  error_code: null,
  failure_reason: null,
  tracking_items: [] as { kind: string; id: string }[],
  ...details,
  ...(details.changes ? { changes: undefined, diff: { changes: details.changes } } : {}),
});
const person = (name: string) => ({ subject_person_display: name });
const collection = uid(501),
  payment = uid(502),
  sale = uid(503),
  role = uid(504);
const records = [
  record(
    4135,
    "2026-11-04T10:58:00Z",
    "Ayşe Y.",
    "collection_record_v1",
    "M07",
    "cash_movements",
    collection,
    "Burak Kaya",
    null,
    person("Burak Kaya"),
  ),
  record(
    4057,
    "2026-11-04T09:40:00Z",
    "Ayşe Y.",
    "attendance_correct_apply_v1",
    "M05",
    "sessions",
    uid(81),
    "Salsa orta",
    null,
    {
      reason: "Yanlış işaretlendi",
      changes: [
        {
          field: "attendance_result",
          old_value: "no_show",
          new_value: "attended",
          label: "Derya Sönmez",
        },
      ],
    },
  ),
  record(
    4896,
    "2026-11-04T07:02:00Z",
    "Mehmet K.",
    "role_assign_v1",
    "M02",
    "role_assignments",
    role,
    "Merve Tan",
    null,
    person("Merve Tan"),
  ),
  record(
    4816,
    "2026-11-03T13:05:00Z",
    "Ayşe Y.",
    "document_version_publish_v1",
    "M14",
    "document_versions",
    uid(505),
    "Sağlık ve sorumluluk beyanı",
    null,
    {},
  ),
  record(
    4781,
    "2026-11-03T12:30:00Z",
    "Ayşe Y.",
    "credit_adjust_v1",
    "M06",
    "entitlement_accounts",
    uid(506),
    "8 derslik paket",
    null,
    {
      ...person("Onur Çelik"),
      reason: "Telafi",
      changes: [
        { field: "credit_change", old_value: null, new_value: 1 },
        { field: "remaining", old_value: 1, new_value: 2 },
      ],
    },
  ),
  record(
    4592,
    "2026-11-02T16:44:00Z",
    "Ayşe Y.",
    "sale_refund_apply_v1",
    "M07",
    "sales",
    sale,
    "8 derslik paket",
    uid(2035),
    person("Mert Aydın"),
  ),
  record(
    4258,
    "2026-11-02T11:10:00Z",
    "Ayşe Y.",
    "freeze_apply_v1",
    "M06",
    "freezes",
    uid(507),
    "8 derslik paket",
    null,
    {
      ...person("Nehir Gür"),
      changes: [
        { field: "freeze_start_date", old_value: null, new_value: "2026-11-05" },
        { field: "freeze_end_date", old_value: null, new_value: "2026-11-10" },
        { field: "freeze_days", old_value: null, new_value: 5 },
      ],
    },
  ),
  record(
    4532,
    "2026-11-01T06:30:00Z",
    "Ayşe Y.",
    "product_publish_v1",
    "M06",
    "product_versions",
    uid(508),
    "12 derslik paket",
    uid(2034),
    {
      changes: [
        { field: "price_minor", old_value: "170000", new_value: "180000" },
        { field: "currency", old_value: "TRY", new_value: "TRY" },
      ],
    },
  ),
  record(
    4116,
    "2026-10-30T14:20:00Z",
    "Ayşe Y.",
    "instructor_payment_correct_v1",
    "M08",
    "instructor_payments",
    payment,
    "Ceren Bulut",
    uid(2033),
    person("Ceren Bulut"),
  ),
  record(
    4521,
    "2026-10-27T10:00:00Z",
    "Ayşe Y.",
    "event_publish_v1",
    "M13",
    "events",
    uid(509),
    "Tango Milonga Atölyesi",
  ),
  record(
    4689,
    "2026-10-21T07:15:00Z",
    "Mehmet K.",
    "student_deactivate_v1",
    "M03",
    "people",
    uid(510),
    "Aylin Polat",
    null,
    { ...person("Aylin Polat"), reason: "Taşındı" },
  ),
  record(
    4086,
    "2026-10-12T13:48:00Z",
    "Ayşe Y.",
    "session_change_apply_v1",
    "M04",
    "sessions",
    uid(82),
    "Bachata orta",
    null,
    {},
  ),
  ...Array.from({ length: 6 }, (_, index) =>
    record(
      3000 + index,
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
const run = {
  run_id: T.run,
  automation_id: T.automation,
  automation_name: "Yeni dönem duyurusu",
  automation_version: 3,
  initiator_kind: "automation",
  initiator_person_id: null,
  initiator_display_name: null,
  center_id: I.center,
  created_at: "2026-11-03T15:22:00Z",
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
  action_kind: "send_reminder",
  failure_reasons: [{ code: "EMAIL_REJECTED", count: 4 }],
};
/** Kaynak, otomasyon çalışmasını kayıtlarla aynı listede ve İşlemler'deki satırıyla verir. */
const runRecord = {
  ...record(
    2040,
    run.created_at,
    "System",
    "automation_run_v1",
    "M17",
    "automations",
    T.automation,
    run.automation_name,
  ),
  diff: null,
  actor_session: null,
  automation_run: run,
  tracking_items: [{ kind: "automation_run", id: T.run }],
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
  created_at: "2026-11-03T15:22:00Z",
  automation_id: T.automation,
  automation_version: 3,
  automation_name: run.automation_name,
  configuration_creator_person_id: I.self,
  initiator_kind: "automation",
  initiator_person_id: null,
  run_id: T.run,
}));
/** Kişilerin girişleri ve güvenlik olayları; kaynak bunları merkezin kayıtlarıyla birlikte verir. */
const accountEvent = (
  id: number,
  created_at: string,
  name: string,
  action: string,
  device: string | null,
  extra: object = {},
) => ({
  ...record(id, created_at, name, action, "SECURITY", "people", uid(id + 5000), name),
  diff: null,
  actor_session: device
    ? { device, label: null, started_at: created_at, active: false, location: istanbul }
    : null,
  affected_session_count: null,
  ...extra,
});
const signIns = [
  accountEvent(
    4034,
    "2026-11-04T09:20:00Z",
    "Ayşe Y.",
    "signed_in",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
  ),
  accountEvent(4786, "2026-11-04T05:12:00Z", "Ayşe Y.", "signed_in", chrome),
];
/** Merkezde çalışan başka bir kişinin olayları. */
const staffSecurity = [
  accountEvent(4801, "2026-11-04T10:40:00Z", "Elif K.", "signed_in", chrome),
  accountEvent(4802, "2026-11-04T10:41:00Z", "Elif K.", "other_sessions_revoked", chrome, {
    affected_session_count: 3,
  }),
  accountEvent(4803, "2026-11-04T10:42:00Z", "Elif K.", "totp_disabled", null),
];
const documentVersion = {
  version_id: uid(505),
  version: 2,
  version_label: "2",
  published_at: "2026-11-03T13:05:00Z",
  effective_at: "2026-11-03T13:05:00Z",
  requirements: null,
};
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

/** Hedefin başarısız, reddedilmiş ve taşınmış satırları. */
const supplied: Record<string, object> = {
  [uid(4592)]: { operation_state: "failed" },
  [uid(4116)]: { operation_state: "failed" },
  [uid(4086)]: {
    diff: {
      changes: [
        {
          field: "starts_at",
          old_value: "2026-10-14T16:00:00Z",
          new_value: "2026-10-14T17:00:00Z",
        },
        { field: "ends_at", old_value: "2026-10-14T17:00:00Z", new_value: "2026-10-14T18:00:00Z" },
      ],
    },
  },
};
const suppliedRecords = [
  ...records.slice(0, -2).map((item) => ({ ...item, ...supplied[item.id] })),
  record(
    4969,
    "2026-11-04T08:15:00Z",
    "Elif K.",
    "instructor_payment_record_v1",
    "M08",
    "people",
    uid(514),
    "Elif Kara",
    null,
    {
      ...person("Elif Kara"),
      diff: null,
      result: "rejected",
      error_code: "FORBIDDEN",
      request_fields: [
        { path: "amount_minor", value: "180000" },
        { path: "currency", value: "TRY" },
        { path: "occurred_at", value: "2026-11-04T08:10:00Z" },
      ],
    },
  ),
  record(
    4911,
    "2026-11-03T14:40:00Z",
    "Ayşe Y.",
    "settings_update_v1",
    "M01",
    "accounts",
    I.self,
    undefined,
    null,
    { settings_sections: ["M14"] },
  ),
];

/** Merkezde başkalarının başlattığı işler. Kaynak konuyu ve yapanı verir, dosyayı ve düğmeyi vermez. */
const other = (name: string, extra: object) => ({
  own: false,
  scope: "center",
  subject: null,
  subject_title: null,
  subject_person_display: null,
  subject_deleted: false,
  subject_context: null,
  actor_display: name,
  actor_state: "active",
  audit_event_id: null,
  can_apply: false,
  can_retry: false,
  ...extra,
});
const mine = (extra: object) => ({ ...other("Ayşe Y.", extra), own: true });

const dispatchSummary = (
  kind: NotificationDispatchSummary["kind"],
  state: NotificationDispatchSummary["state"],
  counts: { recipients: number; delivered?: number; pending?: number; off?: number },
  failed: [name: string, reason: Failure["reason"], retryable: boolean][] = [],
): NotificationDispatchSummary => ({
  kind,
  state,
  recipient_count: counts.recipients,
  in_app_count: counts.recipients,
  email_delivered_count: counts.delivered ?? 0,
  email_pending_count: counts.pending ?? 0,
  email_failed_count: failed.length,
  email_off_count: counts.off ?? 0,
  email_unavailable_count: 0,
  retryable_count: failed.filter(([, , retryable]) => retryable).length,
  failed_recipients: failed.map(([display_name, reason, retryable], index) => ({
    person_id: uid(740 + index),
    display_name,
    reason,
    retryable,
  })),
});
type Failure = NotificationDispatchSummary["failed_recipients"][number];
const dispatchActions = {
  session_cancelled: "session_cancel_apply_v1",
  session_changed: "session_change_apply_v1",
  event_cancelled: "event_cancel_apply_v1",
} as const;
const dispatchRow = (
  id: string,
  created_at: string,
  summary: NotificationDispatchSummary,
  extra: object,
) =>
  row(id, created_at, "notification_dispatch", dispatchActions[summary.kind], summary.state, {
    progress_count: summary.recipient_count - summary.email_pending_count,
    total_count: summary.recipient_count,
    ...extra,
    can_retry: summary.retryable_count > 0,
    notification_dispatch: summary,
  });
const salsa = {
  subject: { type: "sessions", id: T.session },
  subject_title: "Salsa orta",
  subject_context: { starts_at: "2026-11-06T16:00:00Z", ends_at: "2026-11-06T17:00:00Z" },
};
const moveDispatch = dispatchSummary(
  "session_changed",
  "partial",
  { recipients: 12, delivered: 9, off: 1 },
  [
    ["Ada Örnek", "EMAIL_TEMPORARILY_REJECTED", true],
    ["Can Örnek", "EMAIL_ADDRESS_REJECTED", false],
  ],
);
/** Bildirimi süren seans değişikliğinin kaydı: gerekçesi, sonucu ve İşlemler'deki satırı. */
const movedRecord = record(
  4070,
  "2026-11-04T11:09:00Z",
  "Ayşe Y.",
  "session_change_apply_v1",
  "M04",
  "sessions",
  T.session,
  "Salsa orta",
  uid(2141),
  {
    reason: "Salon bakımda",
    changes: [
      { field: "starts_at", old_value: "2026-11-06T15:00:00Z", new_value: "2026-11-06T16:00:00Z" },
      { field: "ends_at", old_value: "2026-11-06T16:00:00Z", new_value: "2026-11-06T17:00:00Z" },
    ],
    notification_dispatch: moveDispatch,
    tracking_items: [{ kind: "notification_dispatch", id: T.dispatch }],
  },
);

const file = (
  report_kind: TrackingReportFile["report_kind"],
  extra: Partial<TrackingReportFile> = {},
): TrackingReportFile => ({
  report_kind,
  detail: null,
  interval: null,
  currency: null,
  ready_at: null,
  expires_at: null,
  deleted_at: null,
  filename: null,
  exported_rows: null,
  skipped_rows: null,
  ...extra,
});
const ready = (filename: string) => ({
  ready_at: "2026-11-02T09:01:00Z",
  expires_at: "2026-11-09T09:01:00Z",
  filename,
});
const lastMonth = { starts_at: "2026-10-05T21:00:00Z", ends_at: auditNow };
const exportRow = (
  id: string,
  created_at: string,
  kind: "audit_export" | "organization_export",
  state: string,
  report_file: TrackingReportFile,
  extra: object = {},
) =>
  row(
    id,
    created_at,
    kind,
    kind === "audit_export" ? "audit_center_export_v1" : "organization_export_start_v1",
    state,
    { ...mine({}), report_file, attempts: 1, max_attempts: 3, ...extra },
  );

const centerRows = [
  dispatchRow(
    uid(3001),
    "2026-10-07T12:00:00Z",
    dispatchSummary("event_cancelled", "succeeded", { recipients: 9, delivered: 7, off: 2 }),
    other("Mehmet K.", {
      subject: { type: "events", id: uid(3101) },
      subject_title: "Tango Milonga Atölyesi",
      subject_context: { starts_at: "2026-10-12T17:00:00Z", ends_at: "2026-10-12T19:00:00Z" },
    }),
  ),
  exportRow(
    uid(3002),
    "2026-10-07T11:00:00Z",
    "audit_export",
    "succeeded",
    file("audit_log", { ...ready("audit.csv"), interval: lastMonth }),
    other("Mehmet K.", {}),
  ),
  row(uid(3003), "2026-10-07T10:00:00Z", "job", "report_build_v1", "failed", {
    retry_mode: "report_export",
    ...other("Elif K.", {}),
  }),
  row(uid(3004), "2026-10-07T09:00:00Z", "job", "import_rows_process_v1", "failed", {
    file_name: "eylul-uyeleri.csv",
    ...other("Elif K.", {}),
  }),
  dispatchRow(
    uid(3005),
    "2026-10-07T08:00:00Z",
    dispatchSummary("session_cancelled", "succeeded", { recipients: 3, delivered: 3 }),
    other("Eski Ad", { ...salsa, actor_state: "deleted" }),
  ),
  // Platform işi: yönetici izler, vazgeçiremez ve yeniden başlatamaz.
  row(
    uid(3006),
    "2026-10-07T07:00:00Z",
    "account_deletion",
    "account_delete_apply_v1",
    "withdrawal_period",
    {
      ...other("Derya Sönmez", {
        subject: { type: "people", id: uid(3106) },
        subject_title: "Derya Sönmez",
        subject_person_display: "Derya Sönmez",
      }),
      account_deletion: {
        state: "withdrawal_period",
        requested_at: "2026-10-07T07:00:00Z",
        cancellable_until: "2026-11-06T07:00:00Z",
        next_attempt_at: null,
        reason: null,
        completed_at: null,
        support_reference: "00AA00BB00CC",
        person_id: uid(3106),
      } satisfies AccountDeletionSummary,
    },
  ),
];

const accountDeletion = (
  id: number,
  created_at: string,
  name: string,
  summary: Partial<AccountDeletionSummary> & Pick<AccountDeletionSummary, "state">,
) =>
  row(uid(id), created_at, "account_deletion", "account_delete_apply_v1", summary.state, {
    ...other(name, {
      subject: { type: "people", id: uid(id + 100) },
      subject_title: name,
      subject_person_display: name,
    }),
    next_attempt_at: summary.next_attempt_at ?? null,
    safe_error_code: summary.reason ?? null,
    account_deletion: {
      requested_at: created_at,
      cancellable_until: null,
      next_attempt_at: null,
      reason: null,
      completed_at: null,
      support_reference: "00AA00BB00CC",
      person_id: uid(id + 100),
      ...summary,
    } satisfies AccountDeletionSummary,
  });
const organizationDeletion = {
  state: "stuck",
  requested_at: "2026-10-06T09:00:00Z",
  next_attempt_at: null,
  reason: "RETENTION_HOLD",
  completed_at: null,
  support_reference: "00DD00EE00FF",
  steps: [
    { step: "database", state: "completed" },
    { step: "storage", state: "completed" },
    { step: "exports", state: "stuck" },
    { step: "backups", state: "pending" },
  ],
} satisfies OrganizationDeletionSummary;
const followupRun = {
  ...run,
  run_id: uid(3207),
  automation_id: uid(3307),
  automation_name: "Pasif üye takibi",
  created_at: "2026-10-06T07:00:00Z",
  target_count: 5,
  job_count: 5,
  succeeded_count: 3,
  failed_count: 2,
  retry_available_count: 0,
  email_accepted_count: 0,
  email_delivered_count: 0,
  action_kind: "create_followup",
  failure_reasons: [
    { code: "NOT_FOUND", count: 1 },
    { code: "FORBIDDEN", count: 1 },
  ],
};
/** İşlemler'e giren her iş türü, sürerken, takılınca ve bitince. */
const everyRow = [
  accountDeletion(3201, "2026-10-06T12:00:00Z", "Üye 1", { state: "running" }),
  accountDeletion(3202, "2026-10-06T11:00:00Z", "Üye 2", {
    state: "retry_wait",
    next_attempt_at: "2026-11-04T11:35:00Z",
  }),
  accountDeletion(3203, "2026-10-06T10:30:00Z", "Üye 3", {
    state: "stuck",
    reason: "ERASURE_ATTEMPTS_EXHAUSTED",
  }),
  accountDeletion(3204, "2026-10-06T10:00:00Z", "Üye 4", {
    state: "completed",
    completed_at: "2026-10-20T10:00:00Z",
  }),
  accountDeletion(3205, "2026-10-06T09:30:00Z", "Üye 5", { state: "cancelled" }),
  row(
    uid(3206),
    "2026-10-06T09:00:00Z",
    "organization_deletion",
    "organization_delete_apply_v1",
    "stuck",
    {
      ...mine({
        scope: "organization",
        subject: { type: "organizations", id: I.org },
        subject_title: "Ritim Stüdyo",
      }),
      progress_count: 2,
      total_count: 4,
      safe_error_code: "RETENTION_HOLD",
      organization_deletion: organizationDeletion,
    },
  ),
  row(uid(3207), followupRun.created_at, "automation_run", "automation_run_v1", "partial", {
    progress_count: 5,
    total_count: 5,
    result_reference: { type: "automations", id: uid(3307) },
    automation_run: followupRun,
  }),
  exportRow(
    uid(3208),
    "2026-10-06T06:30:00Z",
    "organization_export",
    "succeeded",
    file("organization_data", ready("organization.zip")),
    { scope: "organization" },
  ),
  exportRow(uid(3209), "2026-10-06T06:20:00Z", "audit_export", "failed", file("audit_log"), {
    safe_error_code: "PLAN_LIMIT_REACHED",
  }),
  dispatchRow(
    uid(3210),
    "2026-10-06T06:10:00Z",
    dispatchSummary("session_cancelled", "failed", { recipients: 2 }, [
      ["Ada Örnek", "SERVICE_UNAVAILABLE", true],
      ["Can Örnek", "SERVICE_UNAVAILABLE", true],
    ]),
    mine({ ...salsa, reason: "Eğitmen hasta" }),
  ),
  dispatchRow(
    uid(3211),
    "2026-10-06T06:00:00Z",
    dispatchSummary("session_changed", "running", { recipients: 8, delivered: 5, pending: 3 }),
    mine(salsa),
  ),
];

type DirectoryRow = {
  kind: string;
  id: string;
  operation: string;
  state: string;
  retry_mode?: string;
  import_result?: { outcome: string };
  notification_dispatch?: NotificationDispatchSummary;
  [field: string]: unknown;
};
/** Satırın sayıldığı durum kartı; kaynağın kuralı. */
export function cardOf({ kind, operation, state, retry_mode, import_result }: DirectoryRow) {
  if (
    state === "stuck" ||
    state === "partial" ||
    (["automation_run", "notification_dispatch"].includes(kind) && state === "failed") ||
    retry_mode === "report_export" ||
    (operation === "import_rows_process_v1" && state === "failed") ||
    import_result?.outcome === "partial" ||
    import_result?.outcome === "not_applied"
  )
    return "attention";
  if (["pending", "running", "in_progress", "withdrawal_period"].includes(state)) return "running";
  if (state === "retry_wait") return "retry";
  return state === "succeeded" || state === "completed" ? "completed" : undefined;
}
export function cardCounts(rows: DirectoryRow[]) {
  const count = (card: string) => rows.filter((item) => cardOf(item) === card).length;
  return {
    attention: count("attention"),
    running: count("running"),
    retry: count("retry"),
    completed: count("completed"),
  };
}
/** Bir listenin yanıtı; sayılar bütün satırlardan, sayfa istenen türden ve karttan gelir. */
export function trackingPage(
  rows: (DirectoryRow & { created_at: string })[],
  request: Parameters<typeof directoryPage>[1] & {
    kind?: string;
    card?: string;
    query?: string | null;
    query_actions?: readonly string[];
  },
  limit?: number,
) {
  const query = request.query?.toLocaleLowerCase("tr");
  const found = rows.filter(
    (item) =>
      (!request.card || cardOf(item) === request.card) &&
      (!request.kind || ["all", "tracked", item.kind].includes(request.kind)) &&
      (!query ||
        item.id === query ||
        request.query_actions?.includes(item.operation) ||
        // Kaynak konu, kişi ve yapan adıyla eşleştirir.
        ["subject_title", "subject_person_display", "actor_display"].some((field) => {
          const value = item[field];
          return typeof value === "string" && value.toLocaleLowerCase("tr").includes(query);
        })),
  );
  const cards = cardCounts(rows);
  return {
    ...directoryPage(found, request, limit),
    summary: {
      total: rows.length,
      previews: 0,
      operations: 0,
      jobs: rows.filter(({ kind }) => kind === "job").length,
      automation_runs: rows.filter(({ kind }) => kind === "automation_run").length,
      ...cards,
      cards,
    },
    as_of: auditNow,
  };
}

const importJob = uid(531);
export const importSource = {
  file_id: uid(530),
  file_name: "uyeler-ornek.csv",
  mapping: {
    kind: "students",
    delimiter: ";",
    columns: [
      { source_column: "no", target: "source_key" },
      { source_column: "ad", target: "display_name" },
    ],
  },
  source_namespace: "eski-sistem",
  rerun_available: true,
};
/** Üye ve aday dosyalarının tamamlanan aktarımları. */
const imported = (id: number, kind: string, rows: number) =>
  row(uid(id), "2026-10-05T10:00:00Z", "job", "import_rows_process_v1", "succeeded", {
    file_name: `${kind}.csv`,
    import_source: { ...importSource, mapping: { ...importSource.mapping, kind } },
    import_result: {
      outcome: "complete",
      total_rows: rows,
      applied_rows: rows,
      replayed_rows: 0,
      skipped_rows: 0,
      failed_rows: 0,
      unprocessed_rows: 0,
    },
  });
const importRows = [imported(3511, "students", 7), imported(3512, "crm_applications", 4)];

/** Hedef çizimin satırları: aynı adlar, tutarlar ve saatlerle, yayımlanmış yanıt biçiminde. */
export async function mockAuditTarget(
  page: Page,
  options: {
    /** Planında otomasyon olmayan merkez. */
    runs?: "forbidden";
    supplied?: boolean;
    importFile?: "removed";
    /** Merkezin başka kişilerince başlatılan işlemler. */
    others?: boolean;
    /** İşlemler'e giren bütün iş türleri ve durumları. */
    every?: boolean;
    /** Tamamlanan üye ve aday içe aktarmaları. */
    imports?: boolean;
    /** Bildirimi İşlemler'de süren seans değişikliğinin kaydı. */
    moved?: boolean;
    /** Kaynağın dışa aktarmayı başlatmayı reddettiği kod. */
    exportRefusal?: string;
    /** Başka bir kişinin giriş ve güvenlik olayları. */
    staffSecurity?: boolean;
    /** Kaynak, başkasının başarısız içe aktarmasını yöneticiye açar. */
    rerunOthers?: boolean;
  } = {},
) {
  await page.clock.install({ time: auditNow });
  const retries: unknown[] = [];
  const audited = [
    ...(options.supplied ? suppliedRecords : records),
    ...(options.runs ? [] : [runRecord]),
    ...(options.moved ? [movedRecord] : []),
    ...signIns,
    ...(options.staffSecurity ? staffSecurity : []),
  ];
  const operations: (DirectoryRow & { created_at: string })[] = [
    dispatchRow(T.dispatch, "2026-11-04T11:09:00Z", moveDispatch, mine(salsa)),
    ...(options.runs
      ? []
      : [
          row(T.run, run.created_at, "automation_run", "automation_run_v1", run.state, {
            progress_count: run.succeeded_count + run.failed_count,
            total_count: run.job_count,
            result_reference: { type: "automations", id: run.automation_id },
            automation_run: run,
          }),
        ]),
    ...(options.supplied
      ? [
          row(T.retriedReport, "2026-11-03T15:20:00Z", "job", "report_build_v1", "retry_wait", {
            safe_error_code: "SERVICE_UNAVAILABLE",
            next_attempt_at: "2026-11-04T11:35:00Z",
            attempts: 2,
            max_attempts: 3,
            retry_mode: "automatic",
            report_file: file("session_metrics", { interval: lastMonth }),
          }),
        ]
      : []),
    row(T.importJob, "2026-11-03T15:18:00Z", "job", "import_rows_process_v1", "failed", {
      safe_error_code: "TEMPORARY_FAILURE",
      failure_reason: "timeout",
      attempts: 3,
      max_attempts: 3,
      file_name: "uyeler-ornek.csv",
      import_source: { ...importSource, rerun_available: options.importFile !== "removed" },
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
    row(T.report, "2026-11-03T15:16:00Z", "job", "report_build_v1", "running", {
      progress_count: 55,
      total_count: 100,
      report_file: file("instructor_balances", {
        interval: { starts_at: "2026-10-31T21:00:00Z", ends_at: auditNow },
      }),
    }),
    exportRow(
      T.auditExport,
      "2026-11-02T09:00:00Z",
      "audit_export",
      "succeeded",
      file("audit_log", { ...ready(`audit-${T.auditExport}.csv`), interval: lastMonth }),
    ),
    ...(options.others
      ? centerRows.map((item) =>
          options.rerunOthers && item.operation === "import_rows_process_v1"
            ? {
                ...item,
                can_retry: true,
                import_source: { ...importSource, file_name: "eylul-uyeleri.csv" },
              }
            : item,
        )
      : []),
    ...(options.every ? everyRow : []),
    ...(options.imports ? importRows : []),
  ];
  /** Başlayan dışa aktarma kendi satırıyla listeye girer. */
  const start = (kind: "audit_export" | "organization_export", report: TrackingReportFile) => {
    const id = uid(9000 + operations.length);
    operations.unshift(exportRow(id, auditNow, kind, "pending", report, { attempts: 0 }));
    return id;
  };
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
    // Yayımlanmış yanıt biçimine uymayan örnek satır testi yanlış yerden geçirir.
    const valid = async (name: keyof typeof validators, data: object) => {
      if (!validators[name](JSON.parse(JSON.stringify({ ok: true, data, trace_id: uid(990) }))))
        throw Error(
          `${name}: ${JSON.stringify((validators[name] as { errors?: unknown }).errors)}`,
        );
      await send(data);
    };
    if (op === "audit_list_v1") {
      const outcome = r.outcome ?? "recorded";
      const text = (value: string | null) =>
        (value ?? "").toLocaleLowerCase("tr").includes((r.query ?? "").toLocaleLowerCase("tr"));
      const named = audited.filter(
        (item) =>
          (outcome === "all" || item.result === outcome) &&
          (!r.module || item.module === r.module) &&
          (!r.query ||
            item.subject.id === r.query ||
            text(item.subject_title ?? null) ||
            text(item.subject_person_display) ||
            text(item.actor_display) ||
            (r.query_actions ?? []).some((name: string) => name === item.action) ||
            (/^#[0-9a-f]{4,32}$/i.test(r.query) &&
              item.record_code.endsWith(r.query.slice(1).toUpperCase()))),
      );
      await valid("success_audit_list_v1", {
        ...directoryPage(named, r),
        retention: { recorded: "until_organization_erasure", attempt_days: 90 },
        as_of: auditNow,
      });
    }
    if (op === "import_preview_v1") await send({ job_id: importJob });
    if (op === "job_status_get_v1" && r.job_id === importJob)
      await send({
        id: importJob,
        state: "pending",
        progress_count: 0,
        total_count: null,
        safe_error_code: null,
        result_reference: null,
      });
    if (op === "tracking_directory_get_v1")
      await valid("success_tracking_directory_get_v1", trackingPage(operations, r));
    if (op === "audit_center_export_v1") {
      if (options.exportRefusal) return fail(options.exportRefusal);
      await send({ job_id: start("audit_export", file("audit_log", { interval: r.interval })) });
    }
    if (op === "report_export_start_v1") {
      const failed = operations.find(({ id }) => id === r.retry_job_id);
      if (failed?.kind === "audit_export" || failed?.kind === "organization_export")
        await send({ job_id: start(failed.kind, failed.report_file as TrackingReportFile) });
    }
    if (op === "report_file_get_v1")
      await send({
        file_id: uid(541),
        download_path: "/functions/v1/backend-v1/report_file_get_v1?download=csv",
        expires_at: "2099-01-01T00:00:00Z",
      });
    if (op === "notification_dispatch_retry_v1") {
      const index = operations.findIndex(({ id }) => id === r.dispatch_id);
      const found = operations[index];
      const summary = found?.notification_dispatch;
      if (!found || !summary) return fail("NOT_FOUND");
      const queued = summary.retryable_count;
      const left = summary.failed_recipients.filter(({ retryable }) => !retryable);
      operations[index] = {
        ...found,
        state: "running",
        can_retry: false,
        progress_count: summary.recipient_count - queued,
        notification_dispatch: {
          ...summary,
          state: "running",
          email_pending_count: queued,
          email_failed_count: left.length,
          retryable_count: 0,
          failed_recipients: left,
        },
      };
      await valid("success_notification_dispatch_retry_v1", {
        operation_id: uid(542),
        dispatch_id: found.id,
        queued_count: queued,
      });
    }
    if (op === "account_get_v1")
      await send({
        id: "019a7b00-0000-7000-8000-000000000002",
        state: "active",
        display_name: "Ayşe Y.",
        photo: null,
        identity: {
          given_name: "Ayşe",
          family_name: "Y.",
          unverified_phone: null,
          email: "fixture@example.invalid",
          phone: null,
          pending_email: null,
          pending_phone: null,
          email_verified_at: "2026-11-01T06:00:00Z",
          phone_verified_at: null,
        },
      } satisfies SuccessAccountGet["data"]);
    if (op === "document_directory_get_v1")
      await send({
        view: "documents",
        items:
          r.scope === "center"
            ? [
                {
                  key: "saglik-beyani",
                  kind: "document",
                  document_id: uid(515),
                  file_id: null,
                  name: "Sağlık ve sorumluluk beyanı",
                  created_at: "2026-09-01T09:00:00Z",
                  expires_at: null,
                  state: "published",
                  scope: "center",
                  read_only: false,
                  latest_version: documentVersion,
                  version_count: 2,
                  required_members: 0,
                  pending_members: 0,
                  acceptance_records: null,
                },
              ]
            : [],
        as_of: auditNow,
        next_cursor: null,
        history_available: false,
        summary: {
          published_documents: 1,
          unpublished_files: 0,
          pending_members: 0,
          total_members: 0,
          last_publication: documentVersion.published_at,
          acceptance_records: 0,
        },
      });
    if (op === "products_management_list_v1")
      await send({
        view: "products",
        items: [
          {
            id: uid(516),
            version: 4,
            created_at: "2026-08-01T09:00:00Z",
            state: "active",
            name: "12 derslik paket",
            version_id: uid(508),
            version_number: 3,
            terms: {
              name: "12 derslik paket",
              kind: "credit",
              booking_mode: "flexible",
              credits: 12,
              price_minor: "180000",
              currency: "TRY",
              freeze: { enabled: false, extends_validity: false },
              refund: { method: "none" },
              scopes: [{ scope_kind: "center_all_disciplines", center_id: I.center }],
            },
            active_right_holders: 0,
          },
        ],
        next_cursor: null,
        as_of: auditNow,
        totals: {
          on_sale: 1,
          closed: 0,
          archived: 0,
          active_right_holders: 0,
          last_30_days: [],
        },
      });
    if (op === "session_get_v1") {
      const found = sessions.find((item) => item.id === r.session_id);
      await (found ? send(found) : fail("NOT_FOUND"));
    }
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
      if (key.discovery === "jobs")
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
  await page.route("**/functions/v1/backend-v1/report_file_get_v1?download=csv", (route) => {
    const { center_id } = route.request().postDataJSON() as { center_id: string | null };
    return route.fulfill({
      status: 200,
      contentType: center_id ? "text/csv; charset=utf-8" : "application/zip",
      body: center_id ? "id,action\r\nsentetik,person_update_v1\r\n" : "PK",
    });
  });
  return { ...fixture, retries };
}
