import { createDisplayDateTimeFormat, formatDisplayDay } from "../../lib/display-date-time";
import type { TFunction } from "i18next";
import type {
  CashSummary,
  EntitlementView,
  ProductView,
  PersonView,
  FinanceView,
  MemberProfilePaymentEntry,
} from "@ftksaas/api-contracts";
import type {
  ProfileEntitlement,
  ProfileAction,
  ProfileMetric,
  ProfilePayment,
} from "@/components/member-profile-view";
import { formatMinorAmount } from "../../lib/money";
const profileDayFormat = createDisplayDateTimeFormat("tr-TR", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

export function profileHistoryPeriod(start: string, end: string) {
  return `${profileDayFormat.format(new Date(start))} - ${profileDayFormat.format(new Date(end))}`;
}

export function expiredProfileEntitlement(
  person: PersonView | undefined,
  entitlements: EntitlementView[] | undefined,
) {
  const summary = person?.member_summary;
  const rights = summary?.rights;
  if (
    !summary ||
    rights?.status !== "available" ||
    entitlements?.some((row) => row.state !== "closed")
  )
    return;
  return entitlements
    ?.filter(
      (row) =>
        row.state === "closed" &&
        (row.sale_state === "expired" || row.sale_state === "active") &&
        (rights.timed_package?.status === "expired"
          ? row.kind === "timed" && row.end_date === rights.timed_package.ends_on
          : row.kind === "credits" && rights.total_credits !== undefined),
    )
    .toSorted((left, right) => right.start_date.localeCompare(left.start_date))[0];
}
export function entitlementRows(
  rows: EntitlementView[],
  catalog: ProductView[],
  t: TFunction,
  displayTimeZone?: string,
): ProfileEntitlement[] | null {
  if (rows.some((x) => x.kind !== "credits" && x.kind !== "timed")) return null;
  return rows.map((row) => {
    const product = catalog.find((x) => x.version_id === row.product_version_id);
    return {
      id: row.sale_id,
      productName: product?.terms.name,
      name:
        product?.terms.name ??
        t(($) =>
          row.kind === "credits"
            ? $.memberProfile.rightKinds.credits
            : $.memberProfile.rightKinds.timed,
        ),
      period: `${formatDisplayDay(row.start_date)} – ${formatDisplayDay(row.end_date)}`,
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
                  : t(($) => $.memberProfile.unlimitedLessons),
              ]
            : []),
          ...row.quotas.map(
            (q) =>
              `${createDisplayDateTimeFormat("tr-TR", { dateStyle: "short", timeZone: displayTimeZone ?? row.timezone }).format(new Date(q.starts_at))} – ${createDisplayDateTimeFormat("tr-TR", { dateStyle: "short", timeZone: displayTimeZone ?? row.timezone }).format(new Date(q.ends_at))}: ${t(($) => $.memberProfile.quotaUsage, { limit: q.limit, reserved: q.reserved, consumed: q.consumed })}`,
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
  movements: readonly (CashSummary | MemberProfilePaymentEntry)[],
  timezone: string,
  t: TFunction,
): ProfilePayment[] {
  const date = createDisplayDateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
    year: "numeric",
  });
  return movements.map((row) => {
    const { kind } = row;
    const incomingPayment =
      kind === "collection" || kind === "correction_in" || kind === "event_payment";
    const amount = BigInt(row.amount_minor);
    const payment = row.payment;
    const method = payment
      ? t(($) =>
          payment.method === "cash"
            ? $.finance.cash
            : payment.method === "card_pos"
              ? $.finance.card
              : $.finance.bank,
        )
      : undefined;
    const label = "label" in row ? row.label : undefined;
    return {
      id: row.id,
      date: date.format(new Date(row.occurred_at)),
      dateTime: row.occurred_at,
      kind:
        kind === "package_sale" || kind === "event_payment"
          ? t(($) => $.memberProfile.paymentKinds[kind])
          : t(($) => $.finance.movementKinds[kind]),
      detail:
        [label, method, payment?.reference].filter(Boolean).join(" · ") ||
        t(($) => $.finance.unknown),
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
  {
    timezone,
    finance,
    currentRights,
    catalog,
    currency = finance?.currency,
  }: {
    timezone?: string;
    finance?: FinanceView;
    currentRights?: EntitlementView[];
    catalog?: ProductView[];
    currency?: string;
  } = {},
): Record<"available" | "upcoming" | "debt" | "attendance", ProfileMetric> {
  const summary = person.member_summary,
    rights = summary?.rights,
    debt = summary?.debt,
    lesson = summary?.next_lesson,
    attendance = summary?.attendance_90_days;
  const creditPackages = currentRights?.filter(
    (row) => row.kind === "credits" && row.state === "active",
  );
  const expired = expiredProfileEntitlement(person, currentRights);
  const creditPackage =
    creditPackages?.length === 1
      ? creditPackages[0]
      : expired?.kind === "credits"
        ? expired
        : undefined;
  const formatCount = new Intl.NumberFormat("tr-TR");
  const noDebt = debt?.status === "available" && debt.by_currency.length === 0;
  const timed = rights?.status === "available" ? rights.timed_package : undefined;
  const hasUnlimited = currentRights?.some(
    (row) =>
      row.kind === "timed" &&
      row.state === "active" &&
      catalog?.some(
        ({ version_id, terms }) =>
          version_id === row.product_version_id && terms.kind === "timed" && terms.quota === null,
      ),
  );
  const timedOnly =
    timed &&
    rights?.status === "available" &&
    rights.total_credits === undefined &&
    rights.available_credits === "0";
  const attended = attendance?.status === "available" ? BigInt(attendance.attended) : undefined;
  const absent = attendance?.status === "available" ? BigInt(attendance.no_show) : undefined;
  return {
    available: {
      value:
        rights?.status === "available"
          ? timedOnly && timed.status === "active" && hasUnlimited
            ? t(($) => $.memberProfile.unlimited)
            : formatCount.format(BigInt(rights.available_credits))
          : null,
      total:
        rights?.status === "available" && rights.total_credits !== undefined
          ? formatCount.format(BigInt(rights.total_credits))
          : undefined,
      detail:
        rights?.status === "available"
          ? timedOnly
            ? timed.status === "expired"
              ? t(($) => $.people.rowSummary.timedExpired)
              : t(($) => $.memberProfile.timedUntil, {
                  date: profileDayFormat.format(new Date(timed.ends_on)),
                })
            : rights.available_timed_packages
              ? t(($) => $.people.rowSummary.timedPackages, {
                  count: rights.available_timed_packages,
                })
              : creditPackage
                ? t(($) => $.memberProfile.creditsUsed, { count: creditPackage.consumed })
                : null
          : null,
    },
    upcoming: {
      value:
        lesson?.status === "available"
          ? lesson.upcoming_count !== undefined
            ? formatCount.format(BigInt(lesson.upcoming_count))
            : !lesson.lesson
              ? "0"
              : null
          : null,
      detail:
        lesson?.status === "available"
          ? lesson.lesson && timezone
            ? t(($) => $.memberProfile.nextReservation, {
                time: createDisplayDateTimeFormat("tr-TR", {
                  weekday: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: timezone,
                }).format(new Date(lesson.lesson.starts_at)),
              })
            : lesson.lesson
              ? null
              : t(($) => $.memberProfile.noUpcomingReservations)
          : null,
    },
    debt: {
      value:
        debt?.status === "available"
          ? debt.by_currency.length
            ? debt.by_currency
                .map((x) =>
                  formatMinorAmount(x.remaining_minor, x.currency, { trimZeroFraction: true }),
                )
                .join(" · ")
            : currency
              ? formatMinorAmount("0", currency, { trimZeroFraction: true })
              : "0"
          : finance
            ? scopedProfileDebt(finance)
            : null,
      detail: noDebt
        ? t(($) => $.people.rowSummary.noDebt)
        : debt?.status === "available"
          ? t(($) => $.memberProfile.awaitingCollection)
          : finance
            ? t(($) => $.finance.personContext, { currency: finance.currency })
            : null,
      destructive: debt?.status === "available" && debt.by_currency.length > 0,
    },
    attendance:
      attended !== undefined && absent !== undefined
        ? {
            value: formatCount.format(attended),
            total: formatCount.format(attended + absent),
            detail: t(($) => $.memberProfile.attendanceSummary, {
              attended: formatCount.format(attended),
              absent: formatCount.format(absent),
            }),
          }
        : { value: null, detail: null },
  };
}
