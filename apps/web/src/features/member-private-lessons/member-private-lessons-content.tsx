import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useForm, useStore } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import type { ClientScope } from "../../lib/scoped-backend";
import type { LessonRequestView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { ScheduleTimeError } from "../schedule/schedule-time";
import { useMemberCommand } from "../member-profile/use-member-command";
import { invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import { overviewWorkKey } from "../overview/overview-work";
import { memberPrivateLessonKeys } from "./member-private-lessons-query";
import {
  readOwnRequests,
  readOwnRequest,
  readOwnRequestChoices,
} from "./member-private-lessons-read";
import {
  createOwnRequestIntent,
  existingOwnRequestIntent,
  writeOwnRequest,
  readOwnRequestReceipt,
  readOwnRequestResult,
} from "./member-private-lessons-command";
import {
  MemberPrivateLessonsView,
  OwnRequestSheet,
  type OwnRequestDraft,
  type OwnRequestEdit,
} from "./member-private-lessons-view";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Pagination, PaginationContent, PaginationItem } from "@ftksaas/ui/components/pagination";
const blank = (): OwnRequestDraft => ({
  disciplineId: "",
  instructorId: "",
  day: "",
  time: "",
  duration: "45",
  offset: "",
  studentNote: "",
  alternativeId: "",
  reviewed: false,
});
export function MemberPrivateLessonsContent({
  scope,
  personId,
  timezone,
  centerName,
  onLockChange,
  requestId,
}: {
  scope: ClientScope;
  personId: string;
  timezone: string;
  centerName: string;
  onLockChange: (locked: boolean) => void;
  requestId?: string;
}) {
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [target, setTarget] = useState<{
      mode: "create" | "withdraw" | "accept";
      request?: LessonRequestView;
    }>();
  const [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof OwnRequestDraft, string>>>({}),
    [offsets, setOffsets] = useState<{ id: string; label: string }[]>([]),
    [saved, setSaved] = useState<LessonRequestView>();
  const retryButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [initialDraft, setInitialDraft] = useState(blank);
  const form = useForm({
    defaultValues: initialDraft,
    onSubmit: ({ value }) => submit(value),
  });
  const draft = useStore(form.store, (state) => state.values);
  const prefix = memberPrivateLessonKeys.person(scope, personId);
  const list = useQuery({
    queryKey: [...prefix, "list", cursors.at(-1), requestId],
    queryFn: (readContext) =>
      readOwnRequests(scope, personId, cursors.at(-1), requestId, readContext),
    ...(requestId ? { staleTime: 0 } : {}),
    retry: false,
  });
  const creating = target?.mode === "create";
  const showInstructors =
    creating ||
    (!list.isError && Boolean(list.data?.items.some((row) => row.preferred_instructor_id)));
  const disciplines = useQuery({
    queryKey: [...prefix, "disciplines"],
    queryFn: (readContext) => readOwnRequestChoices(scope, personId, "disciplines", readContext),
    enabled: creating,
    retry: false,
  });
  const instructors = useQuery({
    queryKey: [...prefix, "instructors"],
    queryFn: (readContext) => readOwnRequestChoices(scope, personId, "instructors", readContext),
    enabled: showInstructors,
    retry: false,
  });
  const accessLost = useCallback(
    (failure: unknown) => {
      const lost =
        (failure instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(failure.code)) ||
        (failure instanceof Error &&
          ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(failure.message));
      if (lost) void router.invalidate();
      return lost;
    },
    [router],
  );
  const command = useMemberCommand({
    write: writeOwnRequest,
    readReceipt: readOwnRequestReceipt,
    readResult: readOwnRequestResult,
    onAccessLost: accessLost,
    onRefresh: async (result) => {
      await invalidateAndReadFirstPage({
        queries,
        families: [
          [...prefix, "list"],
          ["lesson-requests", scope.accountId, scope.orgId, scope.centerId],
          ["lesson-request-editor", scope.accountId, scope.orgId, scope.centerId, result.id],
          ["lead-work-summary", scope.accountId, scope.orgId, scope.centerId],
          overviewWorkKey(scope),
        ],
        firstPageKey: [...prefix, "list", undefined, requestId],
        readFirstPage: () => readOwnRequests(scope, personId, undefined, requestId),
      });
      setCursors([undefined]);
      setSaved(result);
    },
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    for (const failure of [list.error, disciplines.error, instructors.error])
      if (failure) accessLost(failure);
  }, [list.error, disciplines.error, instructors.error, accessLost]);
  const requestWeekday = new Intl.DateTimeFormat("tr-TR", { weekday: "long", timeZone: timezone });
  const requestDate = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
  });
  const date = new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  const exactTime = new Intl.DateTimeFormat("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
    timeZoneName: "shortOffset",
  });
  const time = new Intl.DateTimeFormat("tr-TR", { timeStyle: "short", timeZone: timezone });
  const loading = list.isPending || Boolean(requestId && list.isFetching);
  const entries = !list.isError && !loading ? list.data?.items : undefined;
  const asOf = list.data?.asOf;
  const isOffered = (row: LessonRequestView["alternatives"][number]) =>
    row.state === "offered" && asOf !== undefined && Date.parse(row.starts_at) > Date.parse(asOf);
  const choicesReady =
    !disciplines.isError &&
    !instructors.isError &&
    Boolean(disciplines.data?.length) &&
    Boolean(instructors.data);
  function open(
    mode: "create" | "withdraw" | "accept",
    trigger: Element,
    request?: LessonRequestView,
  ) {
    if (locked) return;
    opener.current = trigger.closest("button");
    command.reset();
    setError(undefined);
    setErrors({});
    setOffsets([]);
    const next = blank();
    if (request) {
      const offered = request.alternatives.filter(isOffered);
      if (offered.length === 1) next.alternativeId = offered[0]!.id;
    }
    setInitialDraft(next);
    form.reset(next);
    setTarget({ mode, request });
  }
  function updateDraft(...[field, value]: OwnRequestEdit) {
    if (locked) return;
    command.reset();
    setError(undefined);
    setErrors({});
    if (field === "reviewed") {
      form.setFieldValue("reviewed", value);
      return;
    }
    if ((field === "day" || field === "time") && value !== draft[field]) {
      setOffsets([]);
      form.setFieldValue("offset", "");
    }
    form.setFieldValue(field, value);
  }
  function close() {
    if (locked) return;
    setTarget(undefined);
    requestAnimationFrame(() => {
      const element = opener.current;
      if (element?.isConnected && !element.matches(":disabled, [aria-disabled=true]"))
        element.focus();
      else retryButton.current?.focus();
    });
  }
  async function submit(draft: OwnRequestDraft) {
    if (!target || locked || command.state !== "ready") return;
    setPreparing(true);
    setError(undefined);
    setErrors({});
    try {
      if (target.mode === "create") {
        if (!choicesReady || list.isError) throw new Error("OWN_REQUEST_CHOICES_UNAVAILABLE");
        const { data } = await list.refetch({ throwOnError: true });
        if (!data) throw new Error("OWN_REQUEST_SOURCE_UNAVAILABLE");
        await command.start(
          await createOwnRequestIntent(
            scope,
            personId,
            draft,
            timezone,
            disciplines.data!,
            instructors.data!,
            data.asOf,
          ),
        );
      } else {
        const { request: fresh, asOf: freshAsOf } = await readOwnRequest(
          scope,
          personId,
          target.request!.id,
        );
        if (fresh.version !== target.request!.version) {
          setTarget({ ...target, request: fresh });
          form.setFieldValue("reviewed", false);
          await list.refetch();
          throw new Error("OWN_REQUEST_SOURCE_CHANGED");
        }
        await command.start(
          existingOwnRequestIntent(scope, personId, fresh, target.mode, draft, freshAsOf),
        );
      }
    } catch (failure) {
      if (failure instanceof z.ZodError) {
        const invalid: Partial<Record<keyof OwnRequestDraft, string>> = {};
        for (const issue of failure.issues) {
          const field = issue.path[0];
          if (typeof field === "string" && field in draft)
            invalid[field as keyof OwnRequestDraft] = t(($) =>
              field === "studentNote"
                ? $.memberPrivateLessons.noteInvalid
                : $.memberPrivateLessons.invalid,
            );
        }
        setErrors(invalid);
        setError(t(($) => $.memberPrivateLessons.invalid));
      } else if (failure instanceof ScheduleTimeError) {
        setOffsets(failure.requests[0]?.choices ?? []);
        setErrors({ time: t(($) => $.memberPrivateLessons.invalid) });
        setError(
          t(($) =>
            failure.message === "SCHEDULE_TIME_AMBIGUOUS"
              ? $.lessonRequests.offsetRequired
              : $.lessonRequests.invalid,
          ),
        );
      } else if (failure instanceof Error && failure.message === "OWN_REQUEST_PAST") {
        setErrors({ time: t(($) => $.memberPrivateLessons.pastTime) });
        setError(t(($) => $.memberPrivateLessons.pastTime));
      } else if (!accessLost(failure)) setError(t(($) => $.memberPrivateLessons.sourceChanged));
    } finally {
      setPreparing(false);
    }
  }
  const alternativeName = (row: LessonRequestView["alternatives"][number]) =>
    `${date.format(new Date(row.starts_at))} – ${exactTime.format(new Date(row.ends_at))}`;
  const nativeState = (request: LessonRequestView) =>
    request.state === "alternative_offered" &&
    request.alternatives.some((row) => row.state === "accepted")
      ? t(($) => $.memberPrivateLessons.awaitingApproval)
      : t(($) => $.memberPrivateLessons.states[request.state]);
  const next = list.data?.nextCursor;
  return (
    <>
      <MemberPrivateLessonsView
        pending={loading}
        rows={
          entries?.map((row) => {
            const start = new Date(row.requested_start);
            const alternatives = row.alternatives
              .filter((item) => item.state === "offered" || item.state === "accepted")
              .map(alternativeName);
            return {
              id: row.id,
              startsAt: row.requested_start,
              time: time.format(start),
              duration: t(($) => $.memberReservations.duration, { minutes: row.duration_minutes }),
              title: [
                t(($) => $.memberPrivateLessons.title),
                row.preferred_instructor_id
                  ? (!instructors.isError &&
                      instructors.data?.find((person) => person.id === row.preferred_instructor_id)
                        ?.name) ||
                    t(($) => $.memberPrivateLessons.unknownInstructor)
                  : t(($) => $.memberPrivateLessons.noInstructor),
              ].join(" · "),
              metadata: `${requestWeekday.format(start)}, ${requestDate.format(start)} · ${centerName}`,
              studentNote: row.student_note,
              hint: [
                alternatives.length
                  ? t(($) => $.memberPrivateLessons.proposed, { slots: alternatives.join(" · ") })
                  : t(($) => $.memberPrivateLessons.sent, {
                      date: date.format(new Date(row.created_at)),
                    }),
                row.expires_at
                  ? t(($) => $.memberPrivateLessons.validUntil, {
                      date: date.format(new Date(row.expires_at)),
                    })
                  : undefined,
              ]
                .filter(Boolean)
                .join(" · "),
              state: nativeState(row),
              tone:
                row.state === "pending"
                  ? "outline"
                  : row.state === "approved"
                    ? "success"
                    : row.state === "alternative_offered"
                      ? "default"
                      : "secondary",
              actions:
                asOf &&
                ["pending", "alternative_offered"].includes(row.state) &&
                (!row.expires_at || Date.parse(row.expires_at) > Date.parse(asOf)) ? (
                  <div className="flex flex-wrap gap-3 @4xl:justify-end">
                    {row.alternatives.some(isOffered) && (
                      <Button
                        className="px-3"
                        isDisabled={locked || Boolean(target)}
                        onPress={(event) => open("accept", event.target, row)}
                      >
                        {t(($) => $.memberPrivateLessons.actions.accept)}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      className="border-border px-3 shadow-xs"
                      isDisabled={locked || Boolean(target)}
                      onPress={(event) => open("withdraw", event.target, row)}
                    >
                      {t(($) => $.memberPrivateLessons.actions.withdraw)}
                    </Button>
                  </div>
                ) : undefined,
            };
          }) ?? null
        }
        onCreate={(trigger) => open("create", trigger)}
        disabled={locked || Boolean(target) || list.isPending || list.isError}
        pagination={
          <Pagination
            aria-label={t(($) => $.memberPrivateLessons.title)}
            className="mx-0 w-auto justify-start"
          >
            <PaginationContent className="flex-wrap gap-2">
              <PaginationItem>
                <Button
                  variant="outline"
                  isDisabled={locked || list.isFetching || cursors.length === 1}
                  onPress={() => setCursors((old) => old.slice(0, -1))}
                >
                  {t(($) => $.memberPrivateLessons.previous)}
                </Button>
              </PaginationItem>
              <PaginationItem>
                <Button
                  variant="outline"
                  isDisabled={
                    locked || list.isFetching || list.isError || !next || cursors.includes(next)
                  }
                  onPress={() => {
                    if (next && !cursors.includes(next)) setCursors((old) => [...old, next]);
                  }}
                >
                  {t(($) => $.memberPrivateLessons.next)}
                </Button>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        }
        notice={
          <div className="space-y-3">
            {(disciplines.isError || instructors.isError) && (
              <Alert>
                <AlertDescription>
                  {t(($) => $.memberPrivateLessons.catalogUnread)}
                </AlertDescription>
              </Alert>
            )}
            {saved && !target && (
              <Alert>
                <AlertDescription>
                  {t(($) => $.memberPrivateLessons.saved)} ·{" "}
                  {date.format(new Date(saved.requested_start))} · {nativeState(saved)}
                </AlertDescription>
              </Alert>
            )}
            <Button
              ref={retryButton}
              variant="outline"
              isDisabled={
                locked || list.isFetching || disciplines.isFetching || instructors.isFetching
              }
              onPress={() => {
                void list.refetch();
                if (showInstructors) void instructors.refetch();
              }}
            >
              {t(($) => $.memberPrivateLessons.retry)}
            </Button>
          </div>
        }
      />
      {target && (
        <OwnRequestSheet
          mode={target.mode}
          draft={draft}
          onFieldChange={updateDraft}
          disciplines={disciplines.isError ? [] : (disciplines.data ?? [])}
          instructors={instructors.isError ? [] : (instructors.data ?? [])}
          alternatives={
            target.request?.alternatives
              .filter(isOffered)
              .map((row) => ({ id: row.id, name: alternativeName(row) })) ?? []
          }
          offsets={offsets}
          errors={errors}
          locked={locked}
          readOnly={command.state === "saved"}
          timezone={timezone}
          onClose={close}
          onSubmit={
            command.state === "ready" &&
            !command.unavailable &&
            (target.mode !== "create" || choicesReady)
              ? () => void form.handleSubmit()
              : undefined
          }
          notice={
            <>
              {creating && (disciplines.isError || instructors.isError) && (
                <Alert>
                  <AlertDescription>
                    {t(($) => $.memberPrivateLessons.catalogUnread)}
                  </AlertDescription>
                </Alert>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {command.state !== "ready" && (
                <p role="status">
                  {command.state === "saved"
                    ? t(($) => $.memberPrivateLessons.saved)
                    : t(($) => $.lessonRequests.commandStates[command.state])}
                </p>
              )}
              {command.state === "saved" && saved && <p>{nativeState(saved)}</p>}
            </>
          }
          recovery={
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
              {creating && (disciplines.isError || instructors.isError) && (
                <Button
                  variant="outline"
                  isDisabled={locked || disciplines.isFetching || instructors.isFetching}
                  onPress={() => {
                    if (disciplines.isError) void disciplines.refetch();
                    if (instructors.isError) void instructors.refetch();
                  }}
                >
                  {t(($) => $.memberPrivateLessons.retry)}
                </Button>
              )}
              {["stale", "rejected"].includes(command.state) && (
                <Button
                  variant="outline"
                  isDisabled={locked}
                  onPress={() => {
                    command.reset();
                    setTarget(undefined);
                    void list.refetch();
                    if (showInstructors) void instructors.refetch();
                  }}
                >
                  {t(($) => $.memberPrivateLessons.retry)}
                </Button>
              )}
            </div>
          }
        />
      )}
    </>
  );
}
