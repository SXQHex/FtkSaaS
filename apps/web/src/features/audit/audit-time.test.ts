import { expect, test } from "vitest";
import { remainingTime, sessionChangeTime } from "./audit-time";

test("remaining time keeps minutes and seconds and adds hours only when needed", () => {
  expect(remainingTime(10 * 60_000 + 58_000)).toBe("10:58");
  expect(remainingTime(3_600_000 + 65_000)).toBe("01:01:05");
  expect(remainingTime(-1)).toBe("00:00");
});

test("session change time names both days only when the day changes in the center timezone", () => {
  const zone = "Europe/Istanbul";
  const before = { starts_at: "2026-11-06T15:00:00Z" };
  expect(sessionChangeTime(before, "2026-11-06T16:00:00Z", zone)).toBe("6 Kas 18:00 → 19:00");
  expect(sessionChangeTime(before, "2026-11-06T22:00:00Z", zone)).toBe("6 Kas 18:00 → 7 Kas 01:00");
  expect(sessionChangeTime(before, before.starts_at, zone)).toBe("6 Kas 18:00");
  expect(sessionChangeTime(undefined, "2026-11-06T16:00:00Z", zone)).toBe("6 Kas 19:00");
});
