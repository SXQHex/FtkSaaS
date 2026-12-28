import { describe, expect, it } from "vitest";
import {
  createDisplayDateTimeFormat,
  formatDisplayClock,
  formatDisplayDay,
} from "./display-date-time";

it("applies the viewing timezone without replacing the locale's hour cycle or language", () => {
  const instant = new Date("2026-02-23T22:26:39Z");
  const options = {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/New_York",
  } as const;
  const english = createDisplayDateTimeFormat(options, "en-US").formatToParts(instant);
  const turkish = createDisplayDateTimeFormat(options, "tr-TR").formatToParts(instant);
  expect(english).toEqual(
    expect.arrayContaining([
      { type: "month", value: "Feb" },
      { type: "hour", value: "05" },
      { type: "dayPeriod", value: "PM" },
    ]),
  );
  expect(turkish).toEqual(
    expect.arrayContaining([
      { type: "month", value: "Şub" },
      { type: "hour", value: "17" },
    ]),
  );
  for (const parts of [english, turkish]) {
    expect(parts.map(({ type }) => type)).not.toContain("second");
    expect(parts.map(({ type }) => type)).not.toContain("timeZoneName");
  }
});

describe("frontend date and time display", () => {
  const instant = new Date("2026-02-23T14:26:59Z");
  const timeZone = "Europe/Istanbul";
  it("shows a full Turkish date and a 24-hour clock without seconds or a zone suffix", () => {
    expect(formatDisplayDay("2026-02-23")).toBe("23 Şub 2026");
    expect(formatDisplayClock("17:26:59")).toBe("17:26");
    expect(createDisplayDateTimeFormat({ timeStyle: "long", timeZone }).format(instant)).toBe(
      "17:26",
    );
    expect(
      createDisplayDateTimeFormat({
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "shortOffset",
        timeZone,
      }).format(instant),
    ).toBe("23 Şub 2026 17:26");
  });
  it("keeps calendar headings and uses the supplied zone when the day changes", () => {
    const late = new Date("2026-02-23T22:00:00Z");
    expect(createDisplayDateTimeFormat({ dateStyle: "short", timeZone }).format(late)).toBe(
      "24 Şub 2026",
    );
    expect(
      createDisplayDateTimeFormat({
        hour: "2-digit",
        minute: "2-digit",
        timeZone,
        hour12: true,
      }).format(new Date("2026-02-23T21:00:00Z")),
    ).toBe("00:00");
    expect(createDisplayDateTimeFormat({ month: "long", timeZone }).format(instant)).toBe("Şubat");
  });
});
