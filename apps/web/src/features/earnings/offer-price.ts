import type { PayTerms } from "@ftksaas/api-contracts";
import { amountMinor } from "./earnings-payment";

export function fixedAmount(terms?: PayTerms) {
  if (
    terms?.model !== "session_fixed" ||
    terms.components.length !== 1 ||
    terms.components[0].kind !== "session_fixed"
  )
    return;
  return terms.components[0].amount_minor ?? undefined;
}

// Keep published terms immutable. Only the session amount changes on an override.
export function fixedOfferTerms(
  amount: string,
  currency: string,
  template?: PayTerms,
): PayTerms | undefined {
  if (
    !/^[A-Z]{3}$/.test(currency) ||
    (template && (template.currency !== currency || fixedAmount(template) === undefined))
  )
    return;
  let minor: string;
  try {
    minor = amountMinor(amount, currency);
  } catch {
    return;
  }
  if (template && fixedAmount(template) === minor) return template;
  if (template)
    return { ...template, components: [{ ...template.components[0], amount_minor: minor }] };
  return {
    currency,
    model: "session_fixed",
    components: [{ kind: "session_fixed", amount_minor: minor }],
    room_fee: { kind: "free", order: "after_instructor_share" },
  };
}
