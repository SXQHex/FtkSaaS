import type { TFunction } from "i18next";
import type { Fact } from "@/components/fact-list";
export interface MemberDraft {
  productVersionId: string;
  startDate: string;
  endDate: string;
  quantity: string;
  netMinor: string;
  direction: "increase" | "decrease";
  disciplineId: string;
  reason: string;
  collectAfterSale: boolean;
  reservations: Record<string, "keep" | "cancel">;
}
/** The end of a package sold for its published length; undefined when it has no length. */
export function packageEndDate(startDate: string, validityDays: number | null | undefined) {
  if (!validityDays) return undefined;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  if (Number.isNaN(start)) return undefined;
  return new Date(start + validityDays * 86_400_000).toISOString().slice(0, 10);
}
/** Staff choose the package and the first day; the length and the price are the manager's. */
export function operatorSaleDraft(
  draft: MemberDraft,
  product: { terms: { suggested_validity_days?: number | null } } | undefined,
): MemberDraft {
  return {
    ...draft,
    netMinor: "",
    endDate: packageEndDate(draft.startDate, product?.terms.suggested_validity_days) ?? "",
  };
}
export const emptyMemberDraft = (): MemberDraft => ({
  productVersionId: "",
  startDate: "",
  endDate: "",
  quantity: "",
  netMinor: "",
  direction: "increase",
  disciplineId: "",
  reason: "",
  collectAfterSale: false,
  reservations: {},
});
/** Choosing a package or its first day moves the end by the package's own length. */
export function followPackageLength(
  next: MemberDraft,
  previous: MemberDraft,
  products: { version_id: string; terms: { suggested_validity_days?: number | null } }[],
): MemberDraft {
  if (next.productVersionId === previous.productVersionId && next.startDate === previous.startDate)
    return next;
  const product = products.find((row) => row.version_id === next.productVersionId);
  return {
    ...next,
    endDate: packageEndDate(next.startDate, product?.terms.suggested_validity_days) ?? next.endDate,
  };
}
/** The reservations an operation touches; one the page has not read has no label. */
export function affectedReservations(
  t: TFunction,
  rows: { id: string; label?: string }[],
  kept = true,
): Fact {
  const named = rows.flatMap((row) => row.label ?? []);
  const unnamed = rows.length - named.length;
  return {
    id: kept ? "kept" : "cancelled",
    label: t(($) => $.memberProfile.affectedReservations, { count: rows.length }),
    value: t(($) =>
      kept ? $.memberProfile.keptReservations : $.memberProfile.cancelledReservations,
    ),
    items: [
      ...named,
      ...(named.length && unnamed
        ? [t(($) => $.memberProfile.moreReservations, { count: unnamed })]
        : []),
    ],
  };
}
