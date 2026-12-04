import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
import {
  InstructorSessionTimeline,
  type InstructorSessionRow,
} from "../../components/instructor-session-timeline";

export interface InstructorScheduleDay {
  id: string;
  label: string;
  today: boolean;
  rows: InstructorSessionRow[];
}

export function InstructorScheduleView({
  timezone,
  days,
  range,
  summary,
  state,
  notice,
  onPrevious,
  onNext,
  onCurrent,
  onOpen,
}: {
  timezone?: string;
  days: InstructorScheduleDay[];
  range?: string;
  summary?: string;
  state: "pending" | "error" | "ready";
  notice?: ReactNode;
  onPrevious: () => void;
  onNext: () => void;
  onCurrent: () => void;
  onOpen?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const loading = t(($) => $.instructorSchedule.loading);
  return (
    <div className="@container flex min-w-0 flex-col gap-4 p-4 pt-5 md:px-8 md:pb-6">
      <header className="flex flex-wrap items-end justify-between gap-x-3 gap-y-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-[1.25] font-semibold tracking-tight">
            {t(($) => $.instructorSchedule.title)}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(($) => $.instructorSchedule.description)}
          </p>
        </div>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={t(($) => $.instructorSchedule.region)}
        >
          <Button size="sm" variant="outline" onPress={onCurrent} isDisabled={!timezone}>
            {t(($) => $.instructorSchedule.thisWeek)}
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label={t(($) => $.instructorSchedule.previous)}
            onPress={onPrevious}
            isDisabled={!timezone}
          >
            <ChevronLeftIcon aria-hidden="true" className="rtl:rotate-180" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label={t(($) => $.instructorSchedule.next)}
            onPress={onNext}
            isDisabled={!timezone}
          >
            <ChevronRightIcon aria-hidden="true" className="rtl:rotate-180" />
          </Button>
        </div>
      </header>
      {timezone && (
        <p className="text-[0.8125rem] text-muted-foreground">
          {t(($) => $.instructorToday.timezone, { timezone })}
        </p>
      )}
      <Card className="min-w-0 gap-2 pb-0" aria-busy={state === "pending"}>
        <CardHeader>
          <CardTitle>
            <h2>{range ?? t(($) => $.instructorSchedule.region)}</h2>
          </CardTitle>
          {summary && <CardDescription>{summary}</CardDescription>}
        </CardHeader>
        {state === "pending" && (
          <CardContent className="pb-4">
            <MemberReadSkeleton label={loading} />
          </CardContent>
        )}
        {state === "error" && <CardContent className="pb-4">{notice}</CardContent>}
        {state === "ready" && (
          <CardContent className="divide-y divide-border px-0">
            {days.map((day) => (
              <section key={day.id} aria-labelledby={`instructor-day-${day.id}`} className="pt-2">
                <h3
                  id={`instructor-day-${day.id}`}
                  className="px-5 pb-1 text-xs font-medium text-muted-foreground tabular-nums"
                >
                  <time dateTime={day.id}>{day.label}</time>
                  {day.today && <> · {t(($) => $.instructorSchedule.today)}</>}
                </h3>
                {day.rows.length > 0 ? (
                  <InstructorSessionTimeline label={day.label} rows={day.rows} onOpen={onOpen} />
                ) : (
                  <p className="px-5 pb-2 text-muted-foreground">
                    {t(($) => $.instructorSchedule.emptyDay)}
                  </p>
                )}
              </section>
            ))}
          </CardContent>
        )}
      </Card>
      {state !== "error" && notice}
    </div>
  );
}
