type WeekLocale = Intl.Locale & {
  getWeekInfo?(): { firstDay: number };
  readonly weekInfo?: { firstDay: number };
};

export function firstWeekday(language: string) {
  const locale: WeekLocale = new Intl.Locale(language);
  return (
    locale.getWeekInfo?.().firstDay ??
    locale.weekInfo?.firstDay ??
    (locale.maximize().region === "US" ? 7 : 1)
  );
}
