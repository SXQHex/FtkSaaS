import { expect, it } from "vitest";
import type { AvailabilityRule } from "@ftksaas/api-contracts";
import { scheduleUnavailable } from "./schedule-availability";

const rule = (over: Partial<AvailabilityRule>): AvailabilityRule => ({
  weekdays: [1],
  local_start: "10:00:00",
  local_end: "14:00:00",
  valid_from: "2026-01-01",
  valid_until: null,
  ...over,
});
// Monday 16 and Tuesday 17 November 2026 in Istanbul (+03:00).
const range = { starts_at: "2026-11-15T21:00:00Z", ends_at: "2026-11-17T21:00:00Z" };

it("marks the hours outside a day's rules and leaves a day without a rule open", async () => {
  await expect(
    scheduleUnavailable(
      {
        rules: [
          rule({}),
          rule({ local_start: "13:00:00", local_end: "15:00:00" }),
          rule({ local_start: "20:00:00", local_end: "24:00:00" }),
        ],
        exceptions: [],
      },
      range,
      "Europe/Istanbul",
    ),
  ).resolves.toEqual([
    { starts_at: "2026-11-15T21:00:00.000Z", ends_at: "2026-11-16T07:00:00.000Z", reason: "hours" },
    { starts_at: "2026-11-16T12:00:00.000Z", ends_at: "2026-11-16T17:00:00.000Z", reason: "hours" },
  ]);
});

it("ignores a rule from its end date on and keeps only the period's leave", async () => {
  const leave = {
    starts_at: "2026-11-17T09:00:00Z",
    ends_at: "2026-11-17T10:00:00Z",
    reason: "leave" as const,
  };
  await expect(
    scheduleUnavailable(
      {
        rules: [rule({ valid_until: "2026-11-16" })],
        exceptions: [
          leave,
          { ...leave, starts_at: range.ends_at, ends_at: "2026-11-18T10:00:00Z" },
        ],
      },
      range,
      "Europe/Istanbul",
    ),
  ).resolves.toEqual([leave]);
});

it("keeps the center's hours across a clock change", async () => {
  // New York springs forward on Sunday 14 March 2027.
  const [before, after] = await scheduleUnavailable(
    { rules: [rule({ weekdays: [7] })], exceptions: [] },
    { starts_at: "2027-03-14T05:00:00Z", ends_at: "2027-03-15T04:00:00Z" },
    "America/New_York",
  );
  expect(before).toMatchObject({ ends_at: "2027-03-14T14:00:00.000Z" });
  expect(after).toMatchObject({
    starts_at: "2027-03-14T18:00:00.000Z",
    ends_at: "2027-03-15T04:00:00.000Z",
  });
});

it("opens no time for a boundary that the clock change skips or repeats", async () => {
  const day = (starts_at: string, ends_at: string) => ({ starts_at, ends_at });
  for (const range of [
    day("2027-03-14T05:00:00.000Z", "2027-03-15T04:00:00.000Z"),
    day("2027-11-07T04:00:00.000Z", "2027-11-08T05:00:00.000Z"),
  ])
    await expect(
      scheduleUnavailable(
        {
          rules: [
            rule({
              weekdays: [7],
              local_start: range.starts_at.startsWith("2027-03") ? "02:30:00" : "01:30:00",
            }),
          ],
          exceptions: [],
        },
        range,
        "America/New_York",
      ),
    ).resolves.toEqual([{ ...range, reason: "hours" }]);
});
