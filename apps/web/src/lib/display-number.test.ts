import { expect, it } from "vitest";
import "../i18n";
import { localDay } from "./display-date-time";
import { formatDisplayNumber, formatDisplayRate } from "./display-number";

it("follows the active language", () => {
  expect([formatDisplayNumber(1234.5), formatDisplayRate(1250)]).toEqual(["1.234,5", "%12,5"]);
});

it("gives the calendar day of an instant in the requested zone", () => {
  expect(localDay("2026-12-28T21:30:00Z", "Europe/Istanbul")).toBe("2026-12-29");
  expect(localDay("2026-12-28T21:30:00Z", "UTC")).toBe("2026-12-28");
});
