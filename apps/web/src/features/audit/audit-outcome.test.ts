import { describe, expect, it } from "vitest";
import { i18n } from "../../i18n";
import { auditOutcome, sourceSchedule, untoldChanges } from "./audit-outcome";
import { auditText } from "./audit-text";

const t = i18n.getFixedT("tr");
const outcome = auditOutcome(t, auditText(t, "Europe/Istanbul", "2026-11-04T11:20:00Z"));
const change = (field: string, new_value: string | number) => ({
  field,
  old_value: null,
  new_value,
});

describe("audit outcome", () => {
  it("joins the result and the notified members, then the other effects", () => {
    expect(outcome.done("session_change_apply_v1", { members_notified: 12 }, true)).toBe(
      "Seans taşındı, 12 üyeye bildirim gitti.",
    );
    expect(
      outcome.done("session_cancel_apply_v1", { sessions_cancelled: 1, credits_returned: 2 }),
    ).toBe("Seans iptal edildi. 2 ders hakkı iade edildi.");
    expect(outcome.done("sale_apply_v1", null)).toBe("Satış kaydedildi.");
  });

  it("states a preview's effects and names no obstacle only when the source counted none", () => {
    const operation = "sale_change_preview_v1" as const;
    expect(outcome.planned({ operation, blockers: { count: 0, codes: [] } }, null)).toBe(
      "Engel yok.",
    );
    expect(outcome.planned({ operation }, null)).toBe("Onaylanana kadar işlem yapılmaz.");
    expect(
      outcome.planned(
        { operation: "program_preview_v1", blockers: { count: 1, codes: ["CAPACITY_FULL"] } },
        { sessions_created: 8 },
      ),
    ).toBe("8 seans oluşturulur.");
  });

  it("reads the weekly time and shows the last day that is still in force", () => {
    const diff = {
      changes: [
        change("weekdays", "1,3"),
        change("local_start", "14:30"),
        change("starts_on", "2026-12-17"),
        change("ends_on", "2027-01-01"),
        change("duration_minutes", 60),
        change("room", "Salon A"),
      ],
    };
    const schedule = sourceSchedule(diff)!;
    expect(outcome.weekly(schedule)).toBe("Pzt ve Çar 14:30");
    expect(outcome.span(schedule)).toBe("17 Ara ile 31 Ara arası, 60 dakika");
    expect(untoldChanges("program_apply_v1", diff, true)?.changes).toEqual([
      change("room", "Salon A"),
    ]);
    expect(sourceSchedule({ changes: [change("room", "Salon A")] })).toBeUndefined();
  });
});
