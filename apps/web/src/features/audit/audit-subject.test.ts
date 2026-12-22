import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { readAuditSubject } from "./audit-subject";

const reads = vi.hoisted(() => ({ finance: vi.fn(), session: vi.fn(), call: vi.fn() }));
vi.mock("../finance/finance-directory", () => ({ readFinanceDirectory: reads.finance }));
vi.mock("../schedule/schedule-read", () => ({ readScheduleSession: reads.session }));
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call: reads.call }) }));

const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const context = () => ({ client: new QueryClient(), signal: new AbortController().signal });
const movement = (n: number) => ({
  id: id(n),
  display_name: `Üye ${n}`,
  product_name: null,
  amount_minor: "10000",
  currency: "TRY",
  method: "cash",
});
beforeEach(() => vi.resetAllMocks());

it("reads one day's movements once for all of its rows", async () => {
  const shared = context();
  reads.finance.mockImplementation(async (...args: unknown[]) =>
    args[4]
      ? { items: [movement(12)], next_cursor: null }
      : { items: [movement(10), movement(11)], next_cursor: "next" },
  );
  const read = (n: number, at: string) =>
    readAuditSubject(
      scope,
      { type: "cash_movements", id: id(n), operation: "collection_record_v1", at },
      shared,
    );
  const found = await Promise.all([
    read(10, "2026-12-22T00:10:00Z"),
    read(11, "2026-12-22T09:00:00Z"),
    read(12, "2026-12-22T23:59:59Z"),
  ]);
  expect(found.map((row) => row?.kind === "money" && row.name)).toEqual([
    "Üye 10",
    "Üye 11",
    "Üye 12",
  ]);
  expect(reads.finance).toHaveBeenCalledTimes(2);
  // Geriye tarihlenen hareket ve günün son kaydı aralığın içinde kalır.
  expect(reads.finance.mock.calls[0]?.[2]).toEqual({
    starts_at: "2026-12-20T12:00:00Z",
    ends_at: "2026-12-23T00:05:00Z",
  });
  await read(10, "2026-12-21T09:00:00Z");
  expect(reads.finance).toHaveBeenCalledTimes(3);
});

it("reads a session once for its own row and its reservations", async () => {
  const shared = context();
  reads.session.mockResolvedValue({ title: "Pilates", starts_at: "2026-12-22T09:00:00Z" });
  reads.call.mockImplementation(async (_: string, request: { reservation_id: string }) => ({
    items: [{ id: request.reservation_id, session_id: id(20), person_display_name: "Üye" }],
  }));
  const at = "2026-12-22T09:00:00Z";
  const read = (type: string, n: number) =>
    readAuditSubject(scope, { type, id: id(n), operation: "x", at }, shared);
  const found = await Promise.all([
    read("sessions", 20),
    read("reservations", 21),
    read("reservations", 22),
  ]);
  expect(found.map((row) => row?.kind)).toEqual(["session", "session", "session"]);
  expect(reads.session).toHaveBeenCalledTimes(1);
});
