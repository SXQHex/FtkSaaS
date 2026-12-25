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
