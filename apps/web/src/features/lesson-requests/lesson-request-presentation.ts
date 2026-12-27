import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
export function lessonRequestDateFormat(timeZone: string) {
  const weekday = new Intl.DateTimeFormat("tr-TR", { weekday: "short", timeZone });
  const day = createDisplayDateTimeFormat({
    day: "numeric",
    month: "short",
    timeZone,
    year: "numeric",
  });
  const time = createDisplayDateTimeFormat({
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
  return {
    requestedDay: (start: Date) => `${weekday.format(start)} ${day.format(start)}`,
    createdDay: (created: Date) => day.format(created),
    interval: (start: Date, end: Date) => time.formatRange(start, end),
  };
}
