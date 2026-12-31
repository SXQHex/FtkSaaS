import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type { TFunction } from "i18next";
import type { EntitlementView, PersonSummary, ProductView } from "@ftksaas/api-contracts";
import { formatDisplayNumber } from "../../lib/display-number";
import { formatMinorAmount } from "../../lib/money";
import type { PeopleRow } from "@/components/people-view";

export const summaryUnavailableLabel = (status: "restricted" | "not_enabled", t: TFunction) =>
  status === "restricted"
    ? t(($) => $.people.rowSummary.restricted)
    : t(($) => $.people.rowSummary.notEnabled);

// Presentation only: all three aggregates and their visibility come from the
// final server cursor page. Never derive balances or lessons from other rows.
export function peopleRow(
  person: PersonSummary,
  centerId: string,
  t: TFunction,
  timezone?: string,
): PeopleRow {
  const students = person.relationships.filter(
    (item) => item.center_id === centerId && item.kind === "student",
  );
  const summary = person.member_summary;
  const rights = summary?.rights;
  const active = students.some((item) => item.state === "active");
  const creditTotal = rights?.status === "available" ? rights.total_credits : undefined;
  const creditAvailable = rights?.status === "available" ? rights.available_credits : undefined;
  const hasCreditRatio =
    creditTotal !== undefined &&
    creditAvailable !== undefined &&
    BigInt(creditTotal) > 0n &&
    BigInt(creditAvailable) <= BigInt(creditTotal);
  const timed = rights?.status === "available" ? rights.timed_package : undefined;
  const timedLabel = timed
    ? timed.status === "expired"
      ? t(($) => $.people.rowSummary.timedExpired)
      : t(($) => $.people.rowSummary.timedUntil, {
          date: createDisplayDateTimeFormat({
            timeZone: "UTC",
            day: "numeric",
            month: "short",
            year: "numeric",
          }).format(new Date(`${timed.ends_on}T00:00:00Z`)),
        })
    : undefined;
  const debt = summary?.debt;
  const lesson = summary?.next_lesson;
  return {
    id: person.id,
    name: person.display_name,
    email: person.contacts?.find((contact) => contact.kind === "email")?.value ?? null,
    state: active ? "active" : students.length ? "inactive" : "none",
    entitlement: rights
      ? {
          available: hasCreditRatio ? creditAvailable : undefined,
          total: hasCreditRatio ? creditTotal : undefined,
          timedLabel,
          timedExpired: timed?.status === "expired",
          low:
            active &&
            rights.status === "available" &&
            !rights.available_timed_packages &&
            (rights.available_credits === "1" || rights.available_credits === "2"),
          label:
            rights.status === "available"
              ? [
                  t(($) => $.people.rowSummary.credits, {
                    amount: formatDisplayNumber(BigInt(rights.available_credits)),
                  }),
                  ...(rights.available_timed_packages === undefined
                    ? []
                    : [
                        t(($) => $.people.rowSummary.timedPackages, {
                          count: rights.available_timed_packages,
                        }),
                      ]),
                ].join(" · ")
              : summaryUnavailableLabel(rights.status, t),
        }
      : null,
    debt: debt
      ? debt.status === "available"
        ? debt.by_currency.length
          ? debt.by_currency
              .map((item) => formatMinorAmount(item.remaining_minor, item.currency))
              .join(" · ")
          : t(($) => $.people.rowSummary.noDebt)
        : summaryUnavailableLabel(debt.status, t)
      : null,
    debtOutstanding: debt?.status === "available" && debt.by_currency.length > 0,
    debtLabel:
      debt?.status === "available"
        ? debt.by_currency
            .map((item) =>
              formatMinorAmount(item.remaining_minor, item.currency, { trimZeroFraction: true }),
            )
            .join(" · ") || "-"
        : undefined,
    nextSession: lesson
      ? lesson.status === "available"
        ? lesson.lesson === null
          ? t(($) => $.people.rowSummary.noLesson)
          : timezone
            ? createDisplayDateTimeFormat({
                timeZone: timezone,
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }).format(new Date(lesson.lesson.starts_at))
            : null
        : summaryUnavailableLabel(lesson.status, t)
      : null,
    nextLabel:
      lesson?.status === "available"
        ? lesson.lesson
          ? timezone
            ? createDisplayDateTimeFormat({
                timeZone: timezone,
                weekday: "short",
                hour: "2-digit",
                minute: "2-digit",
              }).format(new Date(lesson.lesson.starts_at))
            : undefined
          : "-"
        : undefined,
  };
}

export function selectedPackageLabel(
  person: PersonSummary,
  rights: EntitlementView[],
  catalog: ProductView[],
  t: TFunction,
) {
  if (person.member_summary?.rights.status !== "available") return undefined;
  const active = rights.filter(
    (right) => right.state === "active" && right.sale_state === "active",
  );
  const [right] = active;
  if (active.length !== 1 || !right?.product_version_id) return undefined;
  const product = catalog.find((item) => item.version_id === right.product_version_id);
  if (!product) return undefined;
  if (right.kind === "timed") return product.terms.name;
  if (right.kind !== "credits") return undefined;
  return t(($) => $.people.rowSummary.packageRemaining, {
    name: product.terms.name,
    count: right.available,
  });
}
