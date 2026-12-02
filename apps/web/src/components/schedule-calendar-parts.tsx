import { useTranslation } from "react-i18next";
import { Badge } from "@ftksaas/ui/components/badge";
import { Progress } from "@ftksaas/ui/components/progress";
import { cn } from "@ftksaas/ui/lib/utils";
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
        <Badge className="size-[1.625rem] rounded-full p-0">
          <strong className="text-sm leading-none">{day}</strong>
        </Badge>
      ) : (
        <strong className="grid size-[1.625rem] place-items-center text-sm text-foreground">
          {day}
        </strong>
      )}
    </span>
  );
}

export function ScheduleEventLabel({
  event,
  timeText,
  title,
}: {
  event?: ScheduleEvent;
  timeText: string;
  title: string;
}) {
  const { t } = useTranslation();
  const state = event?.state;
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
    <span className="flex min-w-0 flex-col overflow-hidden px-1 pt-1 text-left min-[901px]:px-1.5">
      <span className="flex min-w-0 shrink-0 items-baseline gap-0.5 text-muted-foreground">
        <span className="min-w-0 flex-1 truncate text-[0.6875rem]/[1.42] tabular-nums min-[901px]:text-xs/[1.3]">
          {timeText}
          {event?.kind === "event" && ` · ${t(($) => $.schedule.eventLabel)}`}
          {state === "cancelled" && ` · ${t(($) => $.schedule.sessionStates.cancelled)}`}
        </span>
        {initials && (
          <span aria-hidden className="max-w-[24%] shrink-0 truncate text-[0.625rem] font-semibold">
            {initials}
          </span>
        )}
      </span>
      <span
        className={cn(
          "shrink-0 truncate text-[0.8125rem]/[1.3] font-medium",
          state === "cancelled" && "line-through",
        )}
      >
        {title}
      </span>
      {event && (
        <>
          <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-xs/[1.3] text-muted-foreground tabular-nums">
            {event.room && <span className="max-w-[55%] shrink-0 truncate">{event.room}</span>}
            {event.state !== "cancelled" && event.reserved !== null && event.capacity !== null && (
              <>
                {event.room && <span aria-hidden>·</span>}
                {event.capacity > 0 && (
                  <Progress
                    className="max-w-7 min-w-2 flex-1 [&_[data-slot=progress-track]]:h-1"
                    aria-label={t(($) => $.schedule.capacity)}
                    value={event.reserved}
                    maxValue={event.capacity}
                  />
                )}
                <span className="shrink-0 max-[900px]:sr-only">
                  {t(($) => $.schedule.occupancy, {
                    reserved: event.reserved,
                    capacity: event.capacity,
                  })}
                </span>
              </>
            )}
          </span>
          <span className="sr-only">
            {event.instructor}{" "}
            {state && state !== "cancelled" ? t(($) => $.schedule.sessionStates[state]) : null}
            {event.draft ? `, ${t(($) => $.schedule.draft)}` : ""}
          </span>
        </>
      )}
    </span>
  );
}
