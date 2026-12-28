import { useDisplayDateTimeFormat, useReadyDisplayTimeZone } from "../../lib/display-time-zone";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import { getTemporal } from "../../lib/temporal";
import { useInstructorScope } from "./use-instructor-scope";
import { readInstructorSession, instructorAssigned, instructorRoomLabel } from "./instructor-read";
import { InstructorSessionView } from "./instructor-session-view";
import { SessionAttendanceController } from "../session-detail/session-attendance-controller";
import { scheduleInterval, ScheduleTimeError } from "../schedule/schedule-time";
import { scheduleCacheKeys, sessionScheduleFamilies } from "../schedule/schedule-cache";
import { sessionDetailKeys } from "../session-detail/session-detail-query";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
export function InstructorSessionContent({
  scope,
  sessionId,
  backLabel,
  onBack,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  sessionId: string;
  backLabel: string;
  onBack: () => void;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t, i18n } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const { workspace, center, identity, self } = useInstructorScope(scope, preservePending);
  const duties: ("instructor" | "assistant")[] = [];
  if (self?.instructor) duties.push("instructor");
  if (self?.assistant) duties.push("assistant");
  const personId = duties.length ? identity?.person_id : undefined;
  const prefix = [...scheduleCacheKeys.instructorSession(scope), personId, sessionId, duties];
  const query = useQuery({
    queryKey: prefix,
    queryFn: (readContext) =>
      readInstructorSession(scope, personId!, duties, sessionId, readContext),
    enabled: Boolean(!workspace.isError && center && personId),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [locked, setLocked] = useState(false),
    [day, setDay] = useState(""),
    [time, setTime] = useState(""),
    [offset, setOffset] = useState("");
  const timezone = useReadyDisplayTimeZone(center?.timezone);
  const wallKey = `${timezone ?? ""}|${day}|${time}`;
  const draftKey = `${wallKey}|${offset}`;
  const [startResult, setStartResult] = useState<{
    key: string;
    wallKey?: string;
    startAt?: string;
    choices?: { id: string; label: string }[];
    error?: string;
  }>();
  const currentStart = startResult?.key === draftKey ? startResult : undefined;
  const startAt = currentStart?.startAt,
    choices = startResult?.wallKey === wallKey ? (startResult.choices ?? []) : [],
    timeError = currentStart?.error;
  const accessLost = useCallback(
    (error: unknown) => {
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        queries.removeQueries({ queryKey: ["instructor-session", scope.accountId] });
        void router.invalidate();
        return true;
      }
      return false;
    },
    [queries, router, scope.accountId],
  );
  useEffect(() => {
    if (query.error) accessLost(query.error);
  }, [query.error, accessLost]);
  useEffect(() => {
    let active = true;
    if (timezone && !day)
      void getTemporal()
        .then((T) => {
          if (!active) return;
          const local = T.Instant.from(new Date().toISOString()).toZonedDateTimeISO(timezone);
          setDay(local.toPlainDate().toString());
          setTime(local.toPlainTime().toString({ smallestUnit: "minute" }));
        })
        .catch(() => {
          if (active) setStartResult({ key: draftKey, error: t(($) => $.lessonRequests.invalid) });
        });
    return () => {
      active = false;
    };
  }, [timezone, day, draftKey, t]);
  useEffect(() => {
    let active = true;
    if (timezone && day && time)
      void scheduleInterval(timezone, day, time, 1, offset)
        .then((interval) => {
          if (active)
            setStartResult((previous) => ({
              key: draftKey,
              wallKey,
              startAt: interval.starts_at,
              choices: previous?.wallKey === wallKey ? previous.choices : undefined,
            }));
        })
        .catch((error) => {
          if (!active) return;
          if (error instanceof ScheduleTimeError && error.message === "SCHEDULE_TIME_AMBIGUOUS")
            setStartResult({
              key: draftKey,
              wallKey,
              choices: error.requests[0]?.choices ?? [],
              error: t(($) => $.lessonRequests.offsetRequired),
            });
          else setStartResult({ key: draftKey, error: t(($) => $.lessonRequests.invalid) });
        });
    return () => {
      active = false;
    };
  }, [timezone, day, time, offset, draftKey, wallKey, t]);
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const sourceUnavailable =
    workspace.isError || !center || !personId || query.isError || !query.data;
  const [verifiedSession, setVerifiedSession] = useState<typeof query.data>();
  const liveSession = sourceUnavailable ? undefined : query.data;
  if (liveSession && liveSession !== verifiedSession) setVerifiedSession(liveSession);
  const source = liveSession ?? (locked || preservePending ? verifiedSession : undefined);
  const { refetch } = query;
  const refresh = useCallback(async () => {
    const result = await refetch({ throwOnError: true });
    if (!result.data) throw new Error("INSTRUCTOR_SESSION_UNAVAILABLE");
    await invalidateCachedFamilies(queries, [
      ...sessionScheduleFamilies(scope),
      sessionDetailKeys.session(scope, sessionId),
      ["instructor-month-earnings", scope.accountId, scope.orgId, scope.centerId],
    ]);
  }, [refetch, queries, scope, sessionId]);
  const error = !center || !personId || query.isError || workspace.isError;
  const retry = (
    <Button
      variant="outline"
      isDisabled={locked || query.isFetching || !center || !personId || workspace.isError}
      onPress={() => {
        void query.refetch();
      }}
    >
      {t(($) => $.instructorSession.retry)}
    </Button>
  );
  const unavailable = (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t(($) => $.instructorSession.title)}</h1>
      <Alert variant="destructive">
        <AlertDescription>{t(($) => $.instructorSession.sourceError)}</AlertDescription>
      </Alert>
      {retry}
    </div>
  );
  if (!source) return unavailable;
  const attendance =
    source.attendance.status === "available" && !sourceUnavailable
      ? source.attendance.attendance
      : undefined;
  const starts = new Date(source.session.starts_at);
  const ends = new Date(source.session.ends_at);
  const date = displayDateTime(
    {
      weekday: "long",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: timezone,
    },
    i18n.language,
  );
  const clock = displayDateTime(
    {
      timeStyle: "short",
      timeZone: timezone,
    },
    i18n.language,
  );
  const seconds = (ends.getTime() - starts.getTime()) / 1000;
  const wholeMinutes = seconds % 60 === 0;
  const duration = new Intl.NumberFormat(i18n.language, {
    style: "unit",
    unit: wholeMinutes ? "minute" : "second",
  }).format(wholeMinutes ? seconds / 60 : seconds);
  const startLabel = clock.format(starts);
  return (
    <SessionAttendanceController
      key={sessionId}
      scope={scope}
      audience="instructor"
      allowCloseAttendance={Boolean(
        self?.instructor && personId && instructorAssigned(source.session, personId),
      )}
      correctionRequesterId={self?.instructor ? personId : undefined}
      startTime={startAt}
      session={source.session}
      attendance={attendance}
      names={source.names}
      instructors={source.session.assignments
        .filter((row) => row.duty === "instructor")
        .map((row) => ({
          id: row.person_id,
          name: source.names.get(row.person_id) ?? t(($) => $.instructorToday.unknown),
        }))}
      timezone={timezone}
      disabled={error}
      recoveryOnly={sourceUnavailable}
      onLockChange={lock}
      onAccessLost={accessLost}
      onRefresh={refresh}
      onRetry={() => {
        void query.refetch();
      }}
    >
      {(ui) => (
        <InstructorSessionView
          fallback={sourceUnavailable ? unavailable : undefined}
          title={source.header.title}
          badges={[
            t(($) => $.schedule.sessionStates[source.session.state]),
            t(($) =>
              source.session.attendance_state === "closed"
                ? $.sessionDetail.closed
                : attendance?.actual_started_at
                  ? $.sessionDetail.open
                  : $.instructorSession.notStarted,
            ),
          ]}
          facts={[
            {
              label: t(($) => $.instructorSession.date),
              value: date.formatRange(starts, ends),
            },
            {
              label: t(($) => $.instructorSession.timeRange),
              value: `${startLabel} - ${clock.format(ends)}`,
            },
            { label: t(($) => $.instructorSession.duration), value: duration },
            {
              label: t(($) => $.instructorSession.room),
              value: instructorRoomLabel(
                source.session,
                t(($) => $.instructorToday.roomUnread),
                t(($) => $.instructorToday.roomUnassigned),
              ),
            },
          ]}
          locked={locked}
          backLabel={backLabel}
          onBack={onBack}
          onStart={ui.onStart}
          startEditor={
            attendance &&
            source.session.state === "planned" &&
            !attendance.actual_started_at &&
            attendance.closure_state === "open" ? (
              <div className="grid min-w-0 grid-cols-1 gap-3 @lg:grid-cols-[2fr_1fr_1fr]">
                <Field className="gap-1">
                  <FieldLabel htmlFor="planned-time">
                    {t(($) => $.instructorSession.planned)}
                  </FieldLabel>
                  <Input
                    id="planned-time"
                    value={startLabel}
                    readOnly
                    className="border-border bg-muted text-muted-foreground tabular-nums"
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="actual-day">
                    {t(($) => $.instructorSession.actualDay)}
                  </FieldLabel>
                  <Input
                    id="actual-day"
                    type="date"
                    value={day}
                    disabled={locked}
                    onChange={(event) => {
                      setOffset("");
                      setDay(event.target.value);
                    }}
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="actual-time">
                    {t(($) => $.instructorSession.actualTime)}
                  </FieldLabel>
                  <Input
                    id="actual-time"
                    type="time"
                    value={time}
                    disabled={locked}
                    aria-invalid={Boolean(timeError)}
                    aria-describedby={timeError ? "actual-time-error" : undefined}
                    onChange={(event) => {
                      setOffset("");
                      setTime(event.target.value);
                    }}
                  />
                  <FieldError id="actual-time-error">{timeError}</FieldError>
                </Field>
                {choices.length > 0 && (
                  <Field>
                    <FieldLabel htmlFor="actual-offset">
                      {t(($) => $.lessonRequests.offset)}
                    </FieldLabel>
                    <NativeSelect
                      id="actual-offset"
                      value={offset}
                      disabled={locked}
                      onChange={(event) => setOffset(event.target.value)}
                    >
                      <NativeSelectOption value="">
                        {t(($) => $.lessonRequests.choose)}
                      </NativeSelectOption>
                      {choices.map((row) => (
                        <NativeSelectOption key={row.id} value={row.id}>
                          {row.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                )}
              </div>
            ) : undefined
          }
          attendance={ui.panel}
          attendanceClosed={source.session.attendance_state === "closed"}
          overlays={ui.overlays}
          retry={retry}
          notice={
            error && (
              <Alert variant="destructive">
                <AlertDescription>{t(($) => $.instructorSession.sourceError)}</AlertDescription>
              </Alert>
            )
          }
        />
      )}
    </SessionAttendanceController>
  );
}
