import { expect, it } from "vitest";
import type { FinanceView } from "@ftksaas/api-contracts";
import { i18n } from "../../i18n";
import { profilePaymentRows, scopedProfileDebt } from "./profile-presentation";
it("adds the full scoped native debt amounts with bigint without recalculating claims or mixing currency", () => {
  const source: FinanceView = {
    person_id: "019a7b00-0000-7000-8000-000000000006",
    currency: "TRY",
    credit_available_minor: "0",
    debts: [
      {
        id: "019a7b00-0000-7000-8000-000000000075",
        due_at: "2026-11-15T00:00:00Z",
        remaining_minor: "9007199254740993",
      },
      {
        id: "019a7b00-0000-7000-8000-000000000076",
        due_at: "2026-11-16T00:00:00Z",
        remaining_minor: "7",
      },
    ],
    movements: { items: [], next_cursor: null, as_of: "2026-11-15T13:00:00Z" },
  };
  expect(scopedProfileDebt(source)).toBe("₺90.071.992.547.410,00");
  expect(scopedProfileDebt({ ...source, debts: [] })).toBe("₺0,00");
  expect(scopedProfileDebt({ ...source, currency: "USD" })).not.toContain("₺");
  expect(source.debts[0]!.remaining_minor).toBe("9007199254740993");
});

it("shows native collections and refunds in member direction on the center's local date", () => {
  const occurred_at = "2026-09-30T21:30:00Z";
  const finance: FinanceView = {
    person_id: "019a7b00-0000-7000-8000-000000000006",
    currency: "TRY",
    debts: [],
    credit_available_minor: "0",
    movements: {
      as_of: occurred_at,
      items: [
        {
          id: "019a7b00-0000-7000-8000-000000000075",
          kind: "collection",
          occurred_at,
          currency: "TRY",
          amount_minor: "120000",
          payment: { method: "cash" },
        },
        {
          id: "019a7b00-0000-7000-8000-000000000076",
          kind: "refund",
          occurred_at,
          currency: "TRY",
          amount_minor: "30050",
        },
      ],
    },
  };
  expect(profilePaymentRows(finance.movements.items, "Europe/Istanbul", i18n.t)).toMatchObject([
    {
      date: "1 Eki 2026",
      dateTime: occurred_at,
      amount: "-₺1.200",
      detail: "Nakit",
      incomingPayment: true,
    },
    { date: "1 Eki 2026", dateTime: occurred_at, amount: "₺300,50", incomingPayment: false },
  ]);
});

it("keeps the event allocation and the remainder of a collection incoming", () => {
  const collection = {
    occurred_at: "2026-11-15T10:00:00Z",
    currency: "TRY",
    payment: { method: "cash" as const },
  };
  expect(
    profilePaymentRows(
      [
        {
          ...collection,
          id: "019a7b00-0000-7000-8000-000000000077",
          kind: "event_payment",
          amount_minor: "100000",
          label: "Sentetik etkinlik",
        },
        {
          ...collection,
          id: "019a7b00-0000-7000-8000-000000000078",
          kind: "collection",
          amount_minor: "50000",
        },
      ],
      "Europe/Istanbul",
      i18n.t,
    ),
  ).toMatchObject([
    {
      kind: "Etkinlik ödemesi",
      detail: "Sentetik etkinlik · Nakit",
      amount: "-₺1.000",
      incomingPayment: true,
    },
    { amount: "-₺500", incomingPayment: true },
  ]);
});
