import { expect, test } from "vitest";
import { remainingTime } from "./remaining-time";

test("remaining time keeps minutes and seconds and adds hours only when needed", () => {
  expect(remainingTime(10 * 60_000 + 58_000)).toBe("10:58");
  expect(remainingTime(3_600_000 + 65_000)).toBe("01:01:05");
  expect(remainingTime(-1)).toBe("00:00");
});
