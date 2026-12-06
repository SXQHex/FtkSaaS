export function lessonRequestDateFormat(timeZone: string) {
  const weekday = new Intl.DateTimeFormat("tr-TR", { weekday: "short", timeZone });
  const day = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", timeZone });
  const time = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit", timeZone });
  return {
    requestedDay: (start: Date) => `${weekday.format(start)} ${day.format(start)}`,
    createdDay: (created: Date) => day.format(created),
    interval: (start: Date, end: Date) => time.formatRange(start, end),
  };
}
