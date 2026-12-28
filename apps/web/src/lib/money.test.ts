import { describe, expect, it } from "vitest";
import { formatMajorAmountInput, majorAmountForInput, parseMajorAmount } from "./money";

describe("major currency units in money fields", () => {
  it.each([
    ["1800", "180000", "1.800,00"],
    ["1800,3", "180030", "1.800,30"],
    ["180000", "18000000", "180.000,00"],
    ["1.800,30", "180030", "1.800,30"],
    ["90071992547409,93", "9007199254740993", "90.071.992.547.409,93"],
  ])("converts %s exactly", (input, wire, label) => {
    expect(parseMajorAmount(input, "TRY")).toBe(wire);
    expect(formatMajorAmountInput(input, "TRY")).toBe(label);
    expect(majorAmountForInput(wire, "TRY")).toBe(label);
  });

  it("rejects ambiguous decimal input and precision above the currency scale", () => {
    expect(parseMajorAmount("1800.3", "TRY")).toBeUndefined();
    expect(parseMajorAmount("1,234", "TRY")).toBeUndefined();
    expect(parseMajorAmount("1800,3", "JPY")).toBeUndefined();
    expect(parseMajorAmount("180000", "JPY")).toBe("180000");
  });
});
