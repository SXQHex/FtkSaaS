import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type {
  ReportRow,
  ReportTotal,
  FinanceDirectoryTotal,
  ReportView,
} from "@ftksaas/api-contracts";
import { formatFinanceDirectoryAmount as money } from "../finance/finance-directory";
import type { TFunction } from "i18next";
import { reportRowKey } from "./reports-read";
import { reportRatio } from "./reports-presentation";

export function collectionRates(totals: FinanceDirectoryTotal[]) {
  return totals
    .map((row) => {
      const paid = BigInt(row.collections_minor);
      const total = paid + BigInt(row.debt_minor);
      const ratio = total > 0n ? `%${(paid * 100n + total / 2n) / total}` : "–";
      return totals.length > 1 ? `${row.currency} ${ratio}` : ratio;
    })
    .join(" · ");
}

export function debtorRows(view: ReportView, t: TFunction, timezone: string) {
  const paymentDate = createDisplayDateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: timezone,
  });
  return view.rows.items.map((row) => ({
    id: reportRowKey(row),
    cells: [
      row.display_name ?? "–",
      [
        row.credits != null && (!row.timed_count || row.credits > 0)
          ? t(($) => $.reports.availableCredits, { count: row.credits })
          : null,
        row.timed_count ? t(($) => $.reports.activeTimed, { count: row.timed_count }) : null,
      ]
        .filter(Boolean)
        .join(" · ") || "–",
      row.last_payment_at ? paymentDate.format(new Date(row.last_payment_at)) : "–",
      row.currency && row.amount_minor != null ? money(row.amount_minor, row.currency) : "–",
    ],
  }));
}

export function revenueRows(view: ReportView, t: TFunction) {
  return view.rows.items.map((row) => ({
    id: reportRowKey(row),
    cells: [
      row.group_key === "unallocated"
        ? t(($) => $.reports.unassignedRevenue)
        : row.group_key === "unpriced"
          ? t(($) => $.reports.unpricedRevenue)
          : (row.display_name ?? "–"),
      row.session_count ?? "–",
      row.count ?? "–",
      row.currency && row.amount_minor != null ? money(row.amount_minor, row.currency) : "–",
    ],
  }));
}

export function weeklySales(view: ReportView) {
  const weeks = new Map<string, ReportRow>();
  for (const row of view.rows.items) {
    if (!row.period_start || !row.currency || row.amount_minor == null) continue;
    const key = JSON.stringify([row.period_start, row.currency]);
    const old = weeks.get(key);
    weeks.set(key, {
      ...row,
      group_key: "weekly",
      amount_minor: String(BigInt(old?.amount_minor ?? 0) + BigInt(row.amount_minor)),
    });
  }
  return [...weeks.values()].sort((a, b) => a.period_start!.localeCompare(b.period_start!));
}
export function eventSales(totals: ReportTotal[]): ReportRow[] {
  return totals
    .filter((row) => row.group_key === "event_registrations" && row.count > 0)
    .map((row) => ({ ...row, group_key: "event_registrations" }));
}

export function groupedLessons(data: ReportView, detail?: ReportView) {
  const attendance = new Map(
    detail?.rows.items
      .filter((row) => row.session_id && row.group_key === "attendance")
      .map((row) => [row.session_id, row]),
  );
  const occupancyRows = data.rows.items.filter((row) => row.group_key === "occupancy");
  // Only closed sessions carry lesson identifiers in WF10. Resolve the whole
  // period before grouping, regardless of which session was returned first.
  const identities = new Map<string, Set<string>>();
  const lessonsBySession = occupancyRows.map((row) => {
    const closed = attendance.get(row.session_id);
    const titleKey = JSON.stringify([row.center_id, row.session_name]);
    const classId = row.class_id ?? closed?.class_id;
    const disciplineId = row.discipline_id ?? closed?.discipline_id;
    const identity = classId
      ? "class:" + classId
      : disciplineId
        ? "discipline:" + disciplineId
        : undefined;
    if (identity && row.session_name) {
      const candidates = identities.get(titleKey) ?? new Set<string>();
      candidates.add(identity);
      identities.set(titleKey, candidates);
    }
    return { row, titleKey, identity };
  });
  const lessons = Map.groupBy(lessonsBySession, ({ identity, titleKey, row }) => {
    if (identity) return identity;
    if (!row.session_name) return reportRowKey(row);
    const candidates = identities.get(titleKey);
    // A shared title cannot disambiguate two distinct classes.
    return candidates?.size === 1 ? [...candidates][0]! : titleKey;
  });
  return [...lessons]
    .map(([id, sessions]) => {
      const occupancy = sessions.map(({ row }) => row);
      const available = occupancy.filter((row) => row.basis_count);
      const capacity = available.reduce((sum, row) => sum + BigInt(row.basis_count!), 0n);
      const reserved = available.reduce((sum, row) => sum + BigInt(row.count ?? 0), 0n);
      const ratio = capacity ? Number((reserved * 10000n) / capacity) : undefined;
      let present = 0n,
        booked = 0n;
      for (const row of occupancy) {
        const closed = attendance.get(row.session_id);
        if (closed?.basis_count && closed.count != null) {
          present += BigInt(closed.count);
          booked += BigInt(closed.basis_count);
        }
      }
      return {
        id,
        ratio,
        cells: [
          occupancy[0]!.session_name ?? "–",
          occupancy.length,
          reportRatio(ratio, "–"),
          reportRatio(booked ? Number((present * 10000n) / booked) : undefined, "–"),
        ],
      };
    })
    .sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1));
}
export function instructorRows(data: ReportView) {
  return [...Map.groupBy(data.rows.items, (row) => row.person_id)].map(([id, rows]) => {
    const sessions = rows.find((row) => row.group_key === "closed_sessions")?.count;
    const amount = (key: string) =>
      rows
        .filter(
          (row) =>
            (row.group_key === key ||
              (key === "instructor_remaining" && row.group_key === "instructor_overpaid")) &&
            row.currency &&
            row.amount_minor != null &&
            (key !== "instructor_remaining" || row.amount_minor !== "0"),
        )
        .map((row) =>
          money(
            row.group_key === "instructor_overpaid"
              ? String(-BigInt(row.amount_minor!))
              : row.amount_minor!,
            row.currency!,
          ),
        )
        .join(" · ") || "–";
    return {
      id: id ?? "–",
      cells: [
        rows[0]!.display_name ?? "–",
        sessions ?? "–",
        amount("earning_accrual"),
        amount("instructor_paid"),
        amount("instructor_remaining"),
      ],
    };
  });
}
export function earningAverage(data: ReportView) {
  const count = data.totals.find((row) => row.group_key === "closed_sessions")?.count;
  const earned = data.totals.filter(
    (row) => row.group_key === "earning_accrual" && row.currency && row.amount_minor != null,
  );
  if (!count || earned.length !== 1) return "–";
  const row = earned[0]!;
  const unit = row.currency === "TRY" ? 100n : 1n;
  const divisor = BigInt(count) * unit;
  return money(
    String(((BigInt(row.amount_minor!) + divisor / 2n) / divisor) * unit),
    row.currency!,
  );
}
