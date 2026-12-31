import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { getTemporal } from "../../lib/temporal";
import { useTranslation } from "react-i18next";
import { PlusIcon } from "lucide-react";
import { cn } from "@ftksaas/ui/lib/utils";
import trLocale from "@fullcalendar/react/locales/tr";
import type {
  EventInput,
  EventDisplayInfo,
  DayHeaderInfo,
  EventDropInfo,
  EventResizeDoneInfo,
  DatesSetInfo,
  CalendarOptions,
} from "@fullcalendar/react";
import { Button } from "@ftksaas/ui/components/button";
import { CalendarXIcon } from "lucide-react";
import { Tooltip, TooltipTrigger } from "@ftksaas/ui/components/tooltip";
import { ReadRetryButton } from "../../components/read-retry-button";
import { Card, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Badge } from "@ftksaas/ui/components/badge";
import type { SessionFormat } from "@ftksaas/api-contracts";
import type { ScheduleUnavailable } from "./schedule-availability";
import { instructorPeriod } from "./schedule-presentation";
import { ScheduleCancelledSheet } from "./schedule-cancelled-sheet";
import { LoadingProgress } from "@/components/loading-progress";
import {
  ScheduleDayHeading,
  ScheduleEventLabel,
  ScheduleInstructorSummary,
} from "@/components/schedule-calendar-parts";

const Calendar = lazy(() =>
  import("../../components/event-calendar").then((module) => ({ default: module.EventCalendar })),
);
const availableViews = ["timeGridWeek", "timeGridDay"];
const calendarLocales = [trLocale];
const filterClass =
  "w-38 max-w-full [&_[data-slot=native-select]]:ps-3 [&_[data-slot=native-select]:not(:focus-visible)]:border-(--control-outline-border) [&_[data-slot=native-select-icon]]:text-[#888]";
const viewMinWidths = { timeGridWeek: "var(--schedule-week-width)" };
const timeGridViews: CalendarOptions["views"] = {
  timeGrid: {
    tableHeaderClass: "bg-card [&_.border,&_.border-e]:border-x-transparent!",
    dayHeaderInnerClass: "m-0 flex flex-col pb-px",
    slotHeaderClass: "w-(--schedule-axis-width) justify-end border-transparent!",
    slotHeaderInnerClass:
      "w-(--schedule-axis-width) -translate-y-1/2 pe-2 text-end text-[0.6875rem] text-muted-foreground tabular-nums",
    columnEventClass: "mx-0.5 mb-0.5! rounded-md border border-y-border! border-e-border!",
    columnEventInnerClass: "min-w-0",
    columnEventAfterClass: ({ isEndResizable, isSelected }) =>
      isEndResizable && !isSelected
        ? "bottom-0! block! touch-none after:absolute after:bottom-0.5 after:left-1/2 after:h-0.5 after:w-4 after:-translate-x-1/2 after:rounded-full after:bg-muted-foreground after:opacity-0 group-hover:after:opacity-60"
        : "",
    blockEventClass: "group relative bg-(--fc-event-color) shadow-xs print:bg-white",
    nowIndicatorHeaderClass: "hidden",
    nowIndicatorLineClass: "schedule-now-line",
  },
};
export interface ScheduleChoice {
  id: string;
  label: string;
}
export interface ScheduleEvent {
  id: string;
  kind: "session" | "event";
  title: string;
  discipline?: string;
  start: string;
  end: string;
  room: string | null;
  /** Names repeat between rooms, so only the ids tell whether two sessions share one. */
  roomIds?: string[];
  instructor: string | null;
  state: "planned" | "occurred" | "cancelled" | null;
  format: SessionFormat | null;
  /** Belongs to a weekly series. */
  weekly?: boolean;
  canChange: boolean;
  past?: boolean;
  reserved: number | null;
  capacity: number | null;
  draft?: boolean;
}
export interface ScheduleDraftChange {
  id: string;
  start: string;
  end: string;
}
function ScheduleHeader({
  retry,
  offersAdd,
  onAdd,
}: {
  retry?: ReactNode;
  offersAdd?: boolean;
  onAdd?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance last:grow">
            {t(($) => $.schedule.title)}
          </h1>
          {retry}
        </div>
        <p className="text-sm leading-normal text-muted-foreground">
          {t(($) => $.schedule.description)}
        </p>
      </div>
      {offersAdd && (
        <Button className="has-data-[icon=inline-start]:pl-4" onPress={onAdd} isDisabled={!onAdd}>
          <PlusIcon data-icon="inline-start" />
          {t(($) => $.schedule.add)}
        </Button>
      )}
    </header>
  );
}

/** The page's own frame while its center and resources are read. */
export function ScheduleLoading({ offersAdd, work }: { offersAdd: boolean; work?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="schedule-page flex w-full min-w-0 max-w-304 flex-col gap-4">
      <ScheduleHeader offersAdd={offersAdd} />
      {work}
      <Card className="rounded-[0.75rem] py-0">
        <LoadingProgress
          className="h-136 items-start px-5 py-4"
          label={t(($) => $.schedule.loadingSources)}
        />
      </Card>
    </div>
  );
}

export function ScheduleView({
  events,
  cancelled = [],
  timezone,
  initialDate,
  now,
  rooms,
  instructors,
  room,
  instructor,
  state,
  refreshing = false,
  failed = false,
  replacing = false,
  locked = false,
  pending = 0,
  affectedMembers,
  notices = [],
  availability,
  onRetryAvailability,
  onRoom,
  onInstructor,
  onAdd,
  offersAdd = true,
  onEvent,
  onRange,
  onDraftChange,
  onDraftMoveRejected,
  onUndo,
  onSave,
  onRetry,
  onRetrySources,
  unread,
  work,
}: {
  events: ScheduleEvent[];
  /** Listed apart, because a replaced cancellation has no card. */
  cancelled?: ScheduleEvent[];
  timezone: string;
  initialDate: string;
  now?: string;
  rooms: ScheduleChoice[];
  instructors: ScheduleChoice[];
  room: string;
  instructor: string;
  state: "loading" | "ready" | "error";
  /** Rows stay visible while a background read replaces them. */
  refreshing?: boolean;
  /** The last read failed; verified rows may still be on screen, but moving them waits for a new read. */
  failed?: boolean;
  /** The rows belong to the previous filter. */
  replacing?: boolean;
  locked?: boolean;
  pending?: number;
  affectedMembers?: number;
  notices?: string[];
  /** The chosen instructor and when they cannot teach, once read. */
  availability?: {
    name: string;
    unavailable?: ScheduleUnavailable[];
    failed: boolean;
  };
  onRetryAvailability?: () => void;
  onRoom?: (id: string) => void;
  onInstructor?: (id: string) => void;
  onAdd?: () => void;
  /** False hides the button from someone who may not add, instead of disabling it. */
  offersAdd?: boolean;
  onEvent?: (id: string) => void;
  onRange?: (range: { start: string; end: string; timezone: string }) => void;
  onDraftChange?: (change: ScheduleDraftChange) => void;
  onDraftMoveRejected?: () => void;
  onUndo?: () => void;
  onSave?: () => void;
  /** Reads the calendar's rows again. */
  onRetry?: () => void;
  /** Reads the room and instructor lists again. */
  onRetrySources?: () => void;
  /** The row whose details could not be read; pressing it again reads them. */
  unread?: string;
  /** Pending work, above the calendar. */
  work?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const visibleRange = useRef<DatesSetInfo>(null);
  const [shownView, setShownView] = useState("timeGridWeek");
  const [listOpen, setListOpen] = useState(false);
  const cancelledLabel = t(($) => $.schedule.cancelledList.open, { count: cancelled.length });
  const lookup = useMemo(() => new Map(events.map((event) => [event.id, event])), [events]);
  const period = useMemo(
    () =>
      instructorPeriod(
        state === "ready" && !replacing ? events : undefined,
        availability?.unavailable,
        t,
      ),
    [events, state, replacing, availability?.unavailable, t],
  );
  const calendarEvents = useMemo<EventInput[]>(
    () =>
      state !== "ready"
        ? []
        : [
            ...events.map((event) => ({
              id: event.id,
              title: event.title,
              start: event.start,
              end: event.end,
              editable: event.state === "planned" && event.canChange,
              className: cn(
                event.kind === "event" && "[border-inline-start-style:dashed]",
                event.format === "private" && "border-s-4 [border-inline-start-style:double]",
                event.past || event.state === "occurred" || event.state === "cancelled"
                  ? "border-s-muted-foreground"
                  : "border-s-primary",
                event.draft && "border-dashed",
                event.canChange && "cursor-grab! hover:bg-accent! active:cursor-grabbing!",
                event.past && "cursor-default! text-muted-foreground! [box-shadow:none]!",
              ),
              color:
                event.state === "cancelled"
                  ? "transparent"
                  : event.past || event.state === "occurred"
                    ? "var(--muted)"
                    : event.draft || event.kind === "event"
                      ? "color-mix(in oklab, var(--primary) 6%, var(--card))"
                      : "var(--card)",
              contrastColor:
                event.past || event.state === "occurred" || event.state === "cancelled"
                  ? "var(--muted-foreground)"
                  : "var(--foreground)",
            })),
            ...period.ranges.map((range) => ({
              title: range.label,
              start: range.start,
              end: range.end,
              display: "background",
              className: "schedule-unavailable",
              color: "transparent",
              interactive: false,
              editable: false,
            })),
          ],
    [events, state, period.ranges],
  );
  const datesSet = useCallback(
    (info: DatesSetInfo) => {
      visibleRange.current = info;
      setShownView(info.view.type);
      onRange?.({
        start: info.start.toISOString(),
        end: info.end.toISOString(),
        timezone: info.timeZone,
      });
    },
    [onRange],
  );
  const select = useCallback(
    (info: { event: { id: string } }) => {
      if (!locked && lookup.has(info.event.id)) onEvent?.(info.event.id);
    },
    [locked, onEvent, lookup],
  );
  const change = useCallback(
    (info: EventDropInfo | EventResizeDoneInfo) => {
      if (
        locked ||
        !onDraftChange ||
        !info.event.start ||
        !info.event.end ||
        Date.parse(lookup.get(info.event.id)?.start ?? "") <= Date.now() ||
        info.event.start.getTime() <= Date.now()
      ) {
        info.revert();
        return;
      }
      onDraftChange({
        id: info.event.id,
        start: info.event.start.toISOString(),
        end: info.event.end.toISOString(),
      });
    },
    [locked, onDraftChange, lookup],
  );
  async function moveWithKeyboard(keyboard: KeyboardEvent<HTMLDivElement>) {
    const key = keyboard.key;
    if (
      !keyboard.shiftKey ||
      keyboard.altKey ||
      keyboard.ctrlKey ||
      keyboard.metaKey ||
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key) ||
      !(keyboard.target instanceof HTMLElement)
    )
      return;

    const card = keyboard.target.closest('[role="button"]');
    const label = card?.querySelector<HTMLElement>("[data-schedule-event-id]");
    const event = lookup.get(label?.dataset.scheduleEventId ?? "");
    const range = visibleRange.current;
    if (!card || !event?.canChange || !range || !onDraftChange || locked || failed || replacing)
      return;
    keyboard.preventDefault();
    const dayShift = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
    if (dayShift && range.view.type !== "timeGridWeek") {
      onDraftMoveRejected?.();
      return;
    }
    const container = keyboard.currentTarget;
    const originalStart = Date.parse(event.start),
      duration = Date.parse(event.end) - originalStart;
    const start = dayShift
      ? (await getTemporal()).Instant.from(event.start)
          .toZonedDateTimeISO(timezone)
          .add({ days: dayShift }).epochMilliseconds
      : originalStart + (key === "ArrowUp" ? -15 : 15) * 60_000;
    if (visibleRange.current !== range || document.activeElement !== card) return;
    if (
      originalStart <= Date.now() ||
      start <= Date.now() ||
      start < range.start.getTime() ||
      start + duration > range.end.getTime()
    ) {
      onDraftMoveRejected?.();
      return;
    }
    onDraftChange({
      id: event.id,
      start: new Date(start).toISOString(),
      end: new Date(start + duration).toISOString(),
    });
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== card) return;
      container
        .querySelector<HTMLElement>(`[data-schedule-event-id="${CSS.escape(event.id)}"]`)
        ?.closest<HTMLElement>('[role="button"]')
        ?.focus({ preventScroll: true });
    });
  }
  const dayOfMonth = useMemo(
    () => createDisplayDateTimeFormat({ day: "numeric", timeZone: timezone }, locale),
    [locale, timezone],
  );
  const dayHeader = useCallback(
    (info: DayHeaderInfo) => (
      <ScheduleDayHeading
        isToday={info.isToday}
        weekday={info.text}
        day={dayOfMonth.format(info.date)}
      />
    ),
    [dayOfMonth],
  );
  const content = useCallback(
    (info: EventDisplayInfo) => (
      <ScheduleEventLabel
        event={lookup.get(info.event.id)}
        unread={info.event.id === unread}
        timeText={info.timeText}
        title={info.event.title}
      />
    ),
    [lookup, unread],
  );
  return (
    <div
      className="schedule-page flex w-full min-w-0 max-w-304 flex-col gap-4"
      onKeyDownCapture={(event) => {
        void moveWithKeyboard(event).catch(() => onDraftMoveRejected?.());
      }}
    >
      <ScheduleHeader
        // A session opened by its address may lie outside the shown period.
        retry={
          unread &&
          !lookup.has(unread) && (
            <ReadRetryButton onPress={() => onEvent?.(unread)} isDisabled={locked} />
          )
        }
        offersAdd={offersAdd}
        onAdd={locked ? undefined : onAdd}
      />
      {work}
      <Card className="min-w-0 gap-0 rounded-[0.75rem] pt-0">
        <CardContent className="relative px-0" aria-busy={state === "loading" || refreshing}>
          {state === "error" && (
            <Empty>
              <EmptyDescription role="status">{t(($) => $.schedule.readError)}</EmptyDescription>
            </Empty>
          )}
          <Suspense
            fallback={
              <LoadingProgress
                className="h-136 items-start px-5 py-4"
                label={t(($) => $.schedule.loading)}
              />
            }
          >
            <Calendar
              key={timezone}
              // The calendar measures its columns after its first paint; the fade hides that jump.
              className={cn(
                "min-w-0 animate-in gap-0 fade-in-0 *:[[role=region]]:border-t",
                replacing && "opacity-60",
              )}
              initialDate={initialDate}
              now={now}
              timeZone={timezone}
              locale={locale}
              locales={calendarLocales}
              availableViews={availableViews}
              toolbarVariant="card"
              views={timeGridViews}
              borderless
              contentHeight="auto"
              viewScrollHeight="max(22rem, calc(100dvh - 17rem))"
              tableHeaderSticky
              viewMinWidths={viewMinWidths}
              scrollRegionLabel={t(($) => $.schedule.daysScroll)}
              initialScrollTargetClass="web1-calendar-initial-hour"
              initialScrollInset={8}
              slotLaneClass={(info) =>
                cn(
                  !info.isMinor && "border-t",
                  info.time?.milliseconds === 9 * 60 * 60 * 1000 && "web1-calendar-initial-hour",
                )
              }
              eventMinHeight={26}
              titleFormat={{ year: "numeric", month: "long", day: "numeric" }}
              dayHeaderFormat={{ weekday: "short" }}
              dayHeaderContent={dayHeader}
              allDaySlot={false}
              slotDuration="00:30:00"
              snapDuration="00:15:00"
              slotMinHeight={28}
              slotEventOverlap={false}
              slotHeaderInterval="01:00:00"
              slotHeaderFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
              scrollTime="09:00:00"
              nowIndicator
              eventInteractive
              editable={
                Boolean(onDraftChange) && !locked && !failed && !replacing && state === "ready"
              }
              eventResizableFromStart={false}
              eventDurationEditable={
                Boolean(onDraftChange) && !locked && !failed && !replacing && state === "ready"
              }
              events={calendarEvents}
              eventContent={content}
              eventClass="border-s-[3px] focus-visible:outline-2 focus-visible:outline-ring"
              dayLaneClass={(info) =>
                cn(
                  "border-s",
                  (info.isDisabled || info.dow === 0 || info.dow === 6) && "bg-muted/55",
                )
              }
              dayLaneInnerClass={(info) => (info.isStack ? "m-1" : "m-0")}
              eventClick={select}
              eventDrop={change}
              eventResize={change}
              datesSet={datesSet}
              todayText={t(($) => $.schedule.today)}
              weekTextLong={t(($) => $.schedule.week)}
              dayText={t(($) => $.schedule.day)}
              prevText={t(($) => $.schedule.previous)}
              nextText={t(($) => $.schedule.next)}
              noEventsText={t(($) => $.schedule.empty)}
              todayHint={t(($) => $.schedule.today)}
              prevHint={t(($) => $.schedule.previous)}
              nextHint={t(($) => $.schedule.next)}
              viewHint={(label) => label}
              beforeViews={
                availability && (
                  <ScheduleInstructorSummary
                    name={availability.name}
                    sessions={period.sessions}
                    conflicts={period.conflicts}
                    onRetry={availability.failed ? onRetryAvailability : undefined}
                    period={shownView === "timeGridDay" ? "day" : "week"}
                  />
                )
              }
              toolbarDisabled={locked}
              toolbarTitleAction={
                onRetry && <ReadRetryButton onPress={onRetry} isDisabled={locked || refreshing} />
              }
              toolbarContent={
                <>
                  <NativeSelect
                    size="md"
                    value={room}
                    aria-label={t(($) => $.schedule.room)}
                    disabled={locked || !onRoom}
                    onChange={(event) => onRoom?.(event.target.value)}
                    className={filterClass}
                  >
                    <NativeSelectOption value="">
                      {t(($) => $.schedule.allRooms)}
                    </NativeSelectOption>
                    {rooms.map((item) => (
                      <NativeSelectOption key={item.id} value={item.id}>
                        {item.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    size="md"
                    value={instructor}
                    aria-label={t(($) => $.schedule.instructor)}
                    disabled={locked || !onInstructor}
                    onChange={(event) => onInstructor?.(event.target.value)}
                    className={filterClass}
                  >
                    <NativeSelectOption value="">
                      {t(($) => $.schedule.allInstructors)}
                    </NativeSelectOption>
                    {instructors.map((item) => (
                      <NativeSelectOption key={item.id} value={item.id}>
                        {item.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  {onRetrySources && (
                    <ReadRetryButton onPress={onRetrySources} isDisabled={locked} />
                  )}
                </>
              }
            />
            {state === "loading" && (
              // Lies over the last hours, so the card keeps its height.
              <p
                role="status"
                className="absolute inset-x-0 bottom-0 animate-in bg-card px-5 py-2 text-sm text-muted-foreground delay-400 fade-in-0 fill-mode-backwards"
              >
                {t(($) => $.schedule.loading)}
              </p>
            )}
          </Suspense>
        </CardContent>
        <CardFooter className="flex flex-wrap justify-between gap-4 [.border-t]:pt-2.5">
          <span className="text-[0.8125rem] leading-normal text-muted-foreground">
            {t(($) => $.schedule.keyboardHint)}
          </span>
          <div className="ms-auto flex items-center gap-4">
            {pending > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[0.8125rem] leading-normal text-muted-foreground">
                <Badge
                  aria-hidden
                  variant="outline"
                  className="schedule-draft-mark h-2.5 w-3.5 rounded-[3px] border-dashed p-0"
                />
                {t(($) => $.schedule.draft)}
              </span>
            )}{" "}
            <TooltipTrigger>
              <Button
                variant="outline-subtle"
                size="icon-sm"
                className="-my-1"
                aria-label={cancelledLabel}
                isDisabled={locked || state !== "ready"}
                onPress={() => setListOpen(true)}
              >
                <CalendarXIcon />
              </Button>
              <Tooltip>{cancelledLabel}</Tooltip>
            </TooltipTrigger>
          </div>
        </CardFooter>
      </Card>
      <ScheduleCancelledSheet
        open={listOpen}
        period={shownView === "timeGridDay" ? "day" : "week"}
        events={cancelled}
        timezone={timezone}
        onClose={() => setListOpen(false)}
        onEvent={(id) => {
          setListOpen(false);
          onEvent?.(id);
        }}
      />
      {notices.map((notice, index) => (
        <Alert key={index} variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ))}
      {pending > 0 && (
        <Card
          role="region"
          aria-label={t(($) => $.schedule.unsaved)}
          className="sticky bottom-4 z-20 mx-auto w-fit max-w-full gap-0 rounded-[0.75rem] bg-popover py-2.5 shadow-lg"
        >
          <CardContent className="flex flex-wrap items-center justify-between gap-6 p-0 ps-4 pe-3">
            <p role="status" className="text-[0.8125rem] leading-normal">
              {affectedMembers === undefined
                ? t(($) => $.schedule.pending, { count: pending })
                : t(($) => $.schedule.pendingWithMembers, {
                    sessions: pending,
                    members: affectedMembers,
                  })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline-subtle"
                size="sm"
                onPress={onUndo}
                isDisabled={locked || !onUndo}
              >
                {t(($) => $.schedule.undo)}
              </Button>
              <Button size="sm" onPress={onSave} isDisabled={locked || !onSave}>
                {t(($) => $.schedule.saveDraft)}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
