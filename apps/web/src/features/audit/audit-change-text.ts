import type { TFunction } from "i18next";
import type { AuditEffects, AuditView, ReportKind } from "@ftksaas/api-contracts";
import { formatMinorAmount } from "../../lib/money";
import { reportFileName } from "../reports/reports-presentation";
import { own, type Labels } from "./audit-labels";
import type { AuditText } from "./audit-text";

export type FieldChange = NonNullable<AuditView["diff"]>["changes"][number];
type Value = FieldChange["new_value"];

const instantPattern = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
/** Değeri kaynağın yazdığı ad veya serbest metin olan alanlar. Diğer metinler çevrilmesi gereken koddur. */
export const plainFields = new Set([
  "name",
  "display_name",
  "given_name",
  "family_name",
  "package",
  "document",
  "room",
  "venue",
  "instructor",
  "assistant",
  "offered_instructor",
  "person",
  "assignee",
  "merged_person",
  "discipline",
  "version_label",
  "location",
  "timezone",
  "local_start",
  "local_end",
  "primary_color",
  "secondary_color",
  "accent_color",
]);
/** Okuma sırası; adı burada olmayan alanlar kaynağın sırasıyla sona gelir. */
const leadingFields = [
  "person",
  "merged_person",
  "package",
  "document",
  "name",
  "change_kind",
  "policy_key",
  "discipline",
  "state",
  "starts_at",
  "ends_at",
  "start_date",
  "end_date",
  "starts_on",
  "ends_on",
  "freeze_start_date",
  "freeze_end_date",
  "valid_from",
  "valid_until",
  "period_starts_at",
  "period_ends_at",
];
const rank = ({ field }: FieldChange) => {
  const index = leadingFields.indexOf(field);
  return index < 0 ? leadingFields.length : index;
};

/** Kural değerleri "value.before_cutoff" gibi yolla gelir; adı ve biçimi son parçası belirler. */
const leafOf = (field: string) =>
  field.startsWith("value.") ? field.slice(field.lastIndexOf(".") + 1) : field;

export const isMoved = ({ old_value, new_value }: FieldChange) =>
  old_value !== null && new_value !== null && old_value !== new_value;
/** İlk değer veya kararın dokunmadığı değer. */
export const isStated = ({ old_value, new_value }: FieldChange) =>
  new_value !== null && (old_value === null || old_value === new_value);

/** Programın bitiş günü kaynakta dahil değildir; ekranda son geçerli gün yazar. */
const dayBefore = (value: string) =>
  new Date(Date.parse(`${value}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Alan adları ve değerler. Tanınmayan kod ekrana yazılmaz, yalnız bir bilginin değiştiği söylenir. */
export function auditChangeText(t: TFunction, text: AuditText) {
  const list = { returnObjects: true } as const;
  const fields: Labels<string> = t(($) => $.audit.fields, list);
  const states: Labels<string> = t(($) => $.audit.recordStates, list);
  const effectNames: Labels<string> = t(($) => $.audit.effects, list);
  const gates: Labels<string> = t(($) => $.documents.gates, list);
  const roles: Labels<string> = t(($) => $.workspace.roles, list);
  const values: Labels<Labels<string>> = {
    ...t(($) => $.audit.values, list),
    state: states,
    attendance_result: t(($) => $.audit.attendance, list),
    payment_method: t(($) => $.audit.methods, list),
    role: roles,
    duty: roles,
    required_for: gates,
    acceptance_context: gates,
    model: t(($) => $.studio.payModels, list),
    mode: t(($) => $.memberClasses.modes, list),
    trigger: t(($) => $.automation.triggers, list),
    plan: t(($) => $.settings.subscriptionPlans, list),
    plan_period: t(($) => $.settings.subscriptionPeriods, list),
    policy_key: t(($) => $.settings.nativePolicies.keys, list),
  };
  const permissions: Labels<string> = t(($) => $.settings.teamEditor.managerPermissions, list);
  const teamPermissions: Labels<Labels<string>> = t(($) => $.settings.teamNative.permissions, list);

  function permission(code: string) {
    const [group = "", name = ""] = code.split(".");
    return own(permissions, code) ?? own(own(teamPermissions, group) ?? {}, name);
  }

  function label({ field, label: detail }: FieldChange) {
    if (field === "permission") return detail && permission(detail);
    return own(fields, field) ?? own(fields, leafOf(field));
  }

  function weekday(day: string) {
    // 1 Ocak 2024 pazartesidir; kaynak haftayı 1 ile pazartesiden başlatır.
    return /^[1-7]$/.test(day)
      ? new Intl.DateTimeFormat("tr-TR", { weekday: "short", timeZone: "UTC" }).format(
          Date.UTC(2024, 0, Number(day)),
        )
      : undefined;
  }

  /** Listenin bir parçası bile bilinmiyorsa liste yazılmaz. */
  function each(value: string, show: (part: string) => string | undefined) {
    const parts = value.split(",").map((part) => show(part.trim()));
    return parts.every((part) => part !== undefined) ? parts.join(", ") : undefined;
  }

  function show(field: string, value: Value, currency: string | undefined): string | undefined {
    const leaf = leafOf(field);
    if (value === null) return undefined;
    if (typeof value === "boolean")
      return field === "permission"
        ? t(($) => (value ? $.audit.switchedOn : $.audit.switchedOff))
        : t(($) => (value ? $.audit.yes : $.audit.no));
    if (leaf.endsWith("_minor"))
      return each(String(value), (part) =>
        // Para birimi bilinmeyen tutar yanlış okunabilir.
        currency && /^-?\d+$/.test(part)
          ? formatMinorAmount(part, currency, { trimZeroFraction: true })
          : undefined,
      );
    if (leaf.endsWith("_bps"))
      return each(String(value), (part) =>
        /^\d+$/.test(part)
          ? new Intl.NumberFormat("tr-TR", {
              style: "percent",
              maximumFractionDigits: 2,
            }).format(Number(part) / 10_000)
          : undefined,
      );
    if (typeof value === "number") return value.toLocaleString("tr-TR");
    if (leaf === "weekdays") return each(value, weekday);
    if (instantPattern.test(value)) return text.date(value);
    if (datePattern.test(value) && field === "ends_on") return text.calendarDay(dayBefore(value));
    if (datePattern.test(value)) return text.calendarDay(value);
    if (leaf === "report_kind")
      return reportFileName({ detail: null, report_kind: value as ReportKind }, t);
    if (plainFields.has(field)) return value;
    const names =
      own(values, leaf) ?? (field.startsWith("value") ? own(values, "policy_effect") : {});
    const named = each(value, (part) => own(names ?? {}, part));
    // Planın kendi adı da kaynaktan gelebilir; ondalıklı sayı metin olarak döner.
    return named ?? (leaf === "plan" || /^-?\d+(?:\.\d+)?$/.test(value) ? value : undefined);
  }

  /** Tek değişikliğin satırı. Değeri gizlenen veya tanınmayan alan yalnız adıyla yazılır. */
  function line(change: FieldChange, currencies: { from?: string; to?: string }) {
    const name = label(change);
    if (!name) return t(($) => $.audit.fieldChanged, { label: t(($) => $.audit.otherInfo) });
    const from = show(change.field, change.old_value, currencies.from);
    const to = show(change.field, change.new_value, currencies.to);
    const unread =
      (change.old_value !== null && from === undefined) ||
      (change.new_value !== null && to === undefined);
    if (unread || (from === undefined && to === undefined))
      return t(($) => $.audit.fieldChanged, { label: name });
    const value =
      from === undefined || from === to
        ? to!
        : t(($) => $.audit.changed, {
            from,
            to:
              to ??
              (change.field === "permission"
                ? t(($) => $.audit.defaultValue)
                : t(($) => $.audit.none)),
          });
    return t(($) => $.audit.fieldValue, { label: name, value });
  }

  /** Para birimi değişmediyse kaynak onu listelemez; satırın kendi tutarından bilinir. */
  function currenciesOf(changes: FieldChange[], amount: AuditView["amount"]) {
    const change = changes.find(({ field }) => field === "currency" || field === "value.currency");
    const known = (value: Value | undefined) => (typeof value === "string" ? value : undefined);
    const to = known(change?.new_value) ?? amount?.currency;
    return { from: known(change?.old_value) ?? to, to };
  }

  return {
    lines(changes: FieldChange[], all: FieldChange[], amount: AuditView["amount"]) {
      const currencies = currenciesOf(all, amount);
      return [
        ...new Set(
          changes
            .toSorted((left, right) => rank(left) - rank(right))
            .map((change) => line(change, currencies)),
        ),
      ];
    },
    /** İşlemin dokunduğu kayıtların sayısı; sıfır olanlar ve kaydın kendi seansı yazılmaz. */
    effects(effects: AuditEffects | null | undefined) {
      const { members_notified: notified, ...others } = { ...effects };
      const counts = Object.entries<number | null | undefined>(others).flatMap(([key, count]) => {
        const name = own(effectNames, key);
        const itself = count === 1 && ["sessions_changed", "sessions_cancelled"].includes(key);
        return name && count && !itself
          ? [t(($) => $.audit.effectCount, { value: count.toLocaleString("tr-TR"), name })]
          : [];
      });
      return [
        ...(counts.length ? [t(($) => $.audit.effectsLine, { effects: counts.join(", ") })] : []),
        ...(notified ? [t(($) => $.audit.notified, { count: notified })] : []),
      ];
    },
  };
}
