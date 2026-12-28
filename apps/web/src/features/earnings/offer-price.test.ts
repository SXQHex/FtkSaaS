import { expect, it } from "vitest";
import type { PayTerms } from "@ftksaas/api-contracts";
import { fixedOfferTerms } from "./offer-price";

it("only overrides the session amount for one offer and keeps all published conditions", () => {
  const template: PayTerms = {
    model: "session_fixed",
    currency: "TRY",
    components: [{ kind: "session_fixed", amount_minor: "12550" }],
    room_fee: { kind: "fixed", amount_minor: "2000", order: "after_instructor_share" },
  };
  expect(fixedOfferTerms("125,50", "TRY", template)).toBe(template);
  expect(fixedOfferTerms("450,50", "TRY", template)).toEqual({
    ...template,
    components: [{ kind: "session_fixed", amount_minor: "45050" }],
  });
  expect(template.components[0].amount_minor).toBe("12550");
  expect(fixedOfferTerms("200", "EUR", template)).toBeUndefined();
  expect(fixedOfferTerms("200", "TRY", { ...template, model: "per_person" })).toBeUndefined();
});
it("converts the offer price exactly using the currency precision and rejects invalid drafts", () => {
  expect(fixedOfferTerms("90071992547409,93", "TRY")?.components[0].amount_minor).toBe(
    "9007199254740993",
  );
  expect(fixedOfferTerms("450", "JPY")?.components[0].amount_minor).toBe("450");
  expect(fixedOfferTerms("1.000,25", "TRY")?.components[0].amount_minor).toBe("100025");
  for (const value of ["", "0", "-1", "123,456", "1000.25", "92233720368547758,08"])
    expect(fixedOfferTerms(value, "TRY")).toBeUndefined();
  expect(fixedOfferTerms("1.10", "JPY")).toBeUndefined();
  expect(fixedOfferTerms("500", "")).toBeUndefined();
});
