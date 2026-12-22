import type { AuditView } from "@ftksaas/api-contracts";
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
  facts: { kinds: new Map(), reasons: new Map() },
  self: "Sentetik hesap",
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
    expect(known.details).toEqual(["Kalan ders: 3 → 1 · Gerekçe: Telafi"]);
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
    expect(freeze.details).toEqual(["Başlangıç 5 Kas, bitiş 10 Oca 2027"]);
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
    expect(paid.details).toEqual(["Bu işlem için yetkisi yok", "İşlem zamanı: 4 Kas 11:10"]);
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
      "Başlangıç: 5 Kas",
      "Kontenjan: 12",
    ]);
    const unknown = attempt([{ path: "offset_minor", value: "5000" }]);
    expect(unknown.details).toEqual(["Bu işlem için yetkisi yok"]);
    expect(attempt(null).subject).toBe("Sentetik üye");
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
});
