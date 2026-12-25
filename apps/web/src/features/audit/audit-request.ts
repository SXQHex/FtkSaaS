import type { AuditView } from "@ftksaas/api-contracts";
import { formatMinorAmount } from "../../lib/money";
import type { auditLabels } from "./audit-labels";
import type { AuditText } from "./audit-text";

type Field = NonNullable<AuditView["request_fields"]>[number];
const leafOf = (path: string) => path.slice(path.lastIndexOf(".") + 1);
const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("."), 0));

/** Denemenin isteğinde saklanan tutar, adet ve tarihler. Tek tutar kaydın konusunda, gerisi ayrıntıda yazar. */
export function requestText(
  fields: Field[],
  labels: ReturnType<typeof auditLabels>,
  text: AuditText,
) {
  const values = new Map(fields.map(({ path, value }) => [path, value]));
  /** Tutarın para birimi kendi nesnesinde, yoksa onu saran en yakın nesnededir. */
  function currencyOf(path: string) {
    for (let parent = parentOf(path); ; parent = parentOf(parent)) {
      const currency = values.get(parent ? `${parent}.currency` : "currency");
      if (currency || !parent) return currency;
    }
  }
  function show({ path, value }: Field) {
    const leaf = leafOf(path);
    if (leaf.endsWith("_minor")) {
      const currency = currencyOf(path);
      // Para birimi bilinmeyen tutar yanlış okunabilir.
      return currency && formatMinorAmount(value, currency, { trimZeroFraction: true });
    }
    if (/(?:^|_)date$/.test(leaf)) return text.calendarDay(value);
    if (/_at$/.test(leaf) || leaf === "until" || leaf === "requested_start")
      return text.date(value);
    return Number(value).toLocaleString("tr-TR");
  }
  const totals = fields.filter(
    ({ path }) => /^(?:amount|net)_minor$/.test(leafOf(path)) && !/\.\d+\./.test(path),
  );
  const total = totals.length === 1 ? totals[0] : undefined;
  const amount = total && show(total);
  const lines = fields.flatMap((field) => {
    const leaf = leafOf(field.path);
    if (leaf === "currency" || (amount && field === total)) return [];
    const value = show(field);
    return value ? [`${labels.requestField(leaf)}: ${value}`] : [];
  });
  return { amount, lines: [...new Set(lines)] };
}
