import type { AvailabilityRule, Interval } from "@ftksaas/api-contracts";
import type { TFunction } from "i18next";
import {
  createDisplayDateTimeFormat,
  formatDisplayClock,
  formatDisplayDay,
  localDay,
} from "../../lib/display-date-time";
import { isoWeekdays } from "../../lib/iso-weekdays";

export function formatAvailabilityPeriod(t: TFunction, from: string, until?: string | null) {
  const end = until ? formatDisplayDay(until) : t(($) => $.studio.noEndDate);
  return `${formatDisplayDay(from)} – ${end}`;
}

/** Whole center days are stored midnight to midnight; the last closed day is the one before the end. */
export function formatClosurePeriod(
  { starts_at, ends_at }: Interval,
  centerTimezone: string | undefined,
  showInstant: (value: string) => string,
) {
  const clock = createDisplayDateTimeFormat(
    { timeZone: centerTimezone, timeStyle: "short" },
    "sv-SE",
  );
  if (
    !centerTimezone ||
    [starts_at, ends_at].some((edge) => clock.format(new Date(edge)) !== "00:00")
  )
    return `${showInstant(starts_at)} – ${showInstant(ends_at)}`;
  const first = formatDisplayDay(localDay(starts_at, centerTimezone));
  const last = formatDisplayDay(localDay(new Date(Date.parse(ends_at) - 1), centerTimezone));
  return first === last ? first : `${first} – ${last}`;
}

export function formatAvailabilityHours(t: TFunction, rule: AvailabilityRule, unknownDay = "") {
  const days = rule.weekdays.map((day) => {
    const weekday = isoWeekdays[day - 1];
    return weekday ? t(($) => $.studio.days[weekday]) : unknownDay;
  });
  return `${days.join(", ")} · ${formatDisplayClock(rule.local_start)}–${formatDisplayClock(rule.local_end)}`;
}
