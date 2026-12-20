import { lazy, Suspense, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import trLocale from "@fullcalendar/react/locales/tr";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { LoadingProgress } from "@/components/loading-progress";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
import {
  InstructorSessionTimeline,
  type InstructorSessionRow,
} from "../../components/instructor-session-timeline";

const Calendar = lazy(() =>
  import("../../components/event-calendar").then((module) => ({ default: module.EventCalendar })),
);
const weekViews = ["timeGridWeek"];
const weekWidths = { timeGridWeek: "52rem" };

export interface InstructorScheduleDay {
  id: string;
  label: string;
  accessibleLabel: string;
  today: boolean;
  rows: InstructorSessionRow[];
}

export function InstructorScheduleView({
  timezone,
  initialDate,
  weekStart,
  now,
  events,
  days,
  range,
  summary,
  state,
  offers,
  notice,
  onPrevious,
  onNext,
  onCurrent,
  onOpen,
}: {
  timezone?: string;
  initialDate?: string;
  weekStart: number;
  now: string;
  events: { id: string; title: string; start: string; end: string }[];
  days: InstructorScheduleDay[];
  range?: string;
  summary?: string;
  state: "pending" | "error" | "ready";
  offers?: ReactNode;
  notice?: ReactNode;
  onPrevious: () => void;
  onNext: () => void;
  onCurrent: () => void;
  onOpen?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<"agenda" | "week">("agenda");
  const loading = t(($) => $.instructorSchedule.loading);
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-3 gap-y-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-tight">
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
          {offers}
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        {timezone && (
          <p className="text-[0.8125rem] text-muted-foreground">
            {t(($) => $.instructorToday.timezone, { timezone })}
          </p>
        )}
        <ToggleGroup
          variant="segmented"
          selectionMode="single"
          disallowEmptySelection
          aria-label={t(($) => $.schedule.viewLabel)}
          selectedKeys={[view]}
          onSelectionChange={(keys) => {
            const selected = [...keys][0];
            if (selected === "agenda" || selected === "week") setView(selected);
          }}
        >
          <ToggleGroupItem id="week">{t(($) => $.schedule.week)}</ToggleGroupItem>
          <ToggleGroupItem id="agenda">{t(($) => $.instructorSchedule.agenda)}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <Card
        className="min-w-0 gap-2 pb-0"
        aria-busy={state === "pending"}
        role="region"
        aria-label={t(($) => $.instructorSchedule.region)}
      >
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
        {state === "ready" &&
          (view === "week" && timezone && initialDate ? (
            <CardContent className="min-w-0">
              <Suspense fallback={<LoadingProgress className="min-h-12" label={loading} />}>
                <Calendar
                  key={`${timezone}:${initialDate}:${weekStart}`}
                  showToolbar={false}
                  initialView="timeGridWeek"
                  availableViews={weekViews}
                  viewMinWidths={weekWidths}
                  viewScrollHeight="min(65dvh,40rem)"
                  scrollRegionLabel={t(($) => $.schedule.week)}
                  timeZone={timezone}
                  initialDate={initialDate}
                  firstDay={weekStart % 7}
                  now={now}
                  locale={trLocale}
                  height="auto"
                  editable={false}
                  selectable={false}
                  droppable={false}
                  allDaySlot={false}
                  nowIndicator
                  events={events.map((event) => ({ ...event, interactive: Boolean(onOpen) }))}
                  eventClick={(info) => onOpen?.(info.event.id)}
                />
              </Suspense>
            </CardContent>
          ) : (
            <CardContent className="px-0">
              <ul className="divide-y divide-border" role="list">
                {days.map((day) => (
                  <li key={day.id} aria-label={day.accessibleLabel}>
                    <section aria-labelledby={`instructor-day-${day.id}`} className="pt-2">
                      <h3
                        id={`instructor-day-${day.id}`}
                        className="px-5 pb-1 text-xs font-medium text-muted-foreground tabular-nums"
                      >
                        <time dateTime={day.id}>{day.label}</time>
                        {day.today && <> · {t(($) => $.instructorSchedule.today)}</>}
                      </h3>
                      {day.rows.length > 0 ? (
                        <InstructorSessionTimeline
                          label={day.label}
                          rows={day.rows}
                          onOpen={onOpen}
                        />
                      ) : (
                        <p className="px-5 pb-2 text-muted-foreground">
                          {t(($) => $.instructorSchedule.emptyDay)}
                        </p>
                      )}
                    </section>
                  </li>
                ))}
              </ul>
            </CardContent>
          ))}
      </Card>
      {state !== "error" && notice}
    </div>
  );
}
