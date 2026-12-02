import type { TFunction } from "i18next";
import type { EntitlementView, ProductView, PersonView, FinanceView } from "@ftksaas/api-contracts";
import type {
  ProfileEntitlement,
  ProfileAction,
  ProfilePayment,
} from "@/components/member-profile-view";
import { formatMinorAmount } from "../../lib/money";
export function entitlementRows(
  rows: EntitlementView[],
  catalog: ProductView[],
  t: TFunction,
): ProfileEntitlement[] | null {
  if (rows.some((x) => x.kind !== "credits" && x.kind !== "timed")) return null;
  return rows.map((row) => {
    const product = catalog.find((x) => x.version_id === row.product_version_id);
    return {
      id: row.sale_id,
      name:
        product?.terms.name ??
        t(($) =>
          row.kind === "credits"
            ? $.memberProfile.rightKinds.credits
            : $.memberProfile.rightKinds.timed,
        ),
      period: `${row.start_date} – ${row.end_date} · ${row.timezone}`,
      validity: { start: row.start_date, end: row.end_date },
      state: t(($) => $.memberProfile.rightStates[row.state]),
      active: row.state === "active",
      kind: row.kind === "credits" ? "credit" : "timed",
      ...(row.kind === "credits"
        ? { counts: { available: row.available, reserved: row.reserved, consumed: row.consumed } }
        : {}),
      note:
        [
          ...(row.deficit ? [t(($) => $.memberProfile.deficit, { count: row.deficit })] : []),
          ...(row.kind === "timed" && product?.terms.kind === "timed"
            ? [
                product.terms.quota
                  ? t(($) => $.memberProfile.catalogQuota, {
                      limit: product.terms.quota.limit,
                      period: t(($) => $.products[product.terms.quota!.period]),
                    })
                  : t(($) => $.memberProfile.saleUnlimited),
              ]
            : []),
          ...row.quotas.map(
            (q) =>
              `${new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeZone: row.timezone }).format(new Date(q.starts_at))} – ${new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeZone: row.timezone }).format(new Date(q.ends_at))}: ${t(($) => $.memberProfile.quotaUsage, { limit: q.limit, reserved: q.reserved, consumed: q.consumed })}`,
          ),
        ].join(" · ") || undefined,
      actions:
        row.state === "closed"
          ? []
          : ([
              { kind: "freeze", disabled: true },
              { kind: "extend", disabled: true },
              ...(row.kind === "credits" ? [{ kind: "adjust" as const, disabled: true }] : []),
              { kind: "terminate", disabled: true },
            ] satisfies ProfileAction[]),
    };
  });
}
export function scopedProfileDebt(finance: FinanceView): string {
  // finance_get publishes the complete debt array for this exact person/center/currency.
  // Sum its native remaining amounts; never recompute debt rules or mix currencies.
  return formatMinorAmount(
    finance.debts.reduce((sum, row) => sum + BigInt(row.remaining_minor), 0n).toString(),
    finance.currency,
  );
}

export function profilePaymentRows(
  finance: FinanceView,
  timezone: string,
  t: TFunction,
): ProfilePayment[] {
  const date = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
  });
  return finance.movements.items.map((row) => {
    const incomingPayment = row.kind === "collection" || row.kind === "correction_in";
    const amount = BigInt(row.amount_minor);
    const payment = row.payment;
    return {
      id: row.id,
      date: date.format(new Date(row.occurred_at)),
      dateTime: row.occurred_at,
      kind: t(($) => $.finance.movementKinds[row.kind]),
      detail: payment
        ? t(($) =>
            payment.method === "cash"
              ? $.finance.cash
              : payment.method === "card_pos"
                ? $.finance.card
                : $.finance.bank,
          ) + (payment.reference ? ` · ${payment.reference}` : "")
        : t(($) => $.finance.unknown),
      amount: formatMinorAmount((incomingPayment ? -amount : amount).toString(), row.currency, {
        trimZeroFraction: true,
      }),
      incomingPayment,
    };
  });
}
export function profileMetrics(
  person: PersonView,
  t: TFunction,
  timezone?: string,
  finance?: FinanceView,
) {
  const summary = person.member_summary,
    rights = summary?.rights,
    debt = summary?.debt,
    lesson = summary?.next_lesson;
  return {
    available: {
      value:
        rights?.status === "available"
          ? new Intl.NumberFormat("tr-TR").format(BigInt(rights.available_credits))
          : null,
      detail:
        rights?.status === "available" && rights.available_timed_packages !== undefined
          ? t(($) => $.people.rowSummary.timedPackages, { count: rights.available_timed_packages })
          : null,
    },
    upcoming: {
      value: null,
      detail:
        lesson?.status === "available"
          ? lesson.lesson && timezone
            ? new Intl.DateTimeFormat("tr-TR", {
                dateStyle: "short",
                timeStyle: "short",
                timeZone: timezone,
              }).format(new Date(lesson.lesson.starts_at))
            : lesson.lesson
              ? null
              : t(($) => $.people.rowSummary.noLesson)
          : null,
    },
    debt: {
      value:
        debt?.status === "available"
          ? debt.by_currency.length
            ? debt.by_currency
                .map((x) => formatMinorAmount(x.remaining_minor, x.currency))
                .join(" · ")
            : t(($) => $.people.rowSummary.noDebt)
          : finance
            ? scopedProfileDebt(finance)
            : null,
      detail:
        finance && debt?.status !== "available"
          ? t(($) => $.finance.personContext, { currency: finance.currency })
          : null,
    },
    attendance: { value: null, detail: null },
  };
}
