import { RepeatIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@ftksaas/ui/components/badge";
import { Progress } from "@ftksaas/ui/components/progress";
import { cn } from "@ftksaas/ui/lib/utils";
import { ReadRetryButton } from "./read-retry-button";
import type { ScheduleEvent } from "@/features/schedule/schedule-view";

export function ScheduleDayHeading({
  weekday,
  day,
  isToday,
}: {
  weekday: string;
  day: string;
  isToday: boolean;
}) {
  return (
    <span className="flex flex-col items-center gap-0.5 py-1.5 text-xs/[1.2] text-muted-foreground">
      <span>{weekday}</span>
      {isToday ? (
        <Badge className="size-6.5 rounded-full p-0">
          <strong className="text-sm leading-none">{day}</strong>
        </Badge>
      ) : (
        <strong className="grid size-6.5 place-items-center text-sm text-foreground">{day}</strong>
      )}
    </span>
  );
}

export function ScheduleEventLabel({
  event,
  unread,
  timeText,
  title,
}: {
  event?: ScheduleEvent;
  unread?: boolean;
  timeText: string;
  title: string;
}) {
  const { t } = useTranslation();
  const state = event?.state;
  const showCapacity =
    event && state !== "cancelled" && event.reserved !== null && event.capacity !== null
      ? { reserved: event.reserved, capacity: event.capacity }
      : undefined;
  const compact = event?.canChange && Date.parse(event.end) - Date.parse(event.start) < 45 * 60_000;
  const initials = event?.instructor
    ?.split(" · ")
    .map((name) =>
      name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join(""),
    )
    .join(" · ");

  return (
    <span
      data-schedule-event-id={event?.id}
      className="flex min-w-0 flex-col overflow-hidden px-1 pt-1 text-left min-[901px]:px-1.5"
    >
      <span className="flex min-w-0 shrink-0 items-baseline gap-0.5 text-muted-foreground">
        <span className="min-w-0 flex-1 truncate text-xs/[1.3] tabular-nums">
          {timeText.replace(/\s*–\s*/g, " - ")}
          {state === "cancelled" && ` · ${t(($) => $.schedule.cancelledShort)}`}
        </span>
        {event?.weekly && state !== "cancelled" && !unread && (
          <RepeatIcon aria-hidden className="size-2.75 shrink-0 self-center opacity-60" />
        )}
        {initials && !unread && (
          <span aria-hidden className="max-w-[24%] shrink-0 truncate text-[0.625rem] font-semibold">
            {initials}
          </span>
        )}
        {unread && (
          // The card is the button: pressing it reads the session again.
          <RepeatIcon aria-hidden className="size-3.5 shrink-0 self-center text-destructive" />
        )}
      </span>
      {event?.kind === "event" && (
        <span className="sr-only">{t(($) => $.schedule.eventLabel)} </span>
      )}
      <span
        className={cn(
          "shrink-0 truncate text-[0.8125rem]/[1.3] font-medium",
          state === "cancelled" && "line-through",
        )}
      >
        {event?.discipline && title !== event.discipline && (
          <span className="font-normal">{event.discipline} · </span>
        )}
        <span>{title}</span>
      </span>
      {event && (
        <>
          <span
            className={cn(
              "flex min-w-0 shrink-0 items-center gap-1.5 text-xs/[1.3] text-muted-foreground tabular-nums",
              compact && "sr-only",
            )}
          >
            {event.kind === "event" && (
              <Badge aria-hidden variant="outline" className="px-1.5">
                {t(($) => $.schedule.eventLabel)}
              </Badge>
            )}
            {event.room && <span className="max-w-[55%] min-w-0 truncate">{event.room}</span>}
            {showCapacity && (
              <>
                {event.room && <span aria-hidden>·</span>}
                {showCapacity.capacity > 0 && (
                  <Progress
                    className="max-w-7 min-w-2 flex-1 **:data-[slot=progress-indicator]:rounded-full **:data-[slot=progress-track]:h-1"
                    aria-label={t(($) => $.schedule.capacity)}
                    value={Math.min(showCapacity.reserved, showCapacity.capacity)}
                    maxValue={showCapacity.capacity}
                  />
                )}
                <span className="shrink-0">
                  {t(($) => $.schedule.occupancyCompact, showCapacity)}
                </span>
                {showCapacity.capacity > 0 && showCapacity.reserved >= showCapacity.capacity && (
                  <Badge variant="outline" className="px-1.5">
                    {t(($) => $.schedule.full)}
                  </Badge>
                )}
              </>
            )}
          </span>
          <span className="sr-only">
            {event.instructor}{" "}
            {state && state !== "cancelled"
              ? event.past
                ? t(($) => $.schedule.past)
                : t(($) => $.schedule.sessionStates[state])
              : null}
            {event.weekly ? `, ${t(($) => $.schedule.weekly)}` : ""}
            {event.draft ? `, ${t(($) => $.schedule.draft)}` : ""}
            {unread ? `, ${t(($) => $.people.retry)}` : ""}
          </span>
        </>
      )}
    </span>
  );
}

export function ScheduleInstructorSummary({
  name,
  sessions,
  conflicts,
  period,
  onRetry,
}: {
  name: string;
  sessions?: { count: number; minutes: number };
  /** Undefined until the instructor's hours and leave are read. */
  conflicts?: number;
  period: "week" | "day";
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={name}
      className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1 border-t px-5 py-2 text-[0.8125rem]/[1.5] text-muted-foreground tabular-nums"
    >
      <span className="font-medium text-foreground">{name}</span>
      {sessions && (
        <span>
          {t(($) => $.schedule.instructorLoad[period], {
            count: sessions.count,
            hours: Math.floor(sessions.minutes / 60),
            minutes: sessions.minutes % 60,
          })}
        </span>
      )}
      {sessions && conflicts !== undefined && (
        <span className={cn(conflicts > 0 && "text-destructive")}>
          {conflicts > 0
            ? t(($) => $.schedule.instructorConflicts, { count: conflicts })
            : t(($) => $.schedule.instructorNoConflict)}
        </span>
      )}
      {onRetry && <ReadRetryButton onPress={onRetry} />}
    </div>
  );
}
