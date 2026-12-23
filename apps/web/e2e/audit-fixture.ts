import type { Page } from "@playwright/test";
import type { SuccessAccountGet } from "@ftksaas/api-contracts";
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
    T.refund,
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
    T.product,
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
    T.payment,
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
const done = (type: string, id: string) => ({
  expires_at: "2026-12-04T11:00:00Z",
  result_reference: { type, id },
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

const pastRecords = [
  record(
    3901,
    "2026-10-08T09:00:00Z",
    "Ayşe Y.",
    "credit_adjust_v1",
    "M06",
    "entitlement_accounts",
    uid(506),
    "8 derslik paket",
    uid(2101),
    {
      ...person("Onur Çelik"),
      reason: "Telafi",
      changes: [{ field: "remaining", old_value: 1, new_value: 2 }],
    },
  ),
  record(
    3902,
    "2026-10-08T08:00:00Z",
    "Ayşe Y.",
    "event_register_v1",
    "M13",
    "event_registrations",
    uid(520),
    "Tango Milonga Atölyesi",
    uid(2102),
    person("Derya Sönmez"),
  ),
  // Kaynağın adını vermediği konu, tablo adıyla doldurulmaz.
  record(
    3903,
    "2026-10-08T07:00:00Z",
    "Ayşe Y.",
    "student_activate_v1",
    "M03",
    "center_relationships",
    uid(521),
    undefined,
    uid(2103),
  ),
];

/** Merkezde başkalarının başlattığı işler. Kaynak konuyu ve yapanı verir, yürütme iznini vermez. */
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
const centerRows = [
  row(uid(3001), "2026-10-07T12:00:00Z", "preview", "session_cancel_preview_v1", "current", {
    expires_at: "2026-11-04T11:35:00Z",
    ...other("Mehmet K.", {
      subject: { type: "sessions", id: uid(3101) },
      subject_title: "Salsa orta",
      subject_context: { starts_at: "2026-11-06T15:00:00Z", ends_at: "2026-11-06T16:00:00Z" },
    }),
  }),
  row(uid(3002), "2026-10-07T11:00:00Z", "operation", "student_deactivate_v1", "result_expired", {
    ...other("Mehmet K.", {
      subject: { type: "center_relationships", id: uid(3102) },
      subject_title: "Derya Sönmez",
      subject_person_display: "Derya Sönmez",
      recorded_state: "succeeded",
    }),
  }),
  row(uid(3003), "2026-10-07T10:00:00Z", "job", "report_build_v1", "failed", {
    retry_mode: "report_export",
    ...other("Elif K.", {}),
  }),
  row(uid(3004), "2026-10-07T09:00:00Z", "job", "import_rows_process_v1", "failed", {
    file_name: "eylul-uyeleri.csv",
    ...other("Elif K.", {}),
  }),
  row(uid(3005), "2026-10-07T08:00:00Z", "operation", "role_assign_v1", "succeeded", {
    ...other("Eski Ad", {
      actor_state: "deleted",
      subject: { type: "role_assignments", id: uid(3105) },
      subject_title: "Merve Tan",
      subject_person_display: "Merve Tan",
      subject_context: { role: "staff" },
    }),
  }),
  row(uid(3006), "2026-10-07T07:00:00Z", "operation", "reservation_create_v1", "succeeded", {
    ...other("Elif K.", {
      subject: { type: "reservations", id: uid(3106) },
      subject_deleted: true,
    }),
  }),
];

const detail = (extra: object) =>
  other("Mehmet K.", { diff: null, amount: null, effects: null, reason: null, ...extra });
const change = (field: string, old_value: unknown, new_value: unknown) => ({
  field,
  old_value,
  new_value,
});
const detailedRows = [
  row(uid(3201), "2026-10-06T12:00:00Z", "operation", "sale_apply_v1", "succeeded", {
    ...detail({
      subject: { type: "sales", id: uid(3301) },
      subject_title: "8 derslik paket",
      subject_person_display: "Derya Sönmez",
      amount: { amount_minor: "180000", currency: "TRY", method: null },
      diff: {
        changes: [
          change("end_date", null, "2026-11-30"),
          change("package", null, "8 derslik paket"),
          change("start_date", null, "2026-10-01"),
        ],
      },
    }),
  }),
  row(uid(3202), "2026-10-06T11:00:00Z", "preview", "session_cancel_preview_v1", "expired", {
    expires_at: "2026-10-06T11:15:00Z",
    ...detail({
      subject: { type: "sessions", id: uid(3302) },
      subject_title: "Salsa orta",
      subject_context: { starts_at: "2026-11-06T15:00:00Z", ends_at: "2026-11-06T16:00:00Z" },
      diff: {
        changes: [
          change("state", "planned", "cancelled"),
          change("starts_at", "2026-11-06T15:00:00+00:00", "2026-11-06T15:00:00+00:00"),
          change("ends_at", "2026-11-06T16:00:00+00:00", "2026-11-06T16:00:00+00:00"),
        ],
      },
      effects: {
        sessions_cancelled: 1,
        reservations_cancelled: 12,
        credits_returned: 12,
        members_notified: 12,
      },
      reason: "Eğitmen hasta",
      blockers: { count: 0, codes: [] },
    }),
  }),
  row(uid(3203), "2026-10-06T10:00:00Z", "preview", "session_change_preview_v1", "current", {
    expires_at: "2026-11-04T11:35:00Z",
    ...detail({
      subject: { type: "sessions", id: uid(3303) },
      subject_title: "Bachata orta",
      subject_context: { starts_at: "2026-11-07T15:00:00Z", ends_at: "2026-11-07T16:00:00Z" },
      diff: {
        changes: [
          change("starts_at", "2026-11-07T15:00:00+00:00", "2026-11-07T16:00:00+00:00"),
          change("ends_at", "2026-11-07T16:00:00+00:00", "2026-11-07T17:00:00+00:00"),
        ],
      },
      effects: { sessions_changed: 1, members_notified: 3 },
      blockers: { count: 1, codes: ["RESOURCE_CONFLICT"] },
    }),
  }),
  row(uid(3204), "2026-10-06T09:00:00Z", "preview", "credit_adjust_v1", "applied", {
    ...detail({
      subject: { type: "entitlement_accounts", id: uid(3304) },
      subject_title: "8 derslik paket",
      subject_person_display: "Üye 1",
      diff: { changes: [change("remaining", 3, 5)] },
      blockers: { count: 3, codes: ["RESOURCE_CONFLICT", "CAPACITY_FULL", "FUTURE_BLOCKER"] },
      applied_operation_id: uid(3205),
    }),
  }),
  row(uid(3206), "2026-10-06T08:00:00Z", "operation", "person_update_v1", "succeeded", {
    ...detail({
      subject: { type: "people", id: uid(3306) },
      subject_title: "Üye 2",
      diff: {
        changes: [
          change("future_field", "future_old", "future_new"),
          change("person.contacts", null, null),
        ],
      },
    }),
  }),
  row(uid(3208), "2026-10-06T06:30:00Z", "operation", "person_update_v1", "succeeded", {
    ...detail({
      subject: { type: "people", id: uid(3306) },
      subject_title: "Üye 3",
      diff: { changes: [change("name", "Üye 3", "Üye 3 yeni")] },
    }),
  }),
  row(uid(3209), "2026-10-06T06:25:00Z", "preview", "credit_adjust_v1", "applied", {
    ...detail({
      subject: { type: "people", id: uid(3306) },
      subject_title: "Üye 3",
      applied_operation_id: uid(3208),
    }),
  }),
  row(uid(3207), "2026-10-06T07:00:00Z", "automation_run", "automation_run_v1", "partial", {
    progress_count: 5,
    total_count: 5,
    result_reference: { type: "automations", id: uid(3307) },
    automation_run: {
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
    },
  }),
];

/** Merkezdeki işlem türlerinin sonuçları. İlk satırın saati yalnız programın kendisindedir. */
const oldProgram = uid(3601);
const oldClass = uid(3602);
const mine = (extra: object) => ({ ...detail(extra), own: true, actor_display: "Ayşe Y." });
const salsaTime = { starts_at: "2026-11-06T15:00:00Z", ends_at: "2026-11-06T16:00:00Z" };
const bachataTime = { starts_at: "2026-11-07T15:00:00Z", ends_at: "2026-11-07T16:00:00Z" };
const outcomeRows = [
  row(uid(3501), "2026-10-05T12:00:00Z", "operation", "program_apply_v1", "succeeded", {
    ...mine({
      subject: { type: "program_versions", id: oldProgram },
      subject_title: "Arjantin tango teknik",
    }),
  }),
  row(uid(3502), "2026-10-05T11:50:00Z", "operation", "program_apply_v1", "succeeded", {
    ...mine({
      subject: { type: "program_versions", id: uid(3603) },
      subject_title: "Salsa orta",
      diff: {
        changes: [
          change("weekdays", null, "5"),
          change("local_start", null, "19:00"),
          change("duration_minutes", null, 90),
          change("starts_on", null, "2026-10-01"),
          change("ends_on", null, "2026-12-01"),
          change("instructor", null, "Elif Kara"),
          change("state", null, "active"),
        ],
      },
      effects: { sessions_created: 8 },
    }),
  }),
  row(uid(3503), "2026-10-05T11:40:00Z", "operation", "session_change_apply_v1", "succeeded", {
    ...mine({
      subject: { type: "sessions", id: uid(3604) },
      subject_title: "Bachata orta",
      subject_context: bachataTime,
      diff: {
        changes: [
          change("starts_at", "2026-11-07T15:00:00+00:00", "2026-11-07T16:00:00+00:00"),
          change("ends_at", "2026-11-07T16:00:00+00:00", "2026-11-07T17:00:00+00:00"),
        ],
      },
      effects: { sessions_changed: 1, members_notified: 9 },
    }),
  }),
  row(uid(3504), "2026-10-05T11:30:00Z", "preview", "session_change_preview_v1", "expired", {
    expires_at: "2026-10-05T11:45:00Z",
    ...mine({
      subject: { type: "sessions", id: uid(3605) },
      subject_title: "Salsa orta",
      subject_context: salsaTime,
      diff: {
        changes: [
          change("starts_at", "2026-11-06T15:00:00+00:00", "2026-11-06T16:00:00+00:00"),
          change("ends_at", "2026-11-06T16:00:00+00:00", "2026-11-06T17:00:00+00:00"),
        ],
      },
      effects: { sessions_changed: 1, members_notified: 12 },
      blockers: { count: 0, codes: [] },
    }),
  }),
  row(uid(3505), "2026-10-05T11:20:00Z", "operation", "session_cancel_apply_v1", "succeeded", {
    ...mine({
      subject: { type: "sessions", id: uid(3605) },
      subject_title: "Salsa orta",
      subject_context: salsaTime,
      diff: { changes: [change("state", "planned", "cancelled")] },
      effects: {
        sessions_cancelled: 1,
        reservations_cancelled: 12,
        credits_returned: 12,
        members_notified: 12,
      },
      reason: "Eğitmen hasta",
    }),
  }),
  row(uid(3506), "2026-10-05T11:10:00Z", "operation", "session_cancel_apply_v1", "succeeded", {
    ...mine({
      subject: { type: "sessions", id: uid(3605) },
      subject_title: "Salsa orta",
      subject_context: salsaTime,
      diff: { changes: [change("state", "planned", "cancelled")] },
    }),
  }),
  row(uid(3507), "2026-10-05T11:00:00Z", "operation", "sale_apply_v1", "succeeded", {
    ...mine({
      subject: { type: "sales", id: uid(3606) },
      subject_title: "8 derslik paket",
      subject_person_display: "Derya Sönmez",
      amount: { amount_minor: "150000", currency: "TRY", method: null },
    }),
  }),
  row(uid(3508), "2026-10-05T10:50:00Z", "operation", "sale_apply_v1", "succeeded", {
    ...mine({ subject: { type: "sales", id: uid(3607) }, subject_deleted: true }),
  }),
  row(uid(3509), "2026-10-05T10:40:00Z", "operation", "product_publish_v1", "succeeded", {
    ...mine({
      subject: { type: "product_drafts", id: uid(3608) },
      subject_title: "4 derslik paket",
      diff: { changes: [change("publication", null, "draft")] },
    }),
  }),
  row(uid(3510), "2026-10-05T10:30:00Z", "preview", "session_cancel_preview_v1", "current", {
    expires_at: "2026-11-04T11:35:00Z",
    ...mine({
      subject: { type: "sessions", id: uid(3604) },
      subject_title: "Bachata orta",
      subject_context: bachataTime,
      diff: { changes: [change("state", "planned", "cancelled")] },
      effects: { sessions_cancelled: 1, reservations_cancelled: 3, members_notified: 3 },
      blockers: { count: 0, codes: [] },
    }),
  }),
];

type DirectoryRow = { kind: string; operation: string; state: string; recorded_state?: unknown };
/** Satırın sayıldığı durum kartı; kaynağın kuralı. */
export function cardOf(item: DirectoryRow & { [field: string]: unknown }) {
  const { kind, state } = item;
  const outcome = (item.import_result as { outcome?: string } | undefined)?.outcome;
  if (
    (kind === "preview" && state === "current") ||
    (kind === "automation_run" && ["failed", "partial"].includes(state)) ||
    (kind === "job" &&
      (outcome === "partial" ||
        outcome === "not_applied" ||
        item.retry_mode === "report_export" ||
        (item.operation === "import_rows_process_v1" && state === "failed")))
  )
    return "attention";
  if (["pending", "running", "in_progress"].includes(state)) return "running";
  if (state === "retry_wait") return "retry";
  return state === "succeeded" || state === "applied" || item.recorded_state === "succeeded"
    ? "completed"
    : undefined;
}
/** Önizleme taşımayan tek adımlık yazma; kaynak bunu isteğinden bilir, satırda alan yoktur. */
const singleStep = row(
  uid(3401),
  "2026-11-04T11:10:00Z",
  "operation",
  "reservation_create_v1",
  "succeeded",
  {
    subject: { type: "reservations", id: uid(3402) },
    subject_title: "Salsa orta",
    subject_person_display: "Tek Adım",
  },
);
/** `tracked` kümesi: tek adımlık yazma ile işlemi okunan uygulanmış önizleme dönmez. */
function trackedRows<Row extends { id: string; [field: string]: unknown }>(rows: Row[]) {
  const ids = new Set(rows.map((item) => item.id));
  return rows.filter(
    (item) =>
      item.id !== singleStep.id &&
      !(typeof item.applied_operation_id === "string" && ids.has(item.applied_operation_id)),
  );
}
export function cardCounts(rows: (DirectoryRow & { [field: string]: unknown })[]) {
  const count = (card: string) => rows.filter((item) => cardOf(item) === card).length;
  return {
    attention: count("attention"),
    running: count("running"),
    retry: count("retry"),
    completed: count("completed"),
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
/** Üye ve aday dosyalarının tamamlanan aktarımları ile sonradan silinen paket sürümü. */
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
const importRows = [
  imported(3511, "students", 7),
  imported(3512, "crm_applications", 4),
  row(uid(3513), "2026-10-05T09:50:00Z", "operation", "product_publish_v1", "succeeded", {
    ...mine({ subject: { type: "product_versions", id: uid(3609) }, subject_deleted: true }),
  }),
];
/** Hedef çizimin satırları: aynı adlar, tutarlar ve saatlerle, yayımlanmış yanıt biçiminde. */
export async function mockAuditTarget(
  page: Page,
  options: {
    runs?: "forbidden" | "error";
    supplied?: boolean;
    importFile?: "removed";
    /** Sonucu artık saklanmayan ve yalnız denetim kaydından okunabilen işlemler. */
    past?: boolean;
    /** Merkezin başka kişilerince başlatılan işlemler. */
    others?: boolean;
    /** Ayrıntısını kendi satırında taşıyan işlemler. */
    detailed?: boolean;
    /** Merkezin sonuçlanmış ve süresi dolmuş işlemleri, türlerine göre. */
    outcomes?: boolean;
    /** Başka bir kişinin giriş ve güvenlik olayları. */
    staffSecurity?: boolean;
    /** Kaynak, başkasının başarısız içe aktarmasını yöneticiye açar. */
    rerunOthers?: boolean;
  } = {},
) {
  await page.clock.install({ time: auditNow });
  const expires_at = plus(auditNow, 15);
  const retries: unknown[] = [];
  const audited = [
    ...(options.supplied ? suppliedRecords : records),
    ...(options.past ? pastRecords : []),
    ...signIns,
    ...(options.staffSecurity ? staffSecurity : []),
  ];
  const operations = [
    singleStep,
    row(T.preview, "2026-11-04T11:09:00Z", "preview", "session_change_preview_v1", "current", {
      expires_at,
    }),
    options.supplied
      ? row(
          T.payment,
          "2026-11-03T15:20:00Z",
          "job",
          "instructor_payment_correct_v1",
          "retry_wait",
          {
            result_reference: { type: "instructor_payments", id: payment },
            safe_error_code: "SERVICE_UNAVAILABLE",
            next_attempt_at: "2026-11-04T11:35:00Z",
            attempts: 2,
            max_attempts: 3,
            retry_mode: "automatic",
          },
        )
      : row(
          T.payment,
          "2026-11-03T15:20:00Z",
          "operation",
          "instructor_payment_correct_v1",
          "succeeded",
          done("instructor_payments", payment),
        ),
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
      options.supplied ? "failed" : "succeeded",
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
  if (options.past)
    operations.push(
      ...pastRecords.map((item) =>
        row(item.operation_id!, item.created_at, "operation", item.action, "result_expired"),
      ),
    );
  if (options.others)
    operations.push(
      ...centerRows.map((item) =>
        options.rerunOthers && item.operation === "import_rows_process_v1"
          ? {
              ...item,
              can_retry: true,
              import_source: { ...importSource, file_name: "eylul-uyeleri.csv" },
            }
          : item,
      ),
    );
  if (options.detailed) operations.push(...detailedRows);
  if (options.outcomes) operations.push(...outcomeRows, ...importRows);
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
      await send({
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
    if (op === "tracking_directory_get_v1") {
      if (options.runs === "error" && r.kind === "automation_run")
        return fail("SERVICE_UNAVAILABLE");
      // Dizin, çalışmaları yalnız otomasyonu okuyabilen yöneticiye verir.
      const directory = options.runs
        ? operations
        : [
            ...operations,
            row(run.run_id, run.created_at, "automation_run", "automation_run_v1", run.state, {
              progress_count: run.succeeded_count + run.failed_count + run.cancelled_count,
              total_count: run.job_count,
              result_reference: { type: "automations", id: run.automation_id },
              automation_run: run,
            }),
          ];
      const tracked = trackedRows(directory);
      const cards = cardCounts(r.kind === "tracked" ? tracked : directory);
      const found = (r.kind === "tracked" ? tracked : directory).filter(
        (item) =>
          (!r.card || cardOf(item) === r.card) &&
          (!r.kind || r.kind === "all" || r.kind === "tracked" || item.kind === r.kind) &&
          (!r.state || item.state === r.state) &&
          (!r.query ||
            item.id === r.query ||
            item.operation === r.query ||
            (r.query_actions ?? []).some((name: string) => name === item.operation) ||
            // Kaynak konu, kişi ve yapan adıyla eşleştirir.
            ["subject_title", "subject_person_display", "actor_display"].some((field) => {
              const value = (item as Record<string, unknown>)[field];
              return (
                typeof value === "string" &&
                value.toLocaleLowerCase("tr").includes(r.query!.toLocaleLowerCase("tr"))
              );
            })),
      );
      await send({
        ...directoryPage(found, r),
        summary: {
          total: directory.length,
          previews: 1,
          operations: 3,
          jobs: 2,
          attention: 1,
          running: 1,
          retry: options.supplied ? 1 : 0,
          completed: options.supplied ? 1 : 3,
          automation_runs: options.runs ? 0 : 1,
          needs_attention: {
            total: options.runs ? 2 : 3,
            previews: 1,
            partial_imports: 1,
            report_retries: 0,
            automation_runs: options.runs ? 0 : 1,
          },
          cards,
        },
        as_of: auditNow,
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
    if (op === "preview_get_v1")
      await send({
        id: T.preview,
        token: "sentetik-onizleme",
        scope_hash: "sentetik",
        dependencies: { versions: [], policy_hashes: [], permission_hash: "sentetik" },
        effects: [],
        blockers: [],
        expires_at,
        notify_member_count: 12,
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
    if (op === "management_state_get_v1" && r.selector.operation === "class_save_v1")
      await send(
        nativePage([
          {
            operation: "class_save_v1",
            entity: { type: "classes", id: oldClass },
            exists: true,
            state: "active",
            versions: [{ entity: { type: "classes", id: oldClass }, version: 1 }],
            current: { operation: "class_save_v1", values: { class_id: oldClass } },
            as_of: auditNow,
          },
        ]),
      );
    if (op === "management_state_get_v1" && r.selector.operation === "program_preview_v1")
      await send(
        nativePage([
          {
            operation: "program_preview_v1",
            entity: { type: "program_versions", id: oldProgram },
            exists: true,
            state: "active",
            versions: [{ entity: { type: "program_versions", id: oldProgram }, version: 1 }],
            current: {
              operation: "program_preview_v1",
              values: {
                class_id: oldClass,
                program_id: oldProgram,
                timezone: "Europe/Istanbul",
                schedule: {
                  weekdays: [1, 3],
                  local_start: "14:30:00",
                  duration_minutes: 60,
                  starts_on: "2026-09-17",
                  ends_on: "2026-11-10",
                  assignments: [],
                  capacity: { total: 12 },
                },
              },
            },
            as_of: auditNow,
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
