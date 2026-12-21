import { expect, it } from "vitest";
import type { ReportView, ReportRow, ReportTotal } from "@ftksaas/api-contracts";
import {
  weeklySales,
  eventSales,
  collectionRates,
  earningAverage,
  groupedLessons,
  instructorRows,
} from "./report-groups";
import { reportDates } from "./reports-presentation";
import { completeRows } from "./reports-read";

function report(items: ReportRow[], totals: ReportTotal[] = []): ReportView {
  const as_of = "2026-11-17T12:00:00Z";
  return {
    report_kind: "instructor_balances",
    as_of,
    filters: {
      interval: { starts_at: "2026-11-01T00:00:00Z", ends_at: as_of },
      center_ids: ["center"],
    },
    rows: { as_of, items },
    totals,
  };
}
it("keeps complementary metrics together across pages and rejects repeated rows or cursors", async () => {
  const person = { person_id: "example", display_name: "Eğitmen" };
  const amounts = [
    { ...person, group_key: "earning_accrual", currency: "TRY", amount_minor: "10000" },
    { ...person, group_key: "instructor_paid", currency: "TRY", amount_minor: "12500" },
    { ...person, group_key: "instructor_remaining", currency: "TRY", amount_minor: "0" },
    { ...person, group_key: "instructor_overpaid", currency: "TRY", amount_minor: "2500" },
  ];
  const items = await completeRows<ReportRow>(
    async (cursor) =>
      cursor
        ? { items: [{ ...person, group_key: "closed_sessions", count: 2 }] }
        : { items: amounts, next_cursor: "next" },
    (row) => row.group_key,
  );
  expect(instructorRows(report(items))).toEqual([
    { id: "example", cells: ["Eğitmen", 2, "₺100", "₺125", "-₺25"] },
  ]);
  await expect(
    completeRows(
      async () => ({ items: ["a"], next_cursor: "next" }),
      (value) => value,
    ),
  ).rejects.toThrow("REPORT_SOURCE_INVALID");
  await expect(
    completeRows(
      async (cursor) => ({ items: [cursor ?? "first"], next_cursor: "next" }),
      (value) => value,
    ),
  ).rejects.toThrow("REPORT_SOURCE_INVALID");
});
it("uses source denominators, keeping an unlimited class separate from unavailable attendance", () => {
  const rows = groupedLessons(
    report([
      { group_key: "occupancy", session_name: "Sınırsız", count: 9, basis_count: null },
      { group_key: "occupancy", session_id: "A", session_name: "Ders", count: 8, basis_count: 10 },
      { group_key: "closed_attendance", session_name: "Ders", count: 1, basis_count: 1 },
      { group_key: "occupancy", session_id: "B", session_name: "Ders", count: 1, basis_count: 2 },
      { group_key: "closed_attendance", session_name: "Ders", count: 0, basis_count: 1 },
    ]),
    report([
      { group_key: "attendance", session_id: "A", class_id: "first", count: 5, basis_count: 8 },
      { group_key: "attendance", session_id: "B", class_id: "first", count: 0, basis_count: 2 },
    ]),
  );
  expect(rows.map((row) => row.cells)).toEqual([
    ["Ders", 2, "%75", "%50"],
    ["Sınırsız", 1, "–", "–"],
  ]);
});
it("combines open and closed sessions for occupancy but only counts recorded attendance", () => {
  const sessions = report(
    ["open", "closed"].map((session_id, i) => ({
      group_key: "occupancy",
      session_name: "Salsa",
      session_id,
      count: i ? 8 : 2,
      basis_count: 10,
    })),
  );
  const detail = report([
    {
      group_key: "attendance",
      session_id: "closed",
      class_id: "class",
      discipline_id: "dance",
      count: 6,
      basis_count: 8,
    },
  ]);
  expect(groupedLessons(sessions, detail).map((row) => row.cells)).toEqual([
    ["Salsa", 2, "%50", "%75"],
  ]);
  expect(groupedLessons(sessions).map((row) => row.cells)).toEqual([["Salsa", 2, "%50", "–"]]);
});
it("keeps known same-name classes apart and never assigns an ambiguous session to either", () => {
  const sessions = report(
    ["first", "second", "unknown"].map((session_id, i) => ({
      group_key: "occupancy",
      session_name: "Salsa",
      session_id,
      count: 3 - i,
      basis_count: 4,
    })),
  );
  const detail = report(
    ["first", "second"].map((session_id) => ({
      group_key: "attendance",
      session_id,
      class_id: session_id,
      discipline_id: "dance",
      count: 1,
      basis_count: 2,
    })),
  );
  expect(groupedLessons(sessions, detail).map((row) => row.cells)).toEqual([
    ["Salsa", 1, "%75", "%50"],
    ["Salsa", 1, "%50", "%50"],
    ["Salsa", 1, "%25", "–"],
  ]);
});
it("keeps currencies separate and only averages a single currency over closed sessions", () => {
  const earned = {
    group_key: "earning_accrual",
    count: 5,
    currency: "TRY",
    amount_minor: "2768500",
  };
  const sessions = { group_key: "closed_sessions", count: 65 };
  expect(earningAverage(report([], [earned, sessions]))).toBe("₺426");
  expect(earningAverage(report([], [earned, sessions, { ...earned, currency: "EUR" }]))).toBe("–");
  expect(earningAverage(report([], [earned, { ...sessions, count: 0 }]))).toBe("–");
  const totals = {
    currency: "TRY",
    collections_minor: "9007199254740993",
    debt_minor: "9007199254740993",
    refunds_minor: "0",
    sales_minor: "0",
    credit_minor: "0",
    debt_people: 1,
    credit_people: 0,
  };
  expect(
    collectionRates([
      totals,
      { ...totals, currency: "EUR", collections_minor: "0", debt_minor: "0" },
    ]),
  ).toBe("TRY %50 · EUR –");
});
it("defaults to the previous month in the center and validates the inclusive 366 day limit", () => {
  const dates = (from?: string, to?: string) =>
    reportDates("2026-12-31T22:00:00Z", "Europe/Istanbul", from, to);
  expect(dates()).toMatchObject({ first: "2026-12-01", last: "2027-01-01", days: 32 });
  expect(dates("2026-01-01")).toMatchObject({ days: 366, error: undefined });
  expect(dates("2025-12-31").error).toBe("tooLong");
  expect(dates("").error).toBe("bothDates");
  expect(dates("2027-01-01", "2027-01-02").error).toBe("futureDate");
});

it("counts all event registrations without double charging package-funded attendees", () => {
  const sales = report([
    {
      group_key: "event_registrations",
      period_start: "2026-11-02",
      currency: "TRY",
      count: 9,
      amount_minor: "405000",
    },
    {
      group_key: "package_sales",
      period_start: "2026-11-02",
      currency: "TRY",
      count: 10,
      amount_minor: "1210000",
    },
    {
      group_key: "event_registrations",
      period_start: "2026-11-09",
      currency: "TRY",
      count: 1,
      amount_minor: "0",
    },
    {
      group_key: "event_registrations",
      period_start: "2026-11-02",
      currency: "EUR",
      count: 1,
      amount_minor: "50",
    },
  ]);
  expect(
    weeklySales(sales).map((row) => [row.period_start, row.currency, row.amount_minor]),
  ).toEqual([
    ["2026-11-02", "TRY", "1615000"],
    ["2026-11-02", "EUR", "50"],
    ["2026-11-09", "TRY", "0"],
  ]);
  expect(
    eventSales([
      { group_key: "event_registrations", count: 10, currency: "TRY", amount_minor: "405000" },
    ])[0]?.count,
  ).toBe(10);
});
