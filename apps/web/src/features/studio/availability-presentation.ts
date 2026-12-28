import type { AvailabilityRule } from "@ftksaas/api-contracts";
import type { TFunction } from "i18next";
import { formatDisplayClock, formatDisplayDay } from "../../lib/display-date-time";
import { isoWeekdays } from "../../lib/iso-weekdays";

export function formatAvailabilityPeriod(t: TFunction, from: string, until?: string | null) {
  const end = until ? formatDisplayDay(until) : t(($) => $.studio.noEndDate);
  return `${formatDisplayDay(from)} – ${end}`;
}

export function formatAvailabilityHours(t: TFunction, rule: AvailabilityRule, unknownDay = "") {
  const days = rule.weekdays.map((day) => {
    const weekday = isoWeekdays[day - 1];
    return weekday ? t(($) => $.studio.days[weekday]) : unknownDay;
  });
  return `${days.join(", ")} · ${formatDisplayClock(rule.local_start)}–${formatDisplayClock(rule.local_end)}`;
}
