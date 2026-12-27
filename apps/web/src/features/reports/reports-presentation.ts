import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type { TFunction } from "i18next";
import type { Interval, ReportTotal, ReportRow, TrackingReportFile } from "@ftksaas/api-contracts";
import { formatMinorAmount } from "../../lib/money";
import { reportRowKey } from "./reports-read";
import { formatFinanceDirectoryAmount as money } from "../finance/finance-directory";
import type { ReportChartPoint } from "../../components/report-graphics";
export function reportMoney(totals: ReportTotal[], metric: string, compact = false) {
  const amounts = new Map<string, bigint>();
  for (const row of totals)
    if (row.group_key?.startsWith(metric) && row.currency && row.amount_minor != null)
      amounts.set(row.currency, (amounts.get(row.currency) ?? 0n) + BigInt(row.amount_minor));
  return [...amounts]
    .map(([currency, value]) => (compact ? money : formatMinorAmount)(value.toString(), currency))
    .join(" · ");
}
export function reportCount(totals: ReportTotal[], metric: string) {
  return totals
    .filter((row) => row.group_key?.startsWith(metric))
    .reduce((sum, row) => sum + BigInt(row.count), 0n)
    .toLocaleString("tr-TR");
}
export function reportRatio(value: number | null | undefined, unknown: string) {
  return value == null
    ? unknown
    : new Intl.NumberFormat("tr-TR", { style: "percent", maximumFractionDigits: 0 }).format(
        value / 10000,
      );
}
export function salesPoints(
  rows: ReportRow[],
  kind: "week" | "product",
  t: TFunction,
): ReportChartPoint[] {
  const maxima = new Map<string, bigint>();
  for (const row of rows) {
    if (!row.currency || row.amount_minor == null) continue;
    const value = BigInt(row.amount_minor);
    if (value > (maxima.get(row.currency) ?? 0n)) maxima.set(row.currency, value);
  }
  return rows.map((row) => {
    const currency = row.currency ?? "";
    const amount = BigInt(row.amount_minor ?? 0);
    const max = maxima.get(currency) ?? 0n;
    const label =
      kind === "week"
        ? row.period_start
          ? shortDate(row.period_start)
          : "–"
        : row.group_key === "event_registrations"
          ? t(($) => $.reports.events)
          : (row.product_name ?? t(($) => $.reports.unallocated));
    return {
      id: reportRowKey(row),
      event: row.group_key === "event_registrations",
      label: maxima.size > 1 ? `${label} · ${currency}` : label,
      value: max > 0n ? Number((amount * 10000n) / max) / 100 : 0,
      currency,
      amount,
      count: row.count,
      display: currency && row.amount_minor != null ? money(String(amount), currency) : "–",
    };
  });
}
export function shortDate(date: string) {
  return createDisplayDateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(new Date(date + "T00:00:00Z"));
}
export function reportDates(
  anchor: string,
  timezone: string,
  from: string | undefined,
  to: string | undefined,
) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date(anchor));
  const start = new Date(today + "T00:00:00Z");
  start.setUTCDate(0);
  start.setUTCDate(1);
  const first = from ?? start.toISOString().slice(0, 10);
  const last = to ?? today;
  const days = (Date.parse(last) - Date.parse(first)) / 86400000 + 1;
  const error =
    !first || !last || !Number.isFinite(days)
      ? "bothDates"
      : days < 1
        ? "reversedDates"
        : last > today
          ? "futureDate"
          : days > 366
            ? "tooLong"
            : undefined;
  return { first, last, today, days, error } as const;
}

export function reportFilePeriod(interval: Interval, timeZone: string) {
  const day = createDisplayDateTimeFormat("tr-TR", { timeZone, dateStyle: "short" });
  return (
    day.format(new Date(interval.starts_at)) +
    " - " +
    day.format(new Date(Date.parse(interval.ends_at) - 1))
  );
}
export function reportFileName(
  meta: Pick<TrackingReportFile, "detail" | "report_kind">,
  t: TFunction,
) {
  switch (meta.detail) {
    case "sales_occupancy":
      return t(($) => $.reports.reportKinds.summary);
    case "weekly_sales":
      return t(($) => $.reports.sourceNames.weeks);
    case "attendance":
      return t(($) => $.reports.attendance);
    case "instructors":
      return t(($) => $.reports.columns.revenueShare);
    case "debtors":
      return t(($) => $.reports.reportKinds.debtors);
  }
  switch (meta.report_kind) {
    case "sales":
      return t(($) => $.reports.basicSales);
    case "session_metrics":
      return t(($) => $.reports.lessonOccupancy);
    case "collections_debts":
      return t(($) => $.reports.reportKinds.collections);
    case "instructor_balances":
      return t(($) => $.reports.reportKinds.earnings);
    case "crm_conversion":
      return t(($) => $.reports.reportKinds.crm);
    case "audit_log":
      return t(($) => $.audit.records);
    case "organization_data":
      return t(($) => $.audit.organizationData);
    default:
      return t(($) => $.reports.exportTitle);
  }
}
