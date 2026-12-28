import { displayLocale } from "../i18n/instance";

// Presentation only. Keep date arithmetic, form values and wire timestamps in
// their existing representations rather than reading them back from UI labels.
export function createDisplayDateTimeFormat(
  options: Intl.DateTimeFormatOptions,
  locales: Intl.LocalesArgument = displayLocale(),
) {
  const { dateStyle, timeStyle, ...fields } = options;
  delete fields.timeZoneName;
  delete fields.second;
  delete fields.fractionalSecondDigits;
  if (dateStyle || (fields.year && fields.month && fields.day)) {
    Object.assign(fields, { day: "numeric", month: "short", year: "numeric" });
  }
  if (timeStyle || (fields.hour && fields.minute)) {
    delete fields.hour12;
    delete fields.hourCycle;
    delete fields.dayPeriod;
    Object.assign(fields, { hour: "2-digit", minute: "2-digit" });
  }
  return new Intl.DateTimeFormat(locales, fields);
}

export function formatDisplayDay(value: string) {
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) return "—";
  return createDisplayDateTimeFormat({
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

export function formatDisplayClock(value: string) {
  const minute = value.slice(0, 5);
  if (minute === "24:00") return minute;
  const date = new Date(`1970-01-01T${minute}:00Z`);
  return Number.isFinite(date.getTime())
    ? createDisplayDateTimeFormat({ hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(
        date,
      )
    : minute;
}

export function formatDisplayDateRange(start: string, end: string) {
  return `${formatDisplayDay(start)} – ${formatDisplayDay(end)}`;
}

export function formatDisplayLocalMinute(value: string) {
  const [day, clock] = value.split("T");
  return day && clock ? `${formatDisplayDay(day)} ${formatDisplayClock(clock)}` : "—";
}

/** Bir anın verilen saat dilimindeki takvim günü (`YYYY-AA-GG`); gösterim değil, API ve form değeridir. */
export function localDay(instant: string | Date, timeZone: string) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date(instant));
}
