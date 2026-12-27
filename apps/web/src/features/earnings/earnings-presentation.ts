import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type { TFunction } from "i18next";
import type {
  AgreementVersionView,
  EarningView,
  InstructorFinanceDirectory,
  InstructorFinancePayment,
} from "@ftksaas/api-contracts";
import { formatMinorAmount } from "../../lib/money";
import type { EarningsInstructorRow, EarningsLineRow, EarningsPaymentRow } from "./earnings-view";

export const earningsMoney = (minor: string, currency: string) =>
  formatMinorAmount(minor, currency, { trimZeroFraction: true });

export function earningsName(name: string) {
  const parts = name.trim().split(/\s+/);
  const surname = parts.pop();
  return parts.length && surname ? `${parts.join(" ")} ${surname[0]}.` : name;
}

export function earningsDate(value: string, timezone: string, weekday = false) {
  const date = new Date(value);
  const day = createDisplayDateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
    year: "numeric",
  }).format(date);
  if (!weekday) return day;
  return (
    new Intl.DateTimeFormat("tr-TR", { weekday: "short", timeZone: timezone }).format(date) +
    " " +
    day
  );
}

function agreementLabel(agreement: AgreementVersionView, t: TFunction) {
  const { terms, version } = agreement;
  const model =
    terms.model === "per_person"
      ? t(($) => $.earnings.participantModel)
      : t(($) => $.studio.payModels[terms.model]);
  const rate = terms.components
    .map((component) => {
      if (component.kind === "percentage")
        return component.rate_bps == null
          ? "—"
          : new Intl.NumberFormat("tr-TR", { style: "percent", maximumFractionDigits: 2 }).format(
              component.rate_bps / 10000,
            );
      if (component.amount_minor == null) return "—";
      const amount = earningsMoney(component.amount_minor, terms.currency);
      return component.kind === "session_fixed"
        ? t(($) => $.earnings.perSession, { amount })
        : t(($) => $.earnings.perPerson, { amount });
    })
    .join(" + ");
  const minimum =
    terms.minimum_minor && terms.minimum_minor !== "0"
      ? " · " +
        t(($) => $.earnings.breakdown.minimum_minor) +
        " " +
        earningsMoney(terms.minimum_minor, terms.currency)
      : "";
  return { model, rate: `${rate} · v${version}${minimum}` };
}

function lineCalculation(value: EarningView, agreement: AgreementVersionView, t: TFunction) {
  const { terms } = agreement;
  const [component] = terms.components;
  const { quantity, agreement_id } = value.basis;
  // The payable quantity belongs to the calculation, not to the attendance count.
  if (
    !value.previous_id &&
    value.direction === "add" &&
    agreement_id === agreement.id &&
    terms.currency === value.currency &&
    terms.model === "per_person" &&
    terms.components.length === 1 &&
    component.kind === "per_person" &&
    !component.entitlement_kind &&
    !terms.package_overrides?.length &&
    terms.room_fee.kind === "free" &&
    Number.isSafeInteger(quantity) &&
    quantity > 0 &&
    component.amount_minor != null &&
    BigInt(component.amount_minor) * BigInt(quantity) === BigInt(value.amount_minor)
  ) {
    const units = t(($) => $.earnings.attendees, { attended: quantity });
    return `${units} × ${earningsMoney(component.amount_minor, value.currency)}`;
  }
  return agreementLabel(agreement, t).model;
}

// A filtered payment page may contain only part of a correction chain.
export function paymentNet(root: InstructorFinancePayment, rows: InstructorFinancePayment[]) {
  if (root.net_minor !== undefined && root.previous_id === null) return BigInt(root.net_minor);
  const chain = rows.filter((row) => row.root_payment_id === root.id);
  if (
    root.previous_id !== null ||
    chain.length !== root.version ||
    !chain.some((row) => row.id === root.id) ||
    chain.some((row) => row.currency !== root.currency || row.person_id !== root.person_id)
  )
    return;
  return chain.reduce(
    (sum, row) => sum + (row.direction === "decrease" ? -1n : 1n) * BigInt(row.amount_minor),
    0n,
  );
}

export function earningsPresentation(
  data: InstructorFinanceDirectory,
  timezone: string,
  t: TFunction,
  counts: Record<string, number> = {},
  agreements: AgreementVersionView[] = [],
) {
  const amount = (
    totals: InstructorFinanceDirectory["totals"],
    field: "earned_minor" | "paid_minor" | "remaining_minor" | "overpaid_minor",
  ) =>
    totals.length
      ? totals
          .map((row) =>
            formatMinorAmount(row[field], row.currency, { trimZeroFraction: totals.length === 1 }),
          )
          .join(" · ")
      : "—";
  const date = (value: string) =>
    createDisplayDateTimeFormat("tr-TR", {
      timeZone: timezone,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(value));
  const people: EarningsInstructorRow[] = [],
    lines: EarningsLineRow[] = [],
    payments: EarningsPaymentRow[] = [];
  const paymentRows = data.items.filter((row) => row.kind === "payment");
  for (const row of data.items) {
    if (row.kind === "instructor") {
      const count = counts[row.person_id] ?? row.closed_session_count;
      const agreement =
        row.current_agreement_ids.length === 1
          ? agreements.find(
              (item) =>
                item.id === row.current_agreement_ids[0] && item.person_id === row.person_id,
            )
          : undefined;
      const label = agreement && agreementLabel(agreement, t);
      people.push({
        id: row.person_id,
        name: row.display_name,
        shortName: earningsName(row.display_name),
        agreementIds: row.current_agreement_ids,
        agreement: t(($) => $.earnings.activeAgreements, {
          count: row.current_agreement_ids.length,
        }),
        model: label?.model,
        agreementDetail:
          label?.rate ??
          t(($) => $.earnings.agreementVersions, { count: row.agreement_ids.length }),
        sessions: count === undefined ? "—" : new Intl.NumberFormat("tr-TR").format(count),
        earned: amount(row.totals, "earned_minor"),
        paid: amount(row.totals, "paid_minor"),
        balances: row.totals.map((item) => ({
          currency: item.currency,
          advance:
            item.advance_minor && item.advance_minor !== "0"
              ? t(($) => $.earnings.advance, {
                  amount: earningsMoney(item.advance_minor, item.currency),
                })
              : undefined,
          remaining:
            item.remaining_minor === "0"
              ? undefined
              : earningsMoney(item.remaining_minor, item.currency),
          excess:
            item.overpaid_minor === "0"
              ? undefined
              : t(($) => $.earnings.excess, {
                  amount: earningsMoney(item.overpaid_minor, item.currency),
                }),
        })),
      });
    } else if (row.kind === "earning") {
      const value = row.earning;
      const context =
        row.session_context === undefined ? value.session_context : row.session_context;
      const calc = value.basis.calculation;
      const breakdown =
        calc &&
        (
          [
            "fixed_minor",
            "person_minor",
            "percentage_minor",
            "room_deduction_minor",
            "minimum_minor",
            "top_up_minor",
            "total_minor",
          ] as const
        )
          .filter((key) => key === "total_minor" || (calc[key] && calc[key] !== "0"))
          .map(
            (key) =>
              t(($) => $.earnings.breakdown[key]) + " " + earningsMoney(calc[key]!, value.currency),
          )
          .join(" · ");
      const detail = [
        value.event_assignment_id && t(($) => $.earnings.eventDuty),
        context?.scheduled_duration_seconds != null &&
          t(($) => $.earnings.duration, {
            minutes: new Intl.NumberFormat("tr-TR").format(context.scheduled_duration_seconds / 60),
          }),
        context?.attended_count != null &&
          t(($) => $.earnings.attendees, { attended: context.attended_count }),
      ]
        .filter(Boolean)
        .join(" · ");
      const agreement = agreements.find(
        (item) =>
          item.id === row.agreement_id &&
          item.version === row.agreement_version &&
          item.person_id === value.person_id,
      );
      const source = t(($) => $.earnings.bases[value.basis.source]);
      const state = value.previous_id
        ? "adjustmentLine"
        : value.overpaid_minor && value.overpaid_minor !== "0"
          ? "overpaidLine"
          : value.remaining_minor === "0"
            ? "paidLine"
            : value.paid_minor !== "0"
              ? "partialLine"
              : "openLine";
      lines.push({
        id: value.id,
        date: date(value.created_at),
        shortDate: earningsDate(value.created_at, timezone, true),
        session: row.session_name ?? context?.title ?? t(($) => $.earnings.unnamedSession),
        detail,
        instructor: earningsName(row.display_name),
        basis:
          row.agreement_version === null
            ? source
            : `${source} · ${t(($) => $.earnings.agreementVersion, { version: row.agreement_version })}`,
        calculation:
          breakdown ??
          (agreement && value.basis.source === "lesson_agreement"
            ? lineCalculation(value, agreement, t)
            : source),
        version: row.agreement_version,
        amount: earningsMoney(
          `${value.direction === "subtract" ? "-" : ""}${value.amount_minor}`,
          value.currency,
        ),
        paid: earningsMoney(value.paid_minor, value.currency),
        remaining:
          value.remaining_minor === "0"
            ? "-"
            : earningsMoney(value.remaining_minor, value.currency),
        state: t(($) => $.earnings[state]),
        variant: state === "paidLine" ? "success" : state === "openLine" ? "secondary" : "outline",
      });
    } else {
      const net =
        row.net_minor !== undefined
          ? BigInt(row.net_minor)
          : row.version > 1
            ? paymentNet(row, paymentRows)
            : undefined;
      payments.push({
        id: row.id,
        date: date(row.occurred_at),
        shortDate: earningsDate(row.occurred_at, timezone),
        instructor: earningsName(row.display_name),
        operation: row.previous_id ? t(($) => $.earnings.correction) : t(($) => $.earnings.payment),
        amount:
          (row.previous_id && row.direction === "increase" ? "+" : "") +
          earningsMoney(
            `${row.direction === "decrease" ? "-" : ""}${row.amount_minor}`,
            row.currency,
          ),
        note: (row.previous_id ? row.reason : row.note) ?? row.reason ?? "—",
        details: [
          ...(row.advance_minor && row.advance_minor !== "0"
            ? [
                t(($) => $.earnings.advance, {
                  amount: earningsMoney(row.advance_minor, row.currency),
                }),
              ]
            : []),
          ...(row.allocations ?? []).map((a, i) =>
            t(($) => $.earnings.allocationDetail, {
              index: i + 1,
              paid: earningsMoney(a.allocated_minor, row.currency),
              remaining: earningsMoney(a.remaining_minor, row.currency),
            }),
          ),
        ],
        method: row.payment
          ? t(($) => $.earnings.methods[row.payment!.method])
          : t(($) => $.earnings.unknownMethod),
        reference: row.payment?.reference,
        current:
          net !== undefined &&
          (row.previous_id || row.version > 1 || net !== BigInt(row.amount_minor))
            ? t(($) => $.earnings.updated, { amount: earningsMoney(net.toString(), row.currency) })
            : undefined,
        canCorrect: row.previous_id === null,
      });
    }
  }
  return {
    people,
    lines,
    payments,
    summary: {
      earned: amount(data.totals, "earned_minor"),
      paid: amount(data.totals, "paid_minor"),
      remaining: amount(data.totals, "remaining_minor"),
      overpaid: amount(data.totals, "overpaid_minor"),
      count: data.closed_session_count,
      hasDebt: data.totals.some((row) => row.remaining_minor !== "0"),
      hasExcess: data.totals.some((row) => row.overpaid_minor !== "0"),
    },
  };
}
