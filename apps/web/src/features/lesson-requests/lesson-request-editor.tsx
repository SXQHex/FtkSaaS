import { useReadyDisplayTimeZone } from "../../lib/display-time-zone";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { useEffect, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import type { ClientScope } from "../../lib/scoped-backend";
import type { LessonRequestView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { readIntoCurrentQuery } from "../../lib/cache-invalidation";
import { getTemporal } from "../../lib/temporal";
import {
  LessonRequestSheet,
  type RequestDraft,
  type RequestRow,
  type RequestStage,
} from "./lesson-requests-view";
import { lessonRequestDateFormat } from "./lesson-request-presentation";
import {
  readLessonRequest,
  readRequestInstructors,
  readRequestSessions,
  requestInterval,
} from "./lesson-requests-read";
import {
  requestIntent,
  writeRequest,
  readRequestReceipt,
  readRequestResult,
} from "./lesson-request-command";
import { studioRoomsQuery } from "../studio/studio-rooms-query";
import { invalidateMemberPrivateLessonLists } from "../member-private-lessons/member-private-lessons-query";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { ScheduleTimeError } from "../schedule/schedule-time";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

type RequestStep =
  | { stage: "view" | "reject" }
  | { stage: "alternative"; timezone: string }
  | {
      stage: "approve";
      version: number;
      schedule: Awaited<ReturnType<typeof requestInterval>>;
    };

const initialDraft = (): RequestDraft => ({
  reason: "",
  day: "",
  time: "",
  instructorId: "",
  roomId: "",
  sessionId: "",
  mode: "existing",
  capacity: "",
  accepted: false,
  windowException: false,
  offset: "",
});
export function LessonRequestEditor({
  scope,
  initial,
  row,
  timezone: centerTimezone,
  canResolveRequests = true,
  canCreateSession = true,
  onClose,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  initial: LessonRequestView;
  row: RequestRow;
  timezone: string;
  canResolveRequests?: boolean;
  /** A new session needs the room list, which is only readable with a planning permission. */
  canCreateSession?: boolean;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (failure: unknown) => boolean;
  onRefresh: () => Promise<void>;
}) {
  const accountTimezone = useReadyDisplayTimeZone(centerTimezone);
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [step, setStep] = useState<RequestStep>({ stage: "view" }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof RequestDraft, string>>>({}),
    [offsets, setOffsets] = useState<{ id: string; label: string }[]>([]);
  const { stage } = step;
  const timezone =
    step.stage === "alternative" ? step.timezone : (accountTimezone ?? centerTimezone);
  const form = useForm({
    defaultValues: { draft: initialDraft() },
    onSubmit: ({ value }) => submit(value.draft),
  });
  const draft = useStore(form.store, (state) => state.values.draft);
  const prefix = [
    "lesson-request-editor",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    initial.id,
  ];
  const sourceKey = [...prefix, "source"];
  const source = useQuery({
    queryKey: sourceKey,
    queryFn: (readContext) => readLessonRequest(scope, initial.id, readContext),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const current = source.isError ? undefined : source.data;
  const unresolved = current?.state === "pending" || current?.state === "alternative_offered";
  const instructors = useQuery({
    queryKey: [...prefix, "instructors", current?.person_id],
    queryFn: (readContext) => readRequestInstructors(scope, current!.person_id, readContext),
    enabled: Boolean(
      unresolved && (stage === "alternative" || (stage === "approve" && draft.mode === "create")),
    ),
    retry: false,
  });
  const rooms = useQuery({
    ...studioRoomsQuery(scope),
    enabled: unresolved && stage === "approve" && draft.mode === "create",
  });
  const sessions = useQuery({
    queryKey: [...prefix, "sessions", current?.version],
    queryFn: (readContext) => readRequestSessions(scope, current!, readContext),
    enabled: unresolved && stage === "approve" && draft.mode === "existing",
    retry: false,
  });
  const command = useMemberCommand({
    write: writeRequest,
    readReceipt: readRequestReceipt,
    readResult: (intent, id, related) =>
      readIntoCurrentQuery(
        queries,
        sourceKey,
        () => readRequestResult(intent, id, related),
        (result) => result.request,
      ),
    onAccessLost,
    onRefresh: async (result, assertCurrent) => {
      await Promise.all([
        invalidateMemberPrivateLessonLists(queries, scope, result.request.person_id),
        ...(result.reservation
          ? [invalidateMemberReservationViews(queries, scope, result.request.person_id)]
          : []),
      ]);
      assertCurrent();
      await onRefresh();
    },
  });
  const locked = busy || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  const commandState = command.state;
  useCompletion(
    commandState === "saved" && stage !== "view"
      ? t(($) =>
          stage === "approve"
            ? $.lessonRequests.completed.approve[draft.mode]
            : $.lessonRequests.completed[stage],
        )
      : undefined,
    onClose,
  );
  useEffect(() => {
    for (const failure of [source.error, instructors.error, rooms.error, sessions.error])
      if (failure) onAccessLost(failure);
  }, [source.error, instructors.error, rooms.error, sessions.error, onAccessLost]);
  async function changeStage(next: RequestStage) {
    if (locked) return;
    command.reset();
    setError(undefined);
    setErrors({});
    setOffsets([]);
    const fresh = initialDraft();
    let nextStep: RequestStep;
    if (next === "approve") {
      if (!current) return;
      try {
        const schedule = await requestInterval(current);
        fresh.instructorId = schedule.instructorId ?? "";
        nextStep = { stage: next, version: current.version, schedule };
      } catch {
        setError(t(($) => $.lessonRequests.alternativeNotAccepted));
        return;
      }
    } else if (next === "alternative") {
      if (!current || !accountTimezone) return;
      const temporal = await getTemporal();
      const local = temporal.Instant.from(current.requested_start).toZonedDateTimeISO(
        accountTimezone,
      );
      fresh.day = local.toPlainDate().toString();
      fresh.time = local.toPlainTime().toString({ smallestUnit: "minute" });
      fresh.instructorId = current.preferred_instructor_id ?? "";
      nextStep = { stage: next, timezone: accountTimezone };
    } else nextStep = { stage: next };
    form.reset({ draft: fresh }, { keepDefaultValues: true });
    setStep(nextStep);
  }
  async function submit(draft: RequestDraft) {
    if (
      locked ||
      !current ||
      stage === "view" ||
      !["ready", "stale", "rejected"].includes(command.state)
    )
      return;
    setErrors({});
    setError(undefined);
    const shape =
      stage === "reject"
        ? z.object({ reason: z.string().trim().min(1) })
        : stage === "alternative"
          ? z.object({
              day: z.iso.date(),
              time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
              instructorId: z.union([z.literal(""), z.uuid()]),
              ...(draft.windowException ? { reason: z.string().trim().min(1) } : {}),
            })
          : draft.mode === "existing"
            ? z.object({ sessionId: z.uuid(), accepted: z.literal(true) })
            : z.object({
                roomId: z.uuid(),
                instructorId: z.uuid(),
                capacity: z.string().regex(/^[1-9]\d*$/),
                accepted: z.literal(true),
              });
    const checked = shape.safeParse(draft);
    if (!checked.success) {
      const next: Partial<Record<keyof RequestDraft, string>> = {};
      for (const issue of checked.error.issues)
        next[issue.path[0] as keyof RequestDraft] = t(($) => $.lessonRequests.invalid);
      setErrors(next);
      return;
    }
    if (
      stage === "alternative" &&
      draft.instructorId &&
      (instructors.isError || !instructors.data?.some((row) => row.id === draft.instructorId))
    ) {
      setError(t(($) => $.lessonRequests.sourceError));
      return;
    }
    if (
      stage === "approve" &&
      (draft.mode === "existing"
        ? sessions.isError || !sessions.data?.some((row) => row.id === draft.sessionId)
        : rooms.isError ||
          instructors.isError ||
          !rooms.data?.some((row) => row.id === draft.roomId && row.active) ||
          !instructors.data?.some((row) => row.id === draft.instructorId))
    ) {
      setError(t(($) => $.lessonRequests.sourceError));
      return;
    }
    setBusy(true);
    try {
      const fresh = (await source.refetch({ throwOnError: true })).data;
      const reviewedVersion = step.stage === "approve" ? step.version : current.version;
      if (!fresh || fresh.version !== reviewedVersion) {
        form.setFieldValue("draft.accepted", false);
        setStep({ stage: "view" });
        setError(t(($) => $.lessonRequests.sourceChanged));
        return;
      }
      const intent = await requestIntent(scope, fresh, stage, draft, timezone);
      command.reset();
      await command.start(intent);
    } catch (failure) {
      if (failure instanceof ScheduleTimeError && failure.message === "SCHEDULE_TIME_AMBIGUOUS") {
        setOffsets(failure.requests[0]?.choices ?? []);
        setError(t(($) => $.lessonRequests.offsetRequired));
      } else if (!onAccessLost(failure))
        setError(
          scheduleBackendError(
            failure instanceof BackendError ? failure.code : "SOURCE_UNAVAILABLE",
            t,
          ),
        );
    } finally {
      setBusy(false);
    }
  }
  const unknown = t(($) => $.lessonRequests.unknown),
    format = createDisplayDateTimeFormat({
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    });
  const displayTime = lessonRequestDateFormat(timezone);
  const start = current && new Date(current.requested_start);
  const end = start && current && new Date(start.getTime() + current.duration_minutes * 60_000);
  let approvalTime: string | undefined;
  if (step.stage === "approve") {
    const { starts_at, ends_at } = step.schedule.interval;
    const approvalStart = new Date(starts_at);
    approvalTime = `${displayTime.requestedDay(approvalStart)}, ${displayTime.interval(approvalStart, new Date(ends_at))}`;
  }
  const namedInstructor =
    current?.preferred_instructor_id === initial.preferred_instructor_id ? row.instructor : unknown;
  const accepted =
    current?.state === "alternative_offered" &&
    current.alternatives.some((alternative) => alternative.state === "accepted");
  const offers =
    current?.state === "alternative_offered"
      ? current.alternatives.filter(
          (alternative) => alternative.state === (accepted ? "accepted" : "offered"),
        )
      : [];
  const available =
    current && accountTimezone && unresolved && command.state !== "saved" && !command.unavailable;
  const eligible: { id: string; label: string; value: string }[] = [
    {
      id: "native",
      label: t(($) => $.lessonRequests.approve),
      value: t(($) => $.lessonRequests.approveNote),
    },
  ];
  return (
    <LessonRequestSheet
      name={current ? row.name : unknown}
      subtitle={
        start && end
          ? `${displayTime.requestedDay(start)}, ${displayTime.interval(start, end)} · ${namedInstructor}`
          : unknown
      }
      approvalTime={approvalTime}
      state={current?.state}
      alternativeAccepted={accepted}
      note={current?.student_note ?? undefined}
      outcome={
        offers.length ? (
          <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
            {offers.map((offer) => {
              const start = new Date(offer.starts_at);
              return (
                <li key={offer.id}>
                  {t(($) => $.lessonRequests.offeredTime, {
                    day: displayTime.requestedDay(start),
                    time: displayTime.interval(start, new Date(offer.ends_at)),
                  })}
                </li>
              );
            })}
          </ul>
        ) : undefined
      }
      durationMinutes={current?.duration_minutes}
      stage={stage}
      onStage={(next) => {
        void changeStage(next);
      }}
      draft={draft}
      onDraft={(value) => {
        if (!locked) {
          form.setFieldValue("draft", value);
          setErrors({});
          setError(undefined);
          command.reset();
        }
      }}
      eligibility={current ? eligible : null}
      rooms={
        rooms.isError
          ? []
          : (rooms.data
              ?.filter((row) => row.active)
              .map((row) => ({ id: row.id, name: row.name })) ?? [])
      }
      instructors={instructors.isError ? [] : (instructors.data ?? [])}
      sessions={
        sessions.isError
          ? []
          : (sessions.data?.map((row) => ({
              id: row.id,
              name: `${format.format(new Date(row.starts_at))} · ${row.id.slice(-8)}`,
            })) ?? [])
      }
      offsets={offsets}
      instructorFixed={step.stage === "approve" && Boolean(step.schedule.instructorId)}
      locked={locked}
      pending={busy || command.busy}
      showDecisions={canResolveRequests}
      canCreateSession={canCreateSession}
      canResolve={Boolean(available)}
      canApprove={Boolean(
        available &&
        (current?.state !== "alternative_offered" ||
          current.alternatives.some((row) => row.state === "accepted")),
      )}
      errors={errors}
      onClose={() => {
        if (!locked) onClose();
      }}
      onSubmit={
        available
          ? () => {
              void form.handleSubmit();
            }
          : undefined
      }
      notice={
        <>
          {(error ||
            source.isError ||
            instructors.isError ||
            rooms.isError ||
            sessions.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{error ?? t(($) => $.lessonRequests.sourceError)}</AlertDescription>
            </Alert>
          )}
          {commandState !== "ready" && commandState !== "writing" && commandState !== "saved" && (
            <p role="status">{t(($) => $.lessonRequests.commandStates[commandState])}</p>
          )}
        </>
      }
      recovery={
        (source.isError || error || !["ready", "writing", "saved"].includes(command.state)) && (
          <div className="flex flex-wrap gap-2">
            {["unknown", "pending", "saved-unread"].includes(command.state) && (
              <Button
                variant="outline"
                isDisabled={command.busy}
                onPress={() => {
                  void command.readReceipt();
                }}
              >
                {t(($) => $.finance.readResult)}
              </Button>
            )}
            {command.state === "unknown" && (
              <Button
                variant="outline"
                isDisabled={command.busy}
                onPress={() => {
                  void command.retry();
                }}
              >
                {t(($) => $.finance.retrySame)}
              </Button>
            )}
            <Button
              variant="outline"
              isDisabled={locked}
              onPress={() => {
                form.setFieldValue("draft.accepted", false);
                setStep({ stage: "view" });
                command.reset();
                void source.refetch();
              }}
            >
              {t(($) => $.lessonRequests.readSource)}
            </Button>
          </div>
        )
      }
    />
  );
}
