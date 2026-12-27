// Presentation only. Keep date arithmetic, form values and wire timestamps in
// their existing representations rather than reading them back from UI labels.
export function createDisplayDateTimeFormat(
  locales: Intl.LocalesArgument,
  options: Intl.DateTimeFormatOptions,
) {
  const { dateStyle, timeStyle, ...fields } = options;
  delete fields.timeZoneName;
  if (dateStyle || (fields.year && fields.month && fields.day)) {
    Object.assign(fields, { day: "numeric", month: "short", year: "numeric" });
  }
  if (timeStyle || (fields.hour && fields.minute)) {
    delete fields.hour12;
    delete fields.second;
    delete fields.fractionalSecondDigits;
    delete fields.dayPeriod;
    Object.assign(fields, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  }
  return new Intl.DateTimeFormat(locales, fields);
}

export function formatDisplayDay(value: string) {
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) return "—";
  return createDisplayDateTimeFormat("tr-TR", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

export function formatDisplayClock(value: string) {
  return value.slice(0, 5);
}

export function formatDisplayLocalMinute(value: string) {
  const [day, clock] = value.split("T");
  return day && clock ? `${formatDisplayDay(day)} ${formatDisplayClock(clock)}` : "—";
}
