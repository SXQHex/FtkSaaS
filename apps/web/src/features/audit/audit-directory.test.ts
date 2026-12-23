import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TrackingDirectoryItem } from "@ftksaas/api-contracts";
import { refreshInterval } from "./audit-directory";

const now = Date.parse("2026-11-17T12:00:00Z");
const run = (minutes: number, succeeded = 0) => {
  const created_at = new Date(now - minutes * 60_000).toISOString();
  return {
    kind: "automation_run",
    created_at,
    state: "in_progress",
    automation_run: {
      created_at,
      state: "in_progress",
      job_count: 76,
      succeeded_count: succeeded,
      failed_count: 0,
      cancelled_count: 0,
    },
  } as TrackingDirectoryItem;
};
beforeEach(() => {
  vi.useFakeTimers({ now });
});
afterEach(() => {
  vi.useRealTimers();
});

const deletion = {
  kind: "account_deletion",
  created_at: new Date(now).toISOString(),
  state: "withdrawal_period",
} as TrackingDirectoryItem;

it.each([
  ["süren iş yoksa okumaz", [], 0, false],
  ["yeni başlayan çalışmayı sık okur", [run(5)], 1, 10_000],
  ["ilerleyen eski çalışmayı sık okur", [run(600, 12)], 1, 10_000],
  ["hiç ilerlemeyen eski çalışmayı seyrek okur", [run(600)], 1, 60_000],
  ["yanında başka iş sürerken sık okur", [run(600)], 2, 10_000],
  ["günler süren hesap silmeyi seyrek okur", [deletion], 1, 60_000],
])("%s", (_name, rows, counted, expected) => {
  expect(refreshInterval(rows, counted)).toBe(expected);
});
