import { useDisplayDateTimeFormat, useDisplayTimeZone } from "../../lib/display-time-zone";
import { OfferPanel } from "../earnings/offer-panel";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { firstWeekday } from "../../i18n/week";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import { getTemporal } from "../../lib/temporal";
import type { InstructorSessionRow } from "../../components/instructor-session-timeline";
import { instructorPeriod, instructorRoomLabel } from "./instructor-read";
import { instructorCalendarQuery } from "./instructor-query";
import { useInstructorScope } from "./use-instructor-scope";
import { InstructorScheduleView, type InstructorScheduleDay } from "./instructor-schedule-view";

export function InstructorScheduleContent({
  scope,
  week,
  onWeek,
  onOpen,
}: {
  scope: ClientScope;
  week: number;
  onWeek: (week: number) => void;
  onOpen: (id: string) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const weekStart = firstWeekday(locale);
  const router = useRouter();
  const { center, identity, self } = useInstructorScope(scope);
  const personId = self?.instructor ? identity?.person_id : undefined;
  const displayTimeZone = useDisplayTimeZone();
  const timezone = center ? (displayTimeZone ?? center.timezone) : undefined;
  const enabled = Boolean(timezone && personId);
  const [now] = useState(() => new Date().toISOString());
  const period = useQuery({
    queryKey: ["instructor-week", timezone, locale, now, week],
    queryFn: async () => {
      const T = await getTemporal();
      const result = await instructorPeriod(timezone!, weekStart, now, week);
      const start = T.PlainDate.from(result.start);
      const last = start.add({ days: 6 });
      const firstOptions: Intl.DateTimeFormatOptions = {
        day: "numeric",
        month: "short",
        year: last.year !== start.year ? "numeric" : undefined,
      };
      const range = `${start.toLocaleString(locale, firstOptions)} - ${last.toLocaleString(locale, { ...firstOptions, year: "numeric" })}`;
      const days = Array.from({ length: 7 }, (_, index) => {
        const date = start.add({ days: index });
        return {
          id: date.toString(),
          label: `${date.toLocaleString(locale, { weekday: "long" })}, ${date.toLocaleString(locale, { day: "numeric", month: "short" })}`,
          accessibleLabel: date.toLocaleString(locale, {
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
          today: date.toString() === result.today,
          start: date.toZonedDateTime(timezone!).epochMilliseconds,
          end: date.add({ days: 1 }).toZonedDateTime(timezone!).epochMilliseconds,
        };
      });
      return { ...result, range, days };
    },
    enabled,
    retry: false,
  });
  const query = useQuery({
    ...instructorCalendarQuery(scope, personId, period.data?.interval),
    enabled: enabled && !!period.data && !period.isError,
  });
  useEffect(() => {
    for (const error of [period.error, query.error])
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      )
        void router.invalidate();
  }, [period.error, query.error, router]);

  const entries = enabled && !query.isError ? query.data : undefined;
  const clock = displayDateTime({ timeStyle: "short", timeZone: timezone }, locale);
  const activeEntries = entries?.filter(({ session }) => session.state !== "cancelled");
  const summary =
    activeEntries &&
    t(($) => $.instructorSchedule.summary, {
      sessions: activeEntries.length,
      hours: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
        activeEntries.reduce(
          (hours, { session }) =>
            hours + (Date.parse(session.ends_at) - Date.parse(session.starts_at)) / 3_600_000,
          0,
        ),
      ),
    });
  const mapped = entries?.map(({ item, session }) => {
    const startsAt = Date.parse(session.starts_at);
    const cancelled = session.state === "cancelled";
    const closed = session.attendance_state === "closed";
    const room = instructorRoomLabel(
      session,
      t(($) => $.instructorToday.roomUnread),
      t(($) => $.instructorToday.roomUnassigned),
    );
    const row: InstructorSessionRow = {
      id: session.id,
      title: item.title,
      time: clock.format(startsAt),
      duration: t(($) => $.instructorToday.minutes, {
        count: (Date.parse(session.ends_at) - startsAt) / 60_000,
      }),
      context: [room, t(($) => $.instructorToday.members, { count: session.capacity.held })].join(
        " · ",
      ),
      state: cancelled
        ? t(($) => $.instructorToday.states.cancelled)
        : closed
          ? t(($) => $.instructorToday.states.closed)
          : t(($) => $.schedule.sessionStates[session.state]),
      action: t(($) => (closed || cancelled ? $.instructorToday.view : $.instructorToday.open)),
      closed: closed || cancelled,
    };
    return {
      row,
      startsAt,
      event: {
        id: row.id,
        title: [row.title, room, cancelled ? row.state : ""].filter(Boolean).join(" · "),
        start: session.starts_at,
        end: session.ends_at,
      },
    };
  });
  const days: InstructorScheduleDay[] =
    period.data?.days.map((day) => ({
      id: day.id,
      label: day.label,
      accessibleLabel: day.accessibleLabel,
      today: day.today,
      rows:
        mapped
          ?.filter(({ startsAt }) => startsAt >= day.start && startsAt < day.end)
          .map(({ row }) => row) ?? [],
    })) ?? [];
  const unread = !enabled || period.isError || query.isError;
  const notice = (
    <div className="space-y-3">
      {unread && (
        <Alert variant="destructive">
          <AlertDescription>
            {!timezone
              ? t(($) => $.instructorToday.chooseScope)
              : !personId
                ? t(($) => $.instructorToday.unavailable)
                : t(($) => $.instructorToday.unread)}
          </AlertDescription>
        </Alert>
      )}

      {enabled && (
        <Button
          variant="outline"
          isDisabled={period.isFetching || query.isFetching}
          onPress={() => {
            if (period.isError) void period.refetch();
            else if (period.data) void query.refetch();
          }}
        >
          {t(($) => $.instructorToday.retry)}
        </Button>
      )}
    </div>
  );
  return (
    <InstructorScheduleView
      timezone={enabled ? timezone : undefined}
      initialDate={period.data?.start}
      weekStart={weekStart}
      now={now}
      events={mapped?.map(({ event }) => event) ?? []}
      range={period.data?.range}
      summary={summary}
      days={days}
      state={unread ? "error" : entries ? "ready" : "pending"}
      offers={
        personId &&
        timezone && (
          <OfferPanel
            scope={scope}
            personId={personId}
            timezone={timezone}
            onAccessLost={(error) => {
              if (
                error instanceof BackendError &&
                ["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED", "FORBIDDEN"].includes(
                  error.code,
                )
              ) {
                void router.invalidate();
                return true;
              }
              return false;
            }}
            onRefresh={async () => {
              if (period.data) await query.refetch({ throwOnError: true });
            }}
          />
        )
      }
      notice={notice}
      onPrevious={() => onWeek(week - 1)}
      onNext={() => onWeek(week + 1)}
      onCurrent={() => onWeek(0)}
      onOpen={onOpen}
    />
  );
}
