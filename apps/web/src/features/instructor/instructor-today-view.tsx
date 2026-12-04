import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDaysIcon } from "lucide-react";
import {
  InstructorSessionTimeline,
  type InstructorSessionRow,
} from "../../components/instructor-session-timeline";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { Skeleton } from "@ftksaas/ui/components/skeleton";

export interface InstructorTodayData {
  date: string;
  timezone: string;
  metrics: {
    today: { value: string | null; detail: string };
    pending: { value: string | null; detail: string };
    week: { value: string | null; detail: string };
    earnings: { value: string | null; detail: string; label: string };
  };
  today: InstructorSessionRow[] | null;
  next: InstructorSessionRow[] | null;
  attendanceHint: string;
}
export function InstructorTodayView({
  data,
  calendarLoading,
  notice,
  onSchedule,
  onOpen,
}: {
  data: InstructorTodayData;
  calendarLoading: boolean;
  notice?: ReactNode;
  onSchedule?: () => void;
  onOpen?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const metricLabels = {
    today: t(($) => $.instructorToday.metrics.today),
    pending: t(($) => $.instructorToday.metrics.pending),
    week: t(($) => $.instructorToday.metrics.week),
    earnings: data.metrics.earnings.label,
  };
  return (
    <div className="@container flex min-w-0 flex-col gap-4 p-4 pt-5 md:px-8 md:pb-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl leading-[1.25] font-semibold tracking-tight">
            {t(($) => $.instructorToday.title)}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{data.date}</p>
        </div>
        <Button variant="outline" isDisabled={!onSchedule} onPress={onSchedule}>
          <CalendarDaysIcon data-icon="inline-start" />
          {t(($) => $.instructorToday.schedule)}
        </Button>
      </header>
      <div className="grid min-w-0 grid-cols-2 gap-3 @3xl:grid-cols-4">
        {(["today", "pending", "week", "earnings"] as const).map((key) => (
          <Card key={key} size="sm" className="min-w-0 py-3">
            <CardHeader className="gap-1">
              <CardDescription className="text-xs leading-4">{metricLabels[key]}</CardDescription>
              {calendarLoading && key !== "earnings" ? (
                <Skeleton aria-hidden="true" className="h-8 w-20 motion-reduce:animate-none" />
              ) : (
                <>
                  <CardTitle className="text-xl leading-6 wrap-anywhere tabular-nums">
                    {data.metrics[key].value ?? "—"}
                  </CardTitle>
                  <CardDescription className="text-xs leading-4">
                    {data.metrics[key].detail}
                  </CardDescription>
                </>
              )}
            </CardHeader>
          </Card>
        ))}
      </div>
      <p className="text-[0.8125rem] text-muted-foreground">{data.timezone}</p>
      {(["today", "next"] as const).map((key) => (
        <Card key={key} className="min-w-0 gap-2 pb-0">
          <CardHeader>
            <CardTitle>
              <h2>{t(($) => $.instructorToday.sections[key])}</h2>
            </CardTitle>
            {key === "today" && <CardDescription>{data.attendanceHint}</CardDescription>}
          </CardHeader>
          <CardContent className="px-0">
            {calendarLoading ? (
              key === "today" ? (
                <Skeleton
                  role="progressbar"
                  aria-label={t(($) => $.instructorSchedule.loading)}
                  className="mx-5 my-3 h-12 motion-reduce:animate-none"
                />
              ) : (
                <Skeleton
                  aria-hidden="true"
                  className="mx-5 my-3 h-12 motion-reduce:animate-none"
                />
              )
            ) : data[key] === null ? (
              <p role="status" className="px-5 pt-1 pb-4 text-sm text-muted-foreground">
                {t(($) => $.instructorToday.unread)}
              </p>
            ) : data[key].length === 0 ? (
              <p className="px-5 pt-1 pb-4 text-sm text-muted-foreground">
                {t(($) => $.instructorToday.empty[key])}
              </p>
            ) : (
              <InstructorSessionTimeline
                label={t(($) => $.instructorToday.sections[key])}
                rows={data[key]}
                onOpen={onOpen}
              />
            )}
          </CardContent>
        </Card>
      ))}
      <p className="text-sm text-muted-foreground">{t(($) => $.instructorToday.privacy)}</p>
      {notice}
    </div>
  );
}
