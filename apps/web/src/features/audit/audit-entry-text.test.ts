import type { AuditView, AutomationRunSummary } from "@ftksaas/api-contracts";
import { describe, expect, it } from "vitest";
import { i18n } from "../../i18n";
import { auditEntryText } from "./audit-entry-text";
import { recordEntry } from "./audit-log";
import { auditText } from "./audit-text";

const t = i18n.getFixedT("tr");
const describeEntry = auditEntryText({
  t,
  text: auditText(t, "Europe/Istanbul", "2026-11-04T11:20:00Z"),
  subjects: new Map(),
});
const row: AuditView = {
  id: "019ab7b0-0000-7000-8000-00000000a1b2",
  action: "credit_adjust_v1",
  subject: { type: "entitlement_accounts", id: "019ab7b0-0000-7000-8000-000000000005" },
  actor_display: "Sentetik yönetici",
  created_at: "2026-11-03T12:30:00Z",
  reason: null,
  diff: null,
  module: "M06",
  result: "recorded",
  subject_title: "8 derslik paket",
  subject_person_display: "Sentetik üye",
};
type Change = NonNullable<AuditView["diff"]>["changes"][number];
const read = (change: Partial<AuditView>, changes: Change[] = []) =>
  describeEntry(recordEntry({ ...row, ...change, diff: { changes } }));

describe("audit entry text", () => {
  it("writes the balance when known and only the change when it is not", () => {
    const credit = { field: "credit_change", old_value: null, new_value: -2 };
    expect(read({}, [credit]).details).toEqual(["Hak değişimi: -2"]);
    const known = read({ reason: "Telafi" }, [
      credit,
      { field: "remaining", old_value: 3, new_value: 1 },
    ]);
    expect(known.details).toEqual(["Kalan ders: 3 → 1"]);
    expect(known.reason).toBe("Telafi");
    expect(known.subject).toBe("Sentetik üye · 8 derslik paket");
  });

  it("names every member when one correction changes several results", () => {
    const closure: Partial<AuditView> = {
      action: "attendance_correct_apply_v1",
      subject: { type: "attendance_closures", id: row.subject.id },
      subject_title: "Salsa orta",
      subject_person_display: null,
    };
    const change = (label: string): Change => ({
      field: "attendance_result",
      old_value: "no_show",
      new_value: "attended",
      label,
    });
    const one = read(closure, [change("Üye 1")]);
    expect(one.subject).toBe("Salsa orta · Üye 1");
    expect(one.details).toEqual(["Gelmedi → Geldi"]);
    const two = read(closure, [change("Üye 1"), change("Üye 2")]);
    expect(two.subject).toBe("Salsa orta");
    expect(two.details).toEqual(["Üye 1: Gelmedi → Geldi", "Üye 2: Gelmedi → Geldi"]);
  });

  it("keeps calendar days free of the time zone and does not claim an extension", () => {
    const freeze = read({ action: "freeze_apply_v1" }, [
      { field: "freeze_start_date", old_value: null, new_value: "2026-11-05" },
      { field: "freeze_end_date", old_value: null, new_value: "2027-01-10" },
      { field: "freeze_days", old_value: null, new_value: 66 },
    ]);
    expect(freeze.subject).toBe("Sentetik üye · 66 gün");
    expect(freeze.details).toEqual(["Başlangıç 5 Kas 2026, bitiş 10 Oca 2027"]);
  });

  it("separates a first price, an unchanged price and a new price", () => {
    const price = (old_value: string | null, new_value: string) =>
      read({ action: "product_publish_v1", subject_person_display: null }, [
        { field: "price_minor", old_value, new_value },
        { field: "currency", old_value: old_value && "TRY", new_value: "TRY" },
      ]).details;
    expect(price(null, "180000")).toEqual(["Fiyat ₺1.800"]);
    expect(price("180000", "180000")).toEqual(["Fiyat değişmedi: ₺1.800"]);
    expect(price("170000", "180000")).toEqual(["Fiyat ₺1.700 → ₺1.800 (yeni satışlar)"]);
  });

  it("presents an attempt as tried, with the reason the source gives", () => {
    const denied = read({ result: "rejected", error_code: "FORBIDDEN" });
    expect(denied.action).toBe("Hak düzeltmesi denendi");
    expect(denied.details).toEqual(["Bu işlem için yetkisi yok"]);
    const file = read({
      action: "import_preview_v1",
      result: "rejected",
      error_code: "VALIDATION_FAILED",
      failure_reason: "file_format",
    });
    expect(file.details).toEqual(["Dosyanın CSV yapısı bozuk"]);
  });

  it("adds the requested amount and dates of an attempt, never guessing a currency", () => {
    const attempt = (request_fields: AuditView["request_fields"]) =>
      read({
        action: "collection_record_v1",
        subject: { type: "people", id: row.subject.id },
        subject_title: "Sentetik üye",
        result: "rejected",
        error_code: "FORBIDDEN",
        request_fields,
      });
    const paid = attempt([
      { path: "amount_minor", value: "180000" },
      { path: "currency", value: "TRY" },
      { path: "occurred_at", value: "2026-11-04T08:10:00Z" },
    ]);
    expect(paid.subject).toBe("Sentetik üye · ₺1.800");
    expect(paid.details).toEqual(["Bu işlem için yetkisi yok", "İşlem zamanı: 4 Kas 2026 11:10"]);
    const nested = attempt([
      { path: "currency", value: "TRY" },
      { path: "lines.0.amount_minor", value: "5000" },
      { path: "lines.1.amount_minor", value: "7050" },
      { path: "terms.start_date", value: "2026-11-05" },
      { path: "terms.capacity", value: "12" },
    ]);
    expect(nested.subject).toBe("Sentetik üye");
    expect(nested.details).toEqual([
      "Bu işlem için yetkisi yok",
      "Tutar: ₺50",
      "Tutar: ₺70,50",
      "Başlangıç: 5 Kas 2026",
      "Kontenjan: 12",
    ]);
    const unknown = attempt([{ path: "offset_minor", value: "5000" }]);
    expect(unknown.details).toEqual(["Bu işlem için yetkisi yok"]);
    expect(attempt(null).subject).toBe("Sentetik üye");
  });

  it("names each changed field and translates its value", () => {
    const saved = read(
      {
        action: "event_save_v1",
        subject: { type: "events", id: row.subject.id },
        subject_title: "Tango atölyesi",
        subject_person_display: null,
      },
      [
        { field: "capacity", old_value: 20, new_value: 30 },
        { field: "capacity_maximum", old_value: 20, new_value: 30 },
        { field: "price_minor", old_value: "50000", new_value: "65000" },
        { field: "currency", old_value: "TRY", new_value: "TRY" },
        { field: "published", old_value: false, new_value: true },
        {
          field: "starts_at",
          old_value: "2026-11-06T15:00:00+00:00",
          new_value: "2026-11-06T16:00:00+00:00",
        },
        { field: "state", old_value: "draft", new_value: "published" },
      ],
    );
    // Başlangıcı değişen etkinlik, taşınmış seans değildir.
    expect(saved.action).toBe("Etkinlik kaydedildi");
    expect(saved.subject).toBe("Tango atölyesi");
    expect(saved.details).toEqual([
      "Durum: Taslak → Yayında",
      "Başlangıç: 6 Kas 2026 18:00 → 6 Kas 2026 19:00",
      "Kontenjan: 20 → 30",
      "Fiyat: ₺500 → ₺650",
      "Yayında: Hayır → Evet",
    ]);
  });

  it("never shows a raw code or a hidden value", () => {
    const secret = read({ action: "person_update_v1", subject: { type: "people", id: row.id } }, [
      { field: "person.contacts", old_value: null, new_value: null },
      { field: "future_field", old_value: "raw_old", new_value: "raw_new" },
      { field: "another_field", old_value: null, new_value: 7 },
      { field: "state", old_value: "active", new_value: "future_state" },
      // Para birimi bilinmeyen tutar yazılmaz.
      { field: "remaining_minor", old_value: "5000", new_value: "0" },
    ]);
    expect(secret.details).toEqual([
      "Durum değişti",
      "İletişim bilgisi değişti",
      "Diğer bilgiler değişti",
      "Kalan borç değişti",
    ]);
  });

  it("reads permissions, weekdays, rates and policy values in Turkish", () => {
    const lines = (changes: Change[]) => read({ action: "policy_publish_v1" }, changes).details;
    expect(
      lines([
        { field: "permission", old_value: null, new_value: true, label: "finance.read" },
        { field: "permission", old_value: true, new_value: null, label: "attendance.draft" },
        { field: "permission", old_value: null, new_value: true, label: "future.grant" },
      ]),
    ).toEqual([
      "Finansı görüntüleme: açık",
      "Yoklama taslağı: açık → varsayılan",
      "Diğer bilgiler değişti",
    ]);
    expect(
      lines([
        { field: "weekdays", old_value: "1,3", new_value: "2" },
        { field: "rate_bps", old_value: null, new_value: "4000, 1250" },
        { field: "value.after_cutoff", old_value: "release", new_value: "consume" },
        { field: "required_for", old_value: null, new_value: "attendance, sale" },
      ]),
    ).toEqual([
      "Günler: Pzt, Çar → Sal",
      "Oran: %40, %12,5",
      "Sınırdan sonra iptal: Hak iade edilir → Hak düşülür",
      "Zorunlu olduğu işlem: Yoklama, Satış",
    ]);
  });

  it("adds the amount, its method and what the operation touched", () => {
    const debt = read(
      {
        action: "debt_adjust_v1",
        subject: { type: "debt_adjustments", id: row.subject.id },
        subject_title: "Sentetik üye",
        amount: { amount_minor: "25000", currency: "TRY", method: null },
        reason: "İndirim",
      },
      [{ field: "remaining_minor", old_value: "100000", new_value: "75000" }],
    );
    expect(debt.subject).toBe("Sentetik üye · ₺250");
    expect(debt.details).toEqual(["Kalan borç: ₺1.000 → ₺750"]);
    expect(debt.reason).toBe("İndirim");
    const cancelled = read({
      action: "session_cancel_apply_v1",
      effects: { reservations_cancelled: 12, credits_returned: 11, members_notified: 0 },
    });
    expect(cancelled.details).toEqual(["Etki: 12 rezervasyon iptali, 11 iade edilen ders hakkı"]);
  });

  it("tells a moved session by its old and new time and by who was notified", () => {
    const moved = read(
      {
        action: "session_change_apply_v1",
        subject: { type: "sessions", id: row.subject.id },
        subject_title: "Bachata orta",
        subject_person_display: null,
        effects: { sessions_changed: 1, members_notified: 9 },
      },
      [
        {
          field: "starts_at",
          old_value: "2026-10-14T16:00:00Z",
          new_value: "2026-10-14T17:00:00Z",
        },
      ],
    );
    expect(moved.action).toBe("Seans taşındı");
    expect(moved.subject).toBe("Bachata orta · 14 Eki 2026 19:00 → 20:00");
    expect(moved.details).toEqual(["9 üyeye bildirim gitti"]);
  });

  it("names who a cancellation did not reach and why", () => {
    const cancelled = read({
      action: "session_cancel_apply_v1",
      subject: { type: "sessions", id: row.subject.id },
      subject_title: "Salsa orta",
      subject_person_display: null,
      effects: { sessions_cancelled: 1, members_notified: 9 },
      notification_dispatch: {
        kind: "session_cancelled",
        state: "partial",
        recipient_count: 9,
        in_app_count: 9,
        email_delivered_count: 5,
        email_pending_count: 0,
        email_failed_count: 2,
        email_off_count: 2,
        email_unavailable_count: 0,
        retryable_count: 1,
        failed_recipients: [
          {
            person_id: "019ab7b0-0000-7000-8000-000000000201",
            display_name: "Üye 1",
            reason: "EMAIL_TEMPORARILY_REJECTED",
            retryable: true,
          },
          {
            person_id: "019ab7b0-0000-7000-8000-000000000202",
            display_name: "Üye 2",
            reason: "EMAIL_ADDRESS_REJECTED",
            retryable: false,
          },
        ],
      },
    });
    expect(cancelled.details).toEqual([
      "9 üyeye bildirim gitti",
      "E-posta: 5 üyeye ulaştı, 2 üye kapatmış",
      "2 üyeye e-posta ulaşmadı: Üye 1 (geçici ret), Üye 2 (geçersiz adres)",
    ]);
  });

  it("separates a requested account deletion from a finished one", () => {
    const deletion = (action: AuditView["action"], new_value: string) =>
      read({ action, subject: { type: "people", id: row.subject.id }, subject_title: "Üye 1" }, [
        { field: "deletion_state", old_value: null, new_value },
      ]);
    expect(deletion("account_delete_apply_v1", "requested")).toMatchObject({
      action: "Hesap silme istendi",
      details: [],
    });
    expect(deletion("privacy_execute_v1", "completed")).toMatchObject({
      action: "Hesap silindi",
      details: [],
    });
  });

  it("gathers a whole class's results by result", () => {
    const mark = (label: string, new_value: string): Change => ({
      field: "attendance_result",
      old_value: null,
      new_value,
      label,
    });
    expect(
      read({ action: "attendance_mark_v1" }, [
        mark("Üye 1", "attended"),
        mark("Üye 2", "no_show"),
        mark("Üye 3", "attended"),
        mark("Üye 4", "attended"),
      ]).details,
    ).toEqual(["Geldi: Üye 1, Üye 3, Üye 4", "Gelmedi: Üye 2"]);
  });

  it("warns about a new country and leaves an unknown device empty", () => {
    expect(read({}).device).toBeUndefined();
    expect(read({ actor_display: "System" }).device).toBe("Sistem işi");
    const abroad = read({
      actor_session: {
        device: null,
        label: null,
        started_at: null,
        active: false,
        location: {
          country: "DE",
          city: "Berlin",
          asn: null,
          provider: null,
          country_changed: true,
        },
      },
    });
    expect(abroad.device).toBe("Berlin, Almanya (yaklaşık)");
    expect(abroad.details).toEqual([
      "Oturum, hesabın önceki girişinden farklı bir ülkeden açıldı.",
    ]);
  });

  it.each([
    ["in_progress", 12, 0, "Toplu bildirim başlatıldı", "recorded", []],
    ["succeeded", 42, 0, "Toplu bildirim gönderildi", "recorded", ["42 gönderildi."]],
    [
      "partial",
      38,
      4,
      "Toplu bildirim gönderildi",
      "failed",
      ["38 gönderildi. 4 alıcıya iletilemedi"],
    ],
    [
      "cancelled",
      3,
      0,
      "Toplu bildirim başlatıldı",
      "recorded",
      ["Çalışma iptal edildi. 3 gönderildi."],
    ],
  ] as const)(
    "keeps one entry for a run, without its running counts: %s",
    (state, succeeded_count, failed_count, action, result, details) => {
      const run: AutomationRunSummary = {
        run_id: "019ab7b0-0000-7000-8000-000000000101",
        automation_id: "019ab7b0-0000-7000-8000-000000000102",
        automation_name: "Yeni dönem duyurusu",
        automation_version: 3,
        initiator_kind: "manual",
        initiator_person_id: "019ab7b0-0000-7000-8000-000000000103",
        initiator_display_name: "Sentetik yönetici",
        center_id: "019ab7b0-0000-7000-8000-000000000104",
        created_at: "2026-11-03T15:22:00Z",
        state,
        target_count: 42,
        job_count: 42,
        succeeded_count,
        failed_count,
        cancelled_count: 0,
        in_progress_count: 0,
        retry_available_count: 0,
        email_accepted_count: 0,
        email_delivered_count: 0,
        action_kind: "send_reminder",
      };
      const entries = [
        recordEntry({
          ...row,
          id: run.run_id,
          action: "automation_run_v1",
          subject: { type: "automations", id: run.automation_id },
          automation_run: run,
        }),
      ];
      expect(entries.map((entry) => entry.result)).toEqual([result]);
      const describeRun = auditEntryText({
        t,
        text: auditText(t, "Europe/Istanbul", "2026-11-04T11:20:00Z"),
        subjects: new Map(),
      });
      expect(entries.map(describeRun)).toMatchObject([
        { action, subject: "Yeni dönem duyurusu · 42 alıcı", actor: "Sentetik yönetici", details },
      ]);
    },
  );

  it.each([
    ["complete", 42, 0, 0, "recorded", "Üyeler içe aktarıldı", ["42 aktarıldı, 0 atlandı"]],
    ["partial", 38, 4, 0, "recorded", "Üyeler içe aktarıldı", ["38 aktarıldı, 4 atlandı"]],
    [
      "partial",
      38,
      2,
      2,
      "failed",
      "Üyeler içe aktarıldı",
      ["38 aktarıldı, 2 atlandı, 2 aktarılamadı"],
    ],
    ["not_applied", 0, 3, 0, "failed", "Üyeler içe aktarılamadı", ["0 aktarıldı, 3 atlandı"]],
    [null, 0, 0, 0, "recorded", "İçe aktarma başlatıldı", []],
  ] as const)(
    "tells what an import came to: %s, %i, %i, %i",
    (job_result, rows_applied, rows_skipped, rows_failed, result, action, details) => {
      const entry = recordEntry({
        ...row,
        action: "import_apply_v1",
        subject: { type: "import_jobs", id: "019ab7b0-0000-7000-8000-000000000105" },
        job_result,
        effects: job_result && { rows_applied, rows_skipped, rows_failed },
      });
      expect(entry.result).toBe(result);
      expect(describeEntry(entry)).toMatchObject({ action, details });
    },
  );

  it("keeps an export on its starting row and adds only a failure", () => {
    const exported = (job_result: AuditView["job_result"], contains_personal_data: boolean) =>
      recordEntry({ ...row, action: "report_export_start_v1", job_result, contains_personal_data });
    expect(exported("complete", true).result).toBe("recorded");
    expect(exported("failed", false).result).toBe("failed");
    expect(describeEntry(exported("complete", true))).toMatchObject({
      action: "Rapor dışa aktarma başlatıldı",
      details: ["Kişisel veri içerir"],
    });
    expect(describeEntry(exported(null, false)).details).toEqual([]);
    expect(describeEntry(exported("failed", false)).details).toEqual(["Dosya hazırlanamadı"]);
  });

  it("names a member's own name change and a calendar link without repeating itself", () => {
    const renamed = read({ action: "account_profile_update_v1" }, [
      { field: "display_name", old_value: "Üye Eski", new_value: "Üye Yeni" },
      { field: "family_name", old_value: "Eski", new_value: "Yeni" },
    ]);
    expect(renamed).toMatchObject({ action: "Ad değişti", details: ["Üye Eski → Üye Yeni"] });
    expect(
      read({ action: "account_profile_update_v1" }, [
        { field: "family_name", old_value: "Eski", new_value: "Yeni" },
      ]).details,
    ).toEqual(["Soyad: Eski → Yeni"]);
    expect(
      read({ action: "calendar_link_revoke_v1" }, [
        { field: "state", old_value: "active", new_value: "revoked" },
      ]),
    ).toMatchObject({ action: "Takvim bağlantısı iptal edildi", details: [] });
  });
});
