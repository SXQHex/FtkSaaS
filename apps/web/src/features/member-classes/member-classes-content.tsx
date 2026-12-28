import { useReadyDisplayTimeZone } from "../../lib/display-time-zone";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import {
  memberClassWeek,
  readMemberClasses,
  readMemberNextLesson,
  type MemberClass,
} from "./member-classes-read";
import { MemberClassesView } from "./member-classes-view";
import { MemberClassEditor } from "./member-class-editor";
import type { ClassAction } from "./member-class-command";
import { CancelReservation } from "../member-profile/cancel-reservation";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card, CardContent } from "@ftksaas/ui/components/card";
export function MemberClassesContent({
  scope,
  personId,
  timezone: centerTimezone,
  onLockChange,
}: {
  scope: ClientScope;
  personId: string;
  timezone: string;
  onLockChange: (locked: boolean) => void;
}) {
  const timezone = useReadyDisplayTimeZone(centerTimezone);
  const { t, i18n } = useTranslation(),
    queries = useQueryClient(),
    router = useRouter();
  const [now] = useState(() => new Date().toISOString()),
    [offset, setOffset] = useState(0),
    [selected, setSelected] = useState(""),
    [locked, setLocked] = useState(false),
    [target, setTarget] = useState<{ row: MemberClass; action: ClassAction | "cancel" }>();
  const prefix = ["member-classes", scope.accountId, scope.orgId, scope.centerId, personId];
  const locale = i18n.language;
  const period = useQuery({
    queryKey: [...prefix, "week", timezone, now, offset, locale],
    queryFn: () => memberClassWeek(timezone!, now, offset, locale),
    enabled: !!timezone,
    retry: false,
  });
  const lessons = useQuery({
    queryKey: [...prefix, "lessons", period.data?.interval],
    queryFn: (readContext) => readMemberClasses(scope, period.data!.interval, readContext),
    enabled: !!period.data,
    retry: false,
  });
  const next = useQuery({
    queryKey: [...prefix, "next"],
    queryFn: (context) => readMemberNextLesson(scope, personId, context),
    retry: false,
  });
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const accessLost = useCallback(
    (cause: unknown) => {
      const lost =
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(cause.code)) ||
        (cause instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(cause.message));
      if (lost) void router.invalidate();
      return lost;
    },
    [router],
  );
  useEffect(() => {
    for (const cause of [period.error, lessons.error, next.error]) if (cause) accessLost(cause);
  }, [period.error, lessons.error, next.error, accessLost]);
  const frame = period.data;
  const day =
    frame?.days.find((value) => value.id === selected) ??
    frame?.days.find((value) => value.today) ??
    frame?.days[0];
  const startsOn = (row: MemberClass, date: NonNullable<typeof day>) => {
    const epoch = Date.parse(row.starts_at);
    return epoch >= date.starts && epoch < date.ends;
  };
  const time = createDisplayDateTimeFormat({ timeStyle: "short", timeZone: timezone }, locale);
  const dateTime = createDisplayDateTimeFormat(
    {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    },
    locale,
  );
  const rows = !lessons.isError ? lessons.data : undefined;
  const nextLesson = !next.isError ? next.data : undefined;
  const nextTitle =
    nextLesson &&
    rows?.find(
      (row) =>
        row.id === nextLesson.session_id &&
        Date.parse(row.starts_at) === Date.parse(nextLesson.starts_at) &&
        row.member_lesson.own_reservation?.state === "active",
    )?.title;
  async function refresh() {
    await invalidateMemberReservationViews(queries, scope, personId);
    await lessons.refetch({ throwOnError: true });
  }
  function choose(row: MemberClass, action: ClassAction | "cancel") {
    if (!locked) setTarget({ row: structuredClone(row), action });
  }
  return (
    <>
      <MemberClassesView
        locked={locked}
        loading={period.isPending || (!period.isError && lessons.isPending)}
        range={frame?.range ?? t(($) => $.memberClasses.unknown)}
        days={(frame?.days ?? []).map((value) => ({
          ...value,
          hasClasses: !!rows?.some((row) => startsOn(row, value)),
        }))}
        selectedDay={day?.id ?? ""}
        onDay={(value) => {
          if (!locked) setSelected(value);
        }}
        onWeek={(direction) => {
          if (!locked) {
            setSelected("");
            setOffset((value) => (direction === 0 ? 0 : value + direction));
          }
        }}
        rows={
          rows
            ? rows
                .filter((row) => day && startsOn(row, day))
                .map((row) => {
                  const d = row.member_lesson,
                    own = d.own_reservation?.state === "active",
                    waiting =
                      d.own_waitlist && ["waiting", "offered"].includes(d.own_waitlist.state),
                    offer = d.own_waitlist?.offer?.state === "active",
                    full = row.capacity.remaining === 0,
                    open = d.booking_window.state === "open";
                  const action: ClassAction | "cancel" | undefined = own
                    ? "cancel"
                    : offer
                      ? "accept"
                      : waiting
                        ? "leave"
                        : open
                          ? full
                            ? d.waitlist_enabled
                              ? "join"
                              : undefined
                            : "book"
                          : undefined;
                  return {
                    id: row.id,
                    startsAt: row.starts_at,
                    booked: own,
                    available: !own && !offer && !waiting && open && !full,
                    time: time.format(new Date(row.starts_at)),
                    duration: t(($) => $.memberClasses.duration, {
                      count: Math.round(
                        (Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000,
                      ),
                    }),
                    title: row.title,
                    priorityBooking: own && d.own_reservation?.mode === "priority",
                    metadata: [
                      d.instructor_labels.join(" · ") ||
                        t(($) => $.memberClasses.unassignedInstructor),
                      d.room_labels.join(" · ") || t(($) => $.memberClasses.unassignedRoom),
                      d.format === "private"
                        ? t(($) => $.memberClasses.private)
                        : t(($) => $.memberClasses.group),
                    ].join(" · "),
                    state: own
                      ? t(($) => $.memberClasses.booked)
                      : offer
                        ? t(($) => $.memberClasses.offer)
                        : waiting
                          ? t(($) => $.memberClasses.waiting)
                          : !open
                            ? t(($) => $.memberClasses.window[d.booking_window.state])
                            : full
                              ? t(($) => $.memberClasses.full)
                              : t(($) => $.memberClasses.available, {
                                  count: row.capacity.remaining,
                                }),
                    hint:
                      full && !d.waitlist_enabled
                        ? t(($) => $.memberClasses.waitlistOff)
                        : undefined,
                    action: action
                      ? {
                          label:
                            action === "cancel"
                              ? t(($) => $.memberClasses.cancelBooking)
                              : action === "accept"
                                ? t(($) => $.memberClasses.offer)
                                : t(($) => $.memberClasses[action]),
                          muted: action === "cancel" || action === "leave",
                          disabled: locked,
                          onPress: () => choose(row, action),
                        }
                      : undefined,
                  };
                })
            : null
        }
        policy={t(($) => $.memberClasses.policyHint)}
        notes={
          nextLesson && (
            <Card className="gap-0 py-0 shadow-none">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <p>
                  <strong>{t(($) => $.memberClasses.nextLesson)}</strong>{" "}
                  {nextTitle && <>{nextTitle}, </>}
                  <time dateTime={nextLesson.starts_at}>
                    {dateTime.format(new Date(nextLesson.starts_at))}
                  </time>
                </p>
                <LinkButton
                  variant="outline"
                  className="border-border px-3 shadow-xs"
                  href={`/member/reservations?${new URLSearchParams({
                    org: scope.orgId,
                    center: scope.centerId,
                    session: nextLesson.session_id,
                  })}`}
                  isDisabled={locked}
                >
                  {t(($) => $.memberReservations.links.reservations)}
                </LinkButton>
              </CardContent>
            </Card>
          )
        }
        notice={
          (period.isError || lessons.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.memberClasses.sourceError)}</AlertDescription>
            </Alert>
          )
        }
        refreshControl={
          <Button
            variant="outline"
            className="self-start"
            isDisabled={locked || period.isFetching || lessons.isFetching}
            onPress={() => {
              if (period.isError) void period.refetch();
              else void lessons.refetch();
              void next.refetch();
            }}
          >
            {t(($) => $.memberClasses.refresh)}
          </Button>
        }
      />
      {target && target.action !== "cancel" && (
        <MemberClassEditor
          key={`${target.row.id}:${target.action}`}
          scope={scope}
          personId={personId}
          before={target.row}
          action={target.action}
          timezone={timezone ?? centerTimezone}
          onSaved={refresh}
          onClose={() => {
            if (!locked) setTarget(undefined);
          }}
          onReload={() => {
            if (!locked) {
              setTarget(undefined);
              void refresh().catch(accessLost);
            }
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
        />
      )}
      {target?.action === "cancel" && target.row.member_lesson.own_reservation && (
        <CancelReservation
          scope={scope}
          personId={personId}
          reservationId={target.row.member_lesson.own_reservation.id}
          sessionId={target.row.id}
          label={target.row.title}
          sourceAvailable
          onClose={() => setTarget(undefined)}
          onRefresh={async () => {
            await lessons.refetch({ throwOnError: true });
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
        />
      )}
    </>
  );
}
