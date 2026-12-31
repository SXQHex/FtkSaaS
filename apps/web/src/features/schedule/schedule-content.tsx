import { useDisplayDateTimeFormat, useReadyDisplayTimeZone } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { offersAction } from "../workspace/workspace";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { useBlocker, useRouter, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { ReadRetryButton } from "../../components/read-retry-button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Card, CardContent } from "@ftksaas/ui/components/card";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import {
  BackendError,
  isTemporaryFailure,
  keepsReadContent,
  temporaryReadRetry,
} from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { getTemporal } from "../../lib/temporal";
import type { Interval, SessionPatch } from "@ftksaas/api-contracts";
import {
  ScheduleHeader,
  ScheduleLoading,
  ScheduleView,
  type ScheduleDraftChange,
} from "./schedule-view";
import { ScheduleCreateSheet, type ScheduleCreateDraft } from "./schedule-create-sheet";
import {
  ScheduleSessionSheet,
  type SchedulePanelMode,
  type ScheduleSessionDraft,
} from "./schedule-session-sheet";
import { partnerCapacity } from "./schedule-capacity";
import { ScheduleChangeDialog } from "./schedule-change-dialog";
import { ScheduleSeriesMembers } from "./schedule-series-members";
import { ScheduleEndSeriesDialog } from "./schedule-end-series-dialog";
import { ScheduleDiscardDialog } from "./schedule-discard-dialog";
import {
  readScheduleSources,
  readScheduleDraftMembers,
  readScheduleHasFutureSessions,
  readScheduleEditor,
  readScheduleSession,
  scheduleLocalDate,
  type ScheduleAccess,
} from "./schedule-read";
import { readScheduleAvailability, scheduleUnavailable } from "./schedule-availability";
import { openScheduleEditor, scheduleRangeQuery } from "./schedule-query";
import { scheduleCacheKeys, sessionScheduleFamilies } from "./schedule-cache";
import { sessionDetailKeys } from "../session-detail/session-detail-query";
import {
  scheduleEvents,
  scheduleBackendError,
  scheduleSessionDraft,
  scheduleSessionPanel,
  withoutReplacedCancellations,
  scheduleImpact,
  scheduleWarnings,
} from "./schedule-presentation";
import {
  singleSessionIntent,
  previewScheduleProgram,
  previewScheduleChange,
  previewScheduleCancel,
  replacementSessionIntent,
  scheduleApplyIntent,
  type ScheduleIntent,
  type ScheduleReview,
} from "./schedule-command";
import {
  scheduleInterval,
  ScheduleTimeError,
  sessionInTimeZone,
  useScheduleClock,
  type ScheduleOffsetRequest,
} from "./schedule-time";
import { useScheduleCommand } from "./use-schedule-command";
import { useCompletion } from "@/lib/completion-notice";
import { OverviewWorkList } from "../overview/overview-work-list";
import { ScheduleParticipants } from "./schedule-participants";
import { ScheduleRoster, type RosterAddState } from "./schedule-roster";
import { ScheduleReplacements } from "./schedule-replacements";

type Sources = Awaited<ReturnType<typeof readScheduleSources>>;
type Editor = Awaited<ReturnType<typeof readScheduleEditor>>;
type ScheduleDraft = ScheduleDraftChange & {
  title: string;
  room: string | null;
  originalStart: string;
  originalEnd: string;
};
const emptyCreate = (date: string): ScheduleCreateDraft => ({
  mode: "single",
  classId: "",
  instructorId: "",
  roomId: "",
  capacity: "",
  date,
  time: "",
  duration: "",
  weeks: "",
  weekdays: [],
  offset: "",
  offsets: {},
});
export function ScheduleContent({
  scope,
  onLockChange,
  initialSession,
  initialCreate = false,
  initialMode = "view",
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  initialSession?: string;
  initialCreate?: boolean;
  initialMode?: SchedulePanelMode;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t, i18n } = useTranslation(),
    router = useRouter(),
    navigate = useNavigate(),
    queries = useQueryClient();
  const [now] = useState(() => new Date().toISOString());
  const clock = useScheduleClock();
  const [range, setRange] = useState<Interval>(),
    [room, setRoom] = useState(""),
    [instructor, setInstructor] = useState("");
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<string>(),
    [error, setError] = useState<string>();
  const [unread, setUnread] = useState<{ id: string; retry: () => void }>(),
    [openAttempt, setOpenAttempt] = useState(0);
  const [createOpen, setCreateOpen] = useState(false),
    [createSource, setCreateSource] = useState<Sources>(),
    [createDraft, setCreateDraft] = useState(() => emptyCreate(""));
  const [selected, setSelected] = useState<Editor>(),
    [sessionDraft, setSessionDraft] = useState<ScheduleSessionDraft>(),
    [initialDraft, setInitialDraft] = useState<ScheduleSessionDraft>(),
    [sessionTitle, setSessionTitle] = useState("");
  const [mode, setMode] = useState<SchedulePanelMode>("view"),
    [candidateReview, setReview] = useState<ScheduleReview>();
  const [offsetRequests, setOffsetRequests] = useState<ScheduleOffsetRequest[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ScheduleDraft>>({}),
    [changesOpen, setChangesOpen] = useState(false),
    [changeScope, setChangeScope] = useState<"single" | "this_and_future">("single"),
    [reason, setReason] = useState(""),
    [draftNotifyMembers, setDraftNotifyMembers] = useState(true);
  const review =
    candidateReview?.operation === "session_change_apply_v1" &&
    candidateReview.notifyMembers !== (changesOpen ? draftNotifyMembers : sessionDraft?.notify)
      ? undefined
      : candidateReview;
  const [draftPreviewAttempt, setDraftPreviewAttempt] = useState(0);
  const [discard, setDiscard] = useState(false),
    [completion, setCompletion] = useState<{ message: string; keepsPanel: boolean }>();
  const draftRows = Object.values(drafts);
  const firstDraft = draftRows[0];
  const [rosterLocked, setRosterLocked] = useState(false),
    [workLocked, setWorkLocked] = useState(false);
  const [rosterAdd, setRosterAdd] = useState<RosterAddState>("idle");
  const afterDiscard = useRef<(() => void) | undefined>(undefined);
  const reading = useRef(false),
    mounted = useRef(true),
    lost = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const accessLost = useCallback(
    (failure: unknown, preserveQuery?: readonly unknown[]) => {
      const code =
        failure instanceof BackendError
          ? failure.code
          : failure instanceof Error
            ? failure.message
            : undefined;
      if (
        !code ||
        !["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED", "FORBIDDEN"].includes(code)
      )
        return false;
      lost.current = true;
      setSelected(undefined);
      setSessionDraft(undefined);
      setInitialDraft(undefined);
      setCreateSource(undefined);
      setCreateOpen(false);
      setReview(undefined);
      setDrafts({});
      setChangesOpen(false);
      setNotice(undefined);
      setError(undefined);
      for (const key of [
        "schedule-sources",
        "schedule-range",
        "schedule-draft-members",
        "schedule-draft-series",
        "schedule-availability",
        "schedule-editor",
        "schedule-group",
        "schedule-group-people",
        "schedule-group-rights",
        "schedule-replacements",
      ])
        queries.removeQueries({
          queryKey: [key, scope.accountId, scope.orgId, scope.centerId],
          predicate: (q) =>
            !preserveQuery || JSON.stringify(q.queryKey) !== JSON.stringify(preserveQuery),
        });
      void router.invalidate();
      return true;
    },
    [queries, router, scope.accountId, scope.orgId, scope.centerId],
  );
  // Losing the work list alone leaves the program as it is.
  const workAccessLost = useCallback(
    (failure: unknown) =>
      failure instanceof BackendError && failure.code === "FORBIDDEN" ? true : accessLost(failure),
    [accessLost],
  );
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  // The layout keeps a locked page through a failed refresh, so its open command stays too.
  const center =
    (!workspace.isError || workLocked) && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const displayTimeZone = useReadyDisplayTimeZone(center?.timezone);
  const canDecide = offersAction(workspace.data, scope.centerId, "center.manage"),
    canPlan = offersAction(workspace.data, scope.centerId, "schedule.manage"),
    canBook = offersAction(workspace.data, scope.centerId, "reservation.write");
  const access: ScheduleAccess = canDecide ? "decide" : canPlan ? "operate" : "view";
  const sources = useQuery({
    queryKey: [
      "schedule-sources",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      center?.version,
      displayTimeZone,
      ...(access === "decide" ? [] : [access]),
    ],
    queryFn: async ({ queryKey, client, signal }) => {
      try {
        const source = await readScheduleSources(scope, { client, signal }, center, access);
        const initialDate = await scheduleLocalDate(now, displayTimeZone ?? source.center.timezone);
        return { ...source, initialDate };
      } catch (failure) {
        if (accessLost(failure, queryKey)) command.abandon();
        throw failure;
      }
    },
    enabled: !!center && !!displayTimeZone,
    ...temporaryReadRetry,
  });
  const initialOpened = useRef(false);
  useEffect(() => {
    const source = sources.data;
    if (!source || initialOpened.current || (!initialSession && !initialCreate)) return;
    const controller = new AbortController();
    if (initialCreate && !initialSession) {
      if (access === "view") return;
      void Promise.resolve().then(() => {
        if (controller.signal.aborted || lost.current) return;
        initialOpened.current = true;
        setCreateSource(source);
        setCreateDraft(emptyCreate(source.initialDate));
        setCreateOpen(true);
      });
      return () => {
        controller.abort();
      };
    }
    void openScheduleEditor(
      queries,
      { accountId: scope.accountId, orgId: scope.orgId, centerId: scope.centerId },
      initialSession!,
      access,
      displayTimeZone ?? source.center.timezone,
    )
      .then(async (editor) => {
        const draft = await scheduleSessionDraft(
          editor.session,
          editor.resources,
          displayTimeZone ?? source.center.timezone,
        );
        if (controller.signal.aborted || lost.current) return;
        initialOpened.current = true;
        setUnread(undefined);
        setSelected(editor);
        setSessionDraft(draft);
        setInitialDraft(draft);
        setSessionTitle(
          editor.session.title ??
            source.resources.classes.find((row) => row.id === editor.session.class_id)?.name ??
            t(($) => $.sessionDetail.title),
        );
        setMode(
          editor.session.state !== "planned" ||
            Date.parse(editor.session.starts_at) <= Date.now() ||
            (!editor.resources && ["edit", "instructor"].includes(initialMode)) ||
            (initialMode === "cancel" && access !== "decide") ||
            (initialMode === "roster" && !canBook)
            ? "view"
            : initialMode,
        );
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (isTemporaryFailure(failure)) {
          setUnread({
            id: `session:${initialSession}`,
            retry: () => setOpenAttempt((attempt) => attempt + 1),
          });
          return;
        }
        setUnread(undefined);
        if (!accessLost(failure))
          setError(
            scheduleBackendError(
              failure instanceof BackendError ? failure.code : "SOURCE_UNAVAILABLE",
              t,
            ),
          );
      });
    return () => {
      controller.abort();
    };
  }, [
    initialCreate,
    initialSession,
    initialMode,
    access,
    canBook,
    sources.data,
    scope.accountId,
    scope.orgId,
    scope.centerId,
    accessLost,
    t,
    displayTimeZone,
    queries,
    openAttempt,
  ]);
  const calendarOptions = scheduleRangeQuery(
    scope,
    range,
    {
      ...(room ? { roomId: room } : {}),
      ...(instructor ? { instructorId: instructor } : {}),
    },
    access === "view",
  );
  const calendar = useQuery({
    ...calendarOptions,
    enabled: Boolean(sources.data && range),
    // The page stays open at the desk all day.
    refetchInterval: 60_000,
    // Another room or instructor, or a day of the shown week, keeps the rows until its own arrive.
    placeholderData: (previous, query) =>
      range &&
      Date.parse(String(query?.queryKey[4])) <= Date.parse(range.starts_at) &&
      Date.parse(String(query?.queryKey[5])) >= Date.parse(range.ends_at)
        ? previous
        : undefined,
  });
  const availability = useQuery({
    queryKey: [...scheduleCacheKeys.availability(scope), instructor],
    queryFn: ({ client, signal }) =>
      readScheduleAvailability(scope, instructor, { client, signal }),
    // Only a center manager may read another person's hours and leave.
    enabled: Boolean(instructor && canDecide),
    ...temporaryReadRetry,
  });
  const hours = keepsReadContent(availability) ? availability.data : undefined;
  const unavailable = useQuery({
    queryKey: [
      "schedule-unavailable",
      hours,
      range?.starts_at,
      range?.ends_at,
      sources.data?.center.timezone,
    ],
    queryFn: () => scheduleUnavailable(hours!, range!, sources.data!.center.timezone),
    enabled: Boolean(hours && range && sources.data),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const hasFuture = useQuery({
    queryKey: [...scheduleCacheKeys.draftSeries(scope), firstDraft?.id],
    queryFn: ({ client, signal }) =>
      readScheduleHasFutureSessions(scope, firstDraft!.id, { client, signal }),
    enabled: Boolean(changesOpen && firstDraft && canDecide),
    ...temporaryReadRetry,
  });
  const scopeToPreview = hasFuture.data ? changeScope : "single";
  const previewIds =
    changesOpen && review?.operation === "session_change_apply_v1"
      ? (review.preview.sessions ?? []).map((item) => item.session_id)
      : [];
  const draftIds = draftRows.map((row) => row.id);
  const reviewedIds = [...new Set([...draftIds, ...previewIds])];
  const editedId =
    selected?.session.state === "planned" && ["edit", "instructor", "cancel"].includes(mode)
      ? selected.session.id
      : undefined;
  const countedIds = [...new Set([...reviewedIds, ...(editedId ? [editedId] : [])])];
  const memberReads = useQueries({
    queries: countedIds.map((id) => ({
      queryKey: [...scheduleCacheKeys.draftMembers(scope), id],
      queryFn: ({ client, signal }: { client: typeof queries; signal: AbortSignal }) =>
        readScheduleDraftMembers(scope, id, { client, signal }),
      ...temporaryReadRetry,
    })),
  });
  const members = new Map(
    countedIds.map((id, index) => [
      id,
      memberReads[index]?.isSuccess ? memberReads[index].data : undefined,
    ]),
  );
  const draftTimezone = displayTimeZone ?? center?.timezone;
  const { date, time, duration, offset } = sessionDraft ?? {};
  const draftInterval = useQuery({
    queryKey: ["schedule-draft-interval", draftTimezone, date, time, duration, offset],
    queryFn: () => scheduleInterval(draftTimezone!, date!, time!, Number(duration), offset),
    enabled: mode === "edit" && Boolean(draftTimezone && date && time),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const newSession = createDraft.mode === "single" ? createDraft : undefined;
  const newInterval = useQuery({
    queryKey: [
      "schedule-draft-interval",
      draftTimezone,
      newSession?.date,
      newSession?.time,
      newSession?.duration,
      newSession?.offset,
    ],
    queryFn: () =>
      scheduleInterval(
        draftTimezone!,
        newSession!.date,
        newSession!.time,
        Number(newSession!.duration),
        newSession!.offset,
      ),
    enabled: createOpen && Boolean(draftTimezone && newSession?.date && newSession.time),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  function retryMembers(ids: string[]) {
    const failed = ids.flatMap((id) => memberReads[countedIds.indexOf(id)] ?? []);
    if (!failed.some((read) => read.isError)) return undefined;
    return () => {
      for (const read of failed) if (read.isError) void read.refetch();
    };
  }
  function countMembers(ids: string[]) {
    const counts = ids.map((id) => members.get(id));
    return counts.every((count) => count !== undefined)
      ? counts.reduce((sum, count) => sum + count, 0)
      : undefined;
  }
  function completionMessage(intent: ScheduleIntent): string {
    const { center, resources } = sources.data!;
    const dated = (value: string, options: Intl.DateTimeFormatOptions) =>
      displayDateTime({
        ...options,
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: center.timezone,
      }).format(new Date(value));
    switch (intent.operation) {
      case "session_create_v1":
        return t(($) => $.schedule.completed.created, {
          date: dated(intent.request.interval.starts_at, { hour: "2-digit", minute: "2-digit" }),
        });
      case "program_apply_v1":
        return t(($) => $.schedule.completed.series, {
          count: intent.expectedSessions.length,
          name:
            resources.classes.find((row) => row.id === createDraft.classId)?.name ??
            t(($) => $.schedule.unknown),
        });
      case "session_cancel_apply_v1":
        return sessionDraft?.scope === "this_and_future"
          ? t(($) => $.schedule.completed.cancelledSeries, {
              count: intent.expectedSessions.length,
            })
          : t(($) => $.schedule.completed.cancelled);
      case "replacement_session_create_v1":
        return t(($) => $.schedule.completed.replacement);
      case "session_change_apply_v1":
        if (changesOpen || !selected)
          return t(($) => $.schedule.completed.drafts, { count: intent.expectedSessions.length });
        return sessionDraft?.scope === "this_and_future"
          ? t(($) => $.schedule.completed.future)
          : t(($) => $.schedule.completed.single, { date: dated(selected.session.starts_at, {}) });
    }
  }
  const command = useScheduleCommand({
    onAccessLost: (failure) => {
      // The server refuses a staff member's capacity or a manager's open offer with the same code
      // as a removed permission. Keep the form and re-read the own permissions instead.
      if (access === "operate" && failure instanceof BackendError && failure.code === "FORBIDDEN") {
        setError(t(($) => $.schedule.errors.operatorLimit));
        void workspace.refetch();
        return false;
      }
      return accessLost(failure);
    },
    onRefresh: async (intent) => {
      await invalidateCachedFamilies(queries, [
        ...sessionScheduleFamilies(scope),
        sessionDetailKeys.center(scope),
        scheduleCacheKeys.instructorSession(scope),
        ...(intent.operation === "replacement_session_create_v1"
          ? [
              [
                "schedule-replacements",
                scope.accountId,
                scope.orgId,
                scope.centerId,
                intent.request.replaces_id,
              ],
            ]
          : []),
      ]);
      const result = await calendar.refetch();
      if (result.error) throw result.error;
      const temporal = await getTemporal();
      const completed = new Set(intent.expectedSessions.map((x) => x.id));
      const remaining = { ...drafts };
      for (const expected of intent.expectedSessions) {
        const draft = remaining[expected.id];
        if (!draft) continue;
        if (expected.state === "cancelled") {
          delete remaining[expected.id];
          continue;
        }
        const interval = expected.interval;
        if (!interval) continue;
        if (
          temporal.Instant.from(interval.starts_at).equals(temporal.Instant.from(draft.start)) &&
          temporal.Instant.from(interval.ends_at).equals(temporal.Instant.from(draft.end))
        ) {
          delete remaining[expected.id];
        } else {
          remaining[expected.id] = {
            ...draft,
            originalStart: interval.starts_at,
            originalEnd: interval.ends_at,
          };
        }
      }
      setDrafts(remaining);
      if (!Object.keys(remaining).length) setChangesOpen(false);
      setChangeScope("single");
      // Telafi istenen iptalde panel, telafi seansının oluşturulması için açık kalır.
      const awaitsReplacement =
        intent.operation === "session_cancel_apply_v1" && Boolean(sessionDraft?.replacement);
      if (awaitsReplacement && selected && completed.has(selected.session.id)) {
        const session = await readScheduleSession(scope, selected.session.id, false, undefined, {
          include_series: true,
        });
        const shown = await sessionInTimeZone(
          session,
          displayTimeZone ?? sources.data!.center.timezone,
        );
        if (mounted.current) setSelected({ ...selected, session: shown });
      }
      if (!mounted.current) return;
      setCompletion({ message: completionMessage(intent), keepsPanel: awaitsReplacement });
      setReview(undefined);
      setError(undefined);
    },
  });
  useCompletion(command.state === "saved" ? completion?.message : undefined, () => {
    setCreateOpen(false);
    if (!completion?.keepsPanel) setSelected(undefined);
  });
  const { abandon } = command;
  useEffect(() => {
    if (!lost.current && calendar.error && accessLost(calendar.error, calendarOptions.queryKey))
      abandon();
  }, [calendar.error, calendarOptions.queryKey, accessLost, abandon]);
  const locked = busy || command.locked || rosterLocked || workLocked;
  const dirty = Object.keys(drafts).length > 0;
  const blocker = useBlocker({
    shouldBlockFn: () => !lost.current && dirty && !command.locked,
    enableBeforeUnload: dirty && !command.locked,
    disabled: !dirty || command.locked,
    withResolver: true,
  });
  useEffect(() => {
    onLockChange(locked || dirty);
    return () => onLockChange(false);
  }, [locked, dirty, onLockChange]);
  const onRange = useCallback(
    (next: { start: string; end: string; timezone: string }) =>
      setRange((old) =>
        old?.starts_at === next.start && old.ends_at === next.end
          ? old
          : { starts_at: next.start, ends_at: next.end },
      ),
    [],
  );
  function handle(failure: unknown) {
    if (access === "operate" && failure instanceof BackendError && failure.code === "FORBIDDEN") {
      setError(t(($) => $.schedule.errors.operatorLimit));
      void workspace.refetch();
      return;
    }
    if (accessLost(failure)) {
      command.abandon();
      return;
    }
    if (failure instanceof ScheduleTimeError) {
      setOffsetRequests(failure.requests);
      setError(
        failure.message === "SCHEDULE_TIME_GAP"
          ? t(($) => $.schedule.timeGap)
          : t(($) => $.schedule.timeAmbiguous),
      );
    } else if (failure instanceof BackendError) {
      setError(scheduleBackendError(failure.code, t));
    } else
      setError(
        failure instanceof Error && failure.message === "SCHEDULE_PREVIEW_STALE"
          ? t(($) => $.schedule.stale)
          : t(($) => $.schedule.invalid),
      );
  }
  async function perform(action: () => Promise<void>) {
    if (reading.current || locked || lost.current) return;
    reading.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      if (mounted.current) handle(failure);
    } finally {
      reading.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function resetReview(clearOffsets = true) {
    setReview(undefined);
    setError(undefined);
    setUnread(undefined);
    setNotice(undefined);
    if (clearOffsets) setOffsetRequests([]);
    command.reset();
  }
  function guarded(action: () => void) {
    if (locked) return;
    if (dirty) {
      afterDiscard.current = action;
      setDiscard(true);
    } else action();
  }
  async function openSession(id: string) {
    const entry = calendar.data?.entries.find((x) => `${x.type}:${x.item.id}` === id);
    if (!entry) return;
    if (entry.type === "event") {
      const eventId = entry.item.id;
      void navigate({
        to: "/o/$orgId/c/$centerId/events/$eventId",
        params: { orgId: scope.orgId, centerId: scope.centerId, eventId },
      });
      return;
    }
    await perform(async () => {
      const timezone = displayTimeZone ?? sources.data!.center.timezone;
      const editor = await openScheduleEditor(
        queries,
        scope,
        entry.item.id,
        access,
        timezone,
        entry.item.starts_at,
      ).catch((failure: unknown) => {
        const temporary = isTemporaryFailure(failure);
        if (mounted.current)
          setUnread(temporary ? { id, retry: () => void openSession(id) } : undefined);
        if (!temporary) throw failure;
      });
      if (!editor) return;
      const draft = await scheduleSessionDraft(editor.session, editor.resources, timezone);
      if (!mounted.current) return;
      resetReview();
      setSelected(editor);
      setSessionDraft(draft);
      setInitialDraft(draft);
      setSessionTitle(editor.session.title ?? entry.item.title);
      setMode("view");
    });
  }
  async function submitCreate() {
    await perform(async () => {
      if (!createSource) return;
      const fresh = await readScheduleSources(
        scope,
        undefined,
        access === "decide" ? undefined : center,
        access,
      );
      const freshClass = fresh.resources.classes.find((row) => row.id === createDraft.classId);
      const reviewedClass = createSource.resources.classes.find(
        (row) => row.id === createDraft.classId,
      );
      const freshDiscipline = fresh.resources.disciplines.find(
        (row) => row.id === freshClass?.disciplineId,
      );
      const reviewedDiscipline = createSource.resources.disciplines.find(
        (row) => row.id === reviewedClass?.disciplineId,
      );
      const same =
        fresh.center.timezone === createSource.center.timezone &&
        freshClass?.version === reviewedClass?.version &&
        freshDiscipline?.studio?.paired === reviewedDiscipline?.studio?.paired &&
        fresh.resources.rooms.find((x) => x.id === createDraft.roomId)?.version ===
          createSource.resources.rooms.find((x) => x.id === createDraft.roomId)?.version;
      if (!same) throw new Error("SCHEDULE_PREVIEW_STALE");
      if (createDraft.mode === "single") {
        const intent = await singleSessionIntent(fresh, createDraft, displayTimeZone);
        if (!mounted.current) return;
        command.reset();
        await command.start(intent);
      } else {
        const next = await previewScheduleProgram(fresh, createDraft, displayTimeZone);
        if (mounted.current) {
          setReview(next);
          setNotice(next.preview.blockers.length ? undefined : t(($) => $.schedule.previewReady));
        }
      }
    });
  }
  async function previewSession(sessionDraft: ScheduleSessionDraft) {
    await perform(async () => {
      if (!selected || !initialDraft || !sources.data) return;
      const fresh =
        mode === "cancel"
          ? { session: await readScheduleSession(scope, selected.session.id), resources: null }
          : await readScheduleEditor(scope, selected.session.id, undefined, access);
      if (
        fresh.session.version !== selected.session.version ||
        Date.parse(fresh.session.starts_at) <= Date.now()
      )
        throw new Error("SCHEDULE_PREVIEW_STALE");
      const chosenReason = [
        sessionDraft.reason === t(($) => $.schedule.cancelReasons.other) ? "" : sessionDraft.reason,
        sessionDraft.note.trim(),
      ]
        .filter(Boolean)
        .join(": ");
      let next: ScheduleReview;
      if (mode === "cancel")
        next = await previewScheduleCancel(
          scope,
          fresh.session,
          chosenReason,
          sessionDraft.notify,
          sessionDraft.scope,
        );
      else {
        if (!fresh.resources) throw new Error("SCHEDULE_EDITOR_UNAVAILABLE");
        const patch: SessionPatch = {};
        if (mode === "instructor") {
          if (
            !sources.data.instructors.some(
              (x) => x.assignable && x.person.id === sessionDraft.instructorId,
            )
          )
            throw new Error("SCHEDULE_INVALID");
          patch.assignments = [
            ...fresh.session.assignments.filter((x) => x.duty !== "instructor"),
            { person_id: sessionDraft.instructorId, duty: "instructor" },
          ];
        } else if (mode === "edit") {
          if (
            sessionDraft.date !== initialDraft.date ||
            sessionDraft.time !== initialDraft.time ||
            sessionDraft.duration !== initialDraft.duration
          )
            patch.interval = await scheduleInterval(
              displayTimeZone ?? sources.data.center.timezone,
              sessionDraft.date,
              sessionDraft.time,
              Number(sessionDraft.duration),
              sessionDraft.offset,
            );
          if (sessionDraft.roomId !== initialDraft.roomId) {
            if (!sources.data.resources.rooms.some((x) => x.active && x.id === sessionDraft.roomId))
              throw new Error("SCHEDULE_INVALID");
            patch.resources = [
              ...fresh.resources.filter((x) => x.kind !== "room"),
              { kind: "room", id: sessionDraft.roomId },
            ];
          }
          if (
            canDecide &&
            (["capacity", "leader", "follower"] as const).some(
              (key) => sessionDraft[key] !== initialDraft[key],
            )
          ) {
            const { leader, follower } = sessionDraft;
            const total = Number(sessionDraft.capacity);
            if (!/^\d+$/.test(sessionDraft.capacity) || !Number.isSafeInteger(total))
              throw new Error("SCHEDULE_INVALID");
            patch.capacity =
              leader || follower
                ? partnerCapacity({ leader, follower })
                : { total, categories: fresh.session.capacity.categories ?? null };
          }
        } else throw new Error("SCHEDULE_INVALID");
        next = await previewScheduleChange(scope, fresh.session, patch, {
          scope: canDecide ? sessionDraft.scope : "single",
          reason: mode === "instructor" ? chosenReason : sessionDraft.reason,
          notifyMembers: sessionDraft.notify,
        });
      }
      if (!mounted.current) return;
      setReview(next);
      const { blockers, effects, sessions = [], notify_member_count: notified = 0 } = next.preview;
      if (blockers.length) return;
      // A series cancellation names its sessions only in the preview, so the ready preview opens a confirmation.
      if (mode === "cancel" && sessionDraft.scope === "this_and_future") return;
      // The person confirmed the effect on screen; anything the preview adds needs a new look.
      const count = members.get(selected.session.id);
      const shown =
        count !== undefined &&
        (mode === "cancel"
          ? effects.filter(({ entity }) => entity.type === "reservations").length === count &&
            !effects.some(({ entity }) => entity.type === "waitlist_entries")
          : sessions.length === 1 &&
            !scheduleWarnings(next.preview, t).length &&
            (!sessionDraft.notify || notified <= count));
      if (!shown) return setNotice(t(($) => $.schedule.effectChanged));
      command.reset();
      await command.start(scheduleApplyIntent(next));
    });
  }
  const failDraftPreview = useEffectEvent(handle);
  const draftReason = reason.trim();
  const { accountId, orgId, centerId } = scope;
  useEffect(() => {
    if (!changesOpen || !firstDraft || !draftReason) return;
    const controller = new AbortController();
    const { signal } = controller;
    const context = { client: queries, signal };
    const draftScope = { accountId, orgId, centerId };
    const timeout = setTimeout(() => {
      void (async () => {
        try {
          const session = await readScheduleSession(draftScope, firstDraft.id, false, context);
          if (
            Date.parse(session.starts_at) <= Date.now() ||
            Date.parse(firstDraft.start) <= Date.now() ||
            Date.parse(session.starts_at) !== Date.parse(firstDraft.originalStart) ||
            Date.parse(session.ends_at) !== Date.parse(firstDraft.originalEnd)
          )
            throw new Error("SCHEDULE_PREVIEW_STALE");
          const next = await previewScheduleChange(
            draftScope,
            session,
            { interval: { starts_at: firstDraft.start, ends_at: firstDraft.end } },
            { scope: scopeToPreview, reason: draftReason, notifyMembers: draftNotifyMembers },
            context,
          );
          if (!signal.aborted) setReview(next);
        } catch (failure) {
          if (!signal.aborted) failDraftPreview(failure);
        }
      })();
    }, 500);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [
    changesOpen,
    firstDraft,
    draftReason,
    draftNotifyMembers,
    scopeToPreview,
    draftPreviewAttempt,
    accountId,
    orgId,
    centerId,
    queries,
  ]);
  async function apply() {
    if (locked || !review) return;
    if (
      selected?.session.state === "planned" &&
      Date.parse(selected.session.starts_at) <= Date.now()
    ) {
      resetReview();
      setMode("view");
      return;
    }
    try {
      const intent = scheduleApplyIntent(review);
      command.reset();
      await command.start(intent);
    } catch (failure) {
      handle(failure);
    }
  }
  async function replacement(sessionDraft: ScheduleSessionDraft) {
    await perform(async () => {
      if (!selected || !sources.data) return;
      if (
        !sources.data.resources.rooms.some(
          (x) => x.id === sessionDraft.replacementRoomId && x.active,
        )
      )
        throw new Error("SCHEDULE_INVALID");
      const interval = await scheduleInterval(
        displayTimeZone ?? sources.data.center.timezone,
        sessionDraft.replacementDate,
        sessionDraft.replacementTime,
        Number(sessionDraft.duration),
        sessionDraft.replacementOffset,
      );
      const intent = await replacementSessionIntent(
        scope,
        selected.session,
        interval,
        sessionDraft.replacementRoomId,
      );
      if (!mounted.current) return;
      command.reset();
      await command.start(intent);
    });
  }
  const message =
    command.state === "unknown"
      ? t(($) => $.schedule.writeUnknown)
      : command.state === "saved-unread"
        ? t(($) => $.schedule.savedUnread)
        : command.state === "stale"
          ? t(($) => $.schedule.stale)
          : command.state === "rejected"
            ? t(($) => $.schedule.rejected)
            : command.state === "pending"
              ? t(($) => $.schedule.receiptPending)
              : notice;
  const source = sources.data;
  // The work list keeps this one place in every state of the program: remounting
  // it would drop a followup result whose outcome is still unknown.
  const page = (content: ReactNode, header?: ComponentProps<typeof ScheduleHeader>) => (
    <div className="schedule-page flex w-full min-w-0 max-w-304 flex-col gap-4">
      <ScheduleHeader offersAdd={canPlan} {...header} />
      {center && (
        <OverviewWorkList
          scope={scope}
          timezone={displayTimeZone ?? center.timezone}
          isDisabled={locked}
          onLockChange={setWorkLocked}
          onAccessLost={workAccessLost}
        />
      )}
      {content}
    </div>
  );
  if (sources.isPending) return page(<ScheduleLoading />);
  if (!source || !keepsReadContent(sources))
    return page(
      <Card>
        <CardContent>
          <Empty>
            <EmptyDescription>{t(($) => $.schedule.sourceUnavailable)}</EmptyDescription>
            <ReadRetryButton
              onPress={() => {
                void sources.refetch();
              }}
            />
          </Empty>
        </CardContent>
      </Card>,
    );
  const allEvents = scheduleEvents(calendar.data?.entries ?? [], source, clock).map((event) => {
    const draft = drafts[event.id.replace(/^session:/, "")];
    return draft ? { ...event, start: draft.start, end: draft.end, draft: true } : event;
  });
  const events = withoutReplacedCancellations(allEvents);
  const rooms = source.resources.rooms.map((x) => ({
      id: x.id,
      label: x.name,
      capacity: x.capacity,
    })),
    teachers = [
      ...new Map(
        source.instructors.map((x) => [
          x.person.id,
          { id: x.person.id, label: x.person.display_name },
        ]),
      ).values(),
    ];
  const activeRooms = rooms.filter((x) =>
      source.resources.rooms.some((r) => r.id === x.id && r.active),
    ),
    activeTeachers = teachers.filter((x) =>
      source.instructors.some((r) => r.person.id === x.id && r.assignable),
    );
  // Background refreshes keep the last verified range on screen. Commands read
  // the current session again before their preview.
  const ready = keepsReadContent(calendar);
  const teacher = teachers.find((row) => row.id === instructor);
  const format = (value: string) =>
    displayDateTime({
      timeZone: source.center.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  const shortDate = displayDateTime(
    {
      timeZone: source.center.timezone,
      weekday: "short",
    },
    i18n.language,
  );
  const shortTime = displayDateTime(
    {
      timeZone: source.center.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    },
    i18n.language,
  );
  const formatDraftTime = (value: string) => {
    const date = new Date(value);
    return `${shortDate.format(date)} ${shortTime.format(date)}`;
  };
  const dayOf = displayDateTime({
    timeZone: displayTimeZone ?? source.center.timezone,
    dateStyle: "short",
  });
  function openDetail(tab?: "participants" | "attendance") {
    if (locked || !selected) return;
    void navigate({
      to: "/o/$orgId/c/$centerId/sessions/$sessionId",
      params: { orgId: scope.orgId, centerId: scope.centerId, sessionId: selected.session.id },
      search: tab ? { tab } : {},
    });
  }
  const newIntervals = newSession
    ? newInterval.data
      ? [newInterval.data]
      : []
    : (review?.preview.sessions ?? []).map((item) => item.interval);
  const previewRows = newIntervals.map((interval) => ({
    label: `${shortDate.format(new Date(interval.starts_at))} ${format(interval.starts_at)} - ${shortTime.format(new Date(interval.ends_at))}`,
    value: rooms.find((room) => room.id === createDraft.roomId)?.label ?? "",
    quiet: true,
  }));
  const previewError =
    error ??
    (review?.preview.blockers.length
      ? [
          ...new Set(
            review.preview.blockers.map((blocker) => scheduleBackendError(blocker.code, t)),
          ),
        ].join(" ")
      : undefined);
  const canApply = Boolean(
    review && !review.preview.blockers.length && command.state === "ready" && !locked,
  );
  const applying = Boolean(review) && command.busy && !busy;
  // A missing edit projection must not hide resources already read for
  // this exact calendar/session version. They remain read-only context.
  const selectedCalendarEntry = calendar.data?.entries.find(
    (entry) =>
      entry.type === "session" &&
      entry.session.id === selected?.session.id &&
      entry.session.version === selected.session.version,
  );
  const past = Boolean(selected && Date.parse(selected.session.ends_at) <= clock);
  const readOnly = Boolean(selected && Date.parse(selected.session.starts_at) <= clock);
  const upcoming = !readOnly && selected?.session.state === "planned";
  const pendingMove = Boolean(upcoming && selected && drafts[selected.session.id]);
  const canRoster = Boolean(
    selected?.session.class_id &&
    selected.session.format === "group" &&
    selected.session.series?.kind !== "single" &&
    range,
  );
  const selectedPaired = source.resources.disciplines.find(
    (item) => item.id === selected?.session.discipline_id,
  )?.studio?.paired;
  const panel = selected
    ? scheduleSessionPanel(
        selected.session,
        selected.resources ?? selectedCalendarEntry?.item.resources ?? null,
        source,
        t,
        sessionTitle,
        past,
        upcoming,
        selectedCalendarEntry?.type === "session"
          ? selectedCalendarEntry.session.instructor_labels
          : undefined,
        displayTimeZone,
      )
    : undefined;
  if (panel && editedId && selected && sessionDraft && initialDraft)
    panel.effects = scheduleImpact(
      {
        mode,
        session: selected.session,
        draft: sessionDraft,
        initial: initialDraft,
        members: members.get(editedId),
        onRetryMembers: retryMembers([editedId]),
        review: review?.preview,
        roomName: (id) => rooms.find((room) => room.id === id)?.label,
        instructorName: teachers.find((x) => x.id === sessionDraft.instructorId)?.label,
        currentInstructor: panel.currentInstructor,
        interval: draftInterval.data,
        timezone: draftTimezone,
      },
      t,
    );
  const recovery = ["unknown", "saved-unread", "pending"].includes(command.state) ? (
    <div className="flex flex-wrap gap-2">
      {command.state === "unknown" && (
        <Button
          variant="outline"
          isDisabled={command.busy}
          onPress={() => {
            void command.retry();
          }}
        >
          {t(($) => $.schedule.retryWrite)}
        </Button>
      )}
      {["unknown", "saved-unread", "pending"].includes(command.state) && (
        <Button
          variant="outline"
          isDisabled={command.busy}
          onPress={() => {
            void command.readReceipt();
          }}
        >
          {command.state === "saved-unread"
            ? t(($) => $.schedule.readResult)
            : t(($) => $.schedule.readReceipt)}
        </Button>
      )}
    </div>
  ) : undefined;
  return page(
    <>
      {(message || error) && (
        <Alert id="schedule-notice" role={error ? "alert" : "status"}>
          <AlertDescription>{error ?? message}</AlertDescription>
          {!createOpen && !selected && !changesOpen && recovery}
        </Alert>
      )}
      <ScheduleView
        key={displayTimeZone ?? source.center.timezone}
        events={events}
        cancelled={allEvents.filter((event) => event.state === "cancelled")}
        timezone={displayTimeZone ?? source.center.timezone}
        initialDate={source.initialDate}
        rooms={rooms}
        instructors={teachers}
        room={room}
        instructor={instructor}
        state={ready ? "ready" : calendar.isError ? "error" : "loading"}
        failed={calendar.isError || sources.isError}
        replacing={calendar.isPlaceholderData}
        refreshing={calendar.isFetching}
        locked={locked}
        pending={draftRows.length}
        affectedMembers={countMembers(draftIds)}
        onRange={onRange}
        onRoom={(id) => guarded(() => setRoom(id))}
        onInstructor={(id) => guarded(() => setInstructor(id))}
        onEvent={(id) => {
          if (id === unread?.id) unread.retry();
          else void openSession(id);
        }}
        onDraftMoveRejected={() => setError(t(($) => $.schedule.invalidMove))}
        onDraftChange={
          !canPlan
            ? undefined
            : (change) => {
                const entry = calendar.data?.entries.find(
                  (x) => x.type === "session" && `session:${x.item.id}` === change.id,
                );
                if (
                  !entry ||
                  entry.type !== "session" ||
                  entry.session.state !== "planned" ||
                  locked
                )
                  return;
                resetReview();
                setDrafts((old) => ({
                  ...old,
                  [entry.item.id]: {
                    ...change,
                    id: entry.item.id,
                    title: entry.item.title,
                    room: events.find((event) => event.id === change.id)?.room ?? null,
                    originalStart: entry.item.starts_at,
                    originalEnd: entry.item.ends_at,
                  },
                }));
              }
        }
        onUndo={() => {
          afterDiscard.current = undefined;
          setDiscard(true);
        }}
        onSave={() => {
          resetReview();
          setChangeScope("single");
          setReason("");
          setDraftNotifyMembers(true);
          setChangesOpen(true);
        }}
        onRetry={
          calendar.isError
            ? () => {
                void calendar.refetch();
              }
            : undefined
        }
        onRetrySources={
          sources.isError
            ? () => {
                void sources.refetch();
              }
            : undefined
        }
        unread={unread?.id}
        availability={
          teacher && {
            name: teacher.label,
            unavailable: unavailable.data,
            failed: isTemporaryFailure(availability.error),
          }
        }
        onRetryAvailability={() => {
          void availability.refetch();
        }}
      />
      <ScheduleCreateSheet
        canRepeat={canDecide}
        recoveryActions={recovery}
        open={createOpen}
        scope={scope}
        timezone={displayTimeZone ?? source.center.timezone}
        draft={createDraft}
        classes={source.resources.classes
          .filter((x) => x.active)
          .map((x) => {
            const discipline = source.resources.disciplines.find(
              (entry) => entry.id === x.disciplineId,
            );
            const studio = discipline?.studio;
            return {
              id: x.id,
              label: discipline ? `${x.name} · ${discipline.name}` : x.name,
              paired: studio?.paired,
              duration: studio?.suggested_duration_minutes.toString(),
              roomId: activeRooms.find((room) => room.id === studio?.suggested_room_id)?.id,
            };
          })}
        rooms={activeRooms}
        instructors={activeTeachers}
        offsetChoices={createDraft.mode === "single" ? offsetRequests[0]?.choices : undefined}
        offsetRequests={createDraft.mode === "weekly" ? offsetRequests : undefined}
        preview={previewRows}
        locked={locked}
        submitting={busy}
        applying={applying}
        notice={message}
        error={previewError}
        onClose={() => {
          if (!locked) {
            setCreateOpen(false);
            resetReview();
          }
        }}
        onDraft={(draft) => {
          const changed =
            draft.date !== createDraft.date ||
            draft.time !== createDraft.time ||
            draft.weeks !== createDraft.weeks ||
            draft.weekdays.join() !== createDraft.weekdays.join();
          setCreateDraft(changed ? { ...draft, offset: "", offsets: {} } : draft);
          resetReview(changed);
        }}
        onSubmit={() => {
          void submitCreate();
        }}
        onApply={
          createDraft.mode === "weekly" && (canApply || applying)
            ? () => {
                void apply();
              }
            : undefined
        }
      />
      {selected && sessionDraft && panel && (
        <ScheduleSessionSheet
          onDetail={
            past && selected.session.state === "cancelled"
              ? undefined
              : () => openDetail(readOnly ? "attendance" : undefined)
          }
          onAttendance={
            upcoming &&
            dayOf.format(new Date(selected.session.starts_at)) === dayOf.format(new Date(clock))
              ? () => openDetail("attendance")
              : undefined
          }
          participantsContent={
            selected.session.state !== "cancelled" && (
              <ScheduleParticipants
                scope={scope}
                sessionId={selected.session.id}
                besideGroup={!readOnly && canRoster}
                isDisabled={locked}
                onAll={() => openDetail("participants")}
              />
            )
          }
          recoveryActions={recovery}
          open
          mode={readOnly ? "view" : mode}
          readOnly={readOnly}
          past={past}
          upcoming={upcoming}
          panel={panel}
          draft={sessionDraft}
          originalDate={initialDraft?.date ?? sessionDraft.date}
          rooms={activeRooms}
          instructors={activeTeachers}
          offsetChoices={offsetRequests[0]?.choices}
          locked={locked}
          submitting={busy}
          applying={applying}
          notice={
            [
              mode === "instructor" && selected.session.instructor_required !== undefined
                ? t(($) => $.earnings.offers.pendingInfo)
                : null,
              !past && selected.session.state === "cancelled"
                ? t(($) => $.schedule.sessionStates.cancelled)
                : null,
              message ??
                (canPlan &&
                !readOnly &&
                !selected.resources &&
                mode !== "cancel" &&
                mode !== "roster"
                  ? t(($) => $.schedule.editorUnavailable)
                  : null),
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
          error={previewError}
          partnerLimits={
            initialDraft?.leader
              ? "required"
              : selectedPaired &&
                  selected.session.format === "group" &&
                  !selected.session.capacity.categories &&
                  !selected.session.capacity.held
                ? "optional"
                : undefined
          }
          seriesContinues={selected.session.series?.kind === "weekly"}
          canFuture={canDecide && selected.session.series?.kind !== "single"}
          canOperate={canPlan && (canDecide || selected.session.state === "planned")}
          canDecide={canDecide}
          canBook={canBook}
          onPlanReplacement={
            !canDecide && canPlan && !readOnly && selected.session.state === "cancelled"
              ? () => {
                  if (locked) return;
                  resetReview();
                  setSessionDraft({
                    ...sessionDraft,
                    replacement: true,
                    replacementRoomId:
                      activeRooms.find(({ id }) => id === sessionDraft.roomId)?.id ??
                      activeRooms[0]?.id ??
                      "",
                  });
                  setMode("cancel");
                }
              : undefined
          }
          canEdit={Boolean(selected.resources)}
          pendingMove={pendingMove}
          canRoster={canRoster}
          rosterAdd={rosterAdd}
          historyContent={
            selected.session.state === "cancelled" &&
            canPlan &&
            sources.data && (
              <ScheduleReplacements
                scope={scope}
                sessionId={selected.session.id}
                timezone={sources.data.center.timezone}
                onAccessLost={accessLost}
              />
            )
          }
          rosterContent={
            !readOnly &&
            canRoster &&
            selected.session.class_id &&
            sources.data && (
              <ScheduleRoster
                key={`${selected.session.id}:${mode === "roster"}`}
                scope={scope}
                session={{ ...selected.session, class_id: selected.session.class_id }}
                timezone={sources.data.center.timezone}
                editing={mode === "roster"}
                canRemove={canBook}
                canManage={canDecide}
                onLockChange={setRosterLocked}
                onAddState={setRosterAdd}
                onAdded={() => setMode("view")}
                onAccessLost={accessLost}
                onRefresh={async () => {
                  await invalidateCachedFamilies(queries, [
                    ...sessionScheduleFamilies(scope),
                    sessionDetailKeys.session(scope, selected.session.id),
                    scheduleCacheKeys.instructorSession(scope),
                  ]);
                  await calendar.refetch({ throwOnError: true });
                  const fresh = await openScheduleEditor(
                    queries,
                    scope,
                    selected.session.id,
                    access,
                    displayTimeZone ?? source.center.timezone,
                    selected.session.starts_at,
                  );
                  if (mounted.current) setSelected(fresh);
                }}
              />
            )
          }
          cancelled={selected.session.state === "cancelled"}
          onClose={() => {
            if (!locked) {
              setSelected(undefined);
              resetReview();
            }
          }}
          onMode={(value) => {
            if (
              locked ||
              (value !== "view" &&
                (readOnly || Date.parse(selected.session.starts_at) <= Date.now())) ||
              (value === "instructor" && pendingMove) ||
              (value === "roster" && (!canRoster || !canBook)) ||
              (value === "cancel" && !canDecide) ||
              (["edit", "instructor"].includes(value) && !canPlan) ||
              (!selected.resources && ["edit", "instructor"].includes(value))
            )
              return;
            resetReview();
            if (value === "view") setSessionDraft(initialDraft ?? sessionDraft);
            setMode(value);
          }}
          onDraft={
            mode !== "roster"
              ? (draft) => {
                  const changed =
                    draft.date !== sessionDraft.date ||
                    draft.time !== sessionDraft.time ||
                    draft.replacementDate !== sessionDraft.replacementDate ||
                    draft.replacementTime !== sessionDraft.replacementTime;
                  setSessionDraft(draft);
                  resetReview(changed);
                }
              : undefined
          }
          onPreview={
            !readOnly && mode !== "roster" && selected.session.state === "planned"
              ? previewSession
              : undefined
          }
          onApply={
            !readOnly && (canApply || applying)
              ? () => {
                  void apply();
                }
              : undefined
          }
          onReplacement={
            selected.session.state === "cancelled" && sessionDraft.replacement
              ? replacement
              : undefined
          }
        />
      )}
      <ScheduleEndSeriesDialog
        open={
          mode === "cancel" && sessionDraft?.scope === "this_and_future" && !readOnly && canApply
        }
        effects={panel?.effects ?? []}
        members={
          review?.preview.session_cancellation && (
            <ScheduleSeriesMembers
              scope={scope}
              previewId={review.preview.id}
              sessionIds={review.preview.session_cancellation.sessions.map((row) => row.session_id)}
            />
          )
        }
        onClose={resetReview}
        onConfirm={() => {
          void apply();
        }}
      />
      {changesOpen && (
        <ScheduleChangeDialog
          recoveryActions={recovery}
          rows={draftRows.map((draft) => ({
            id: draft.id,
            title: draft.title,
            room: draft.room,
            members: members.get(draft.id),
            onRetryMembers: retryMembers([draft.id]),
            from: formatDraftTime(draft.originalStart),
            to: formatDraftTime(draft.start),
            originalMinutes:
              (Date.parse(draft.originalEnd) - Date.parse(draft.originalStart)) / 60_000,
            minutes: (Date.parse(draft.end) - Date.parse(draft.start)) / 60_000,
          }))}
          scope={scopeToPreview}
          showScope={hasFuture.data === true}
          affectedMembers={countMembers(reviewedIds)}
          onRetryMembers={retryMembers(reviewedIds.filter((id) => !draftIds.includes(id)))}
          onRetryScope={
            hasFuture.isError
              ? () => {
                  void hasFuture.refetch();
                }
              : undefined
          }
          error={
            previewError ??
            (["unknown", "pending", "saved-unread", "stale", "rejected"].includes(command.state)
              ? message
              : undefined)
          }
          locked={locked}
          pending={command.busy}
          preparing={Boolean(
            draftReason && ((!review && !error) || memberReads.some((read) => read.isPending)),
          )}
          blocked={Boolean(review?.preview.blockers.length)}
          onScope={(value) => {
            if (scopeToPreview === value) return;
            setChangeScope(value);
            resetReview();
          }}
          onNotifyMembersChange={(value) => {
            setDraftNotifyMembers(value);
            resetReview();
          }}
          onReason={(value) => {
            setReason(value);
            if (value.trim() !== draftReason) resetReview();
          }}
          onClose={() => {
            if (!locked) {
              setChangesOpen(false);
              resetReview();
            }
          }}
          onSave={async () => {
            if (locked || review?.preview.blockers.length) return;
            if (
              !review ||
              Date.parse(review.preview.expires_at) <= Date.now() ||
              command.state === "stale" ||
              command.state === "rejected"
            ) {
              resetReview();
              setDraftPreviewAttempt((attempt) => attempt + 1);
            } else if (canApply) {
              await apply();
            }
          }}
        />
      )}
      <ScheduleDiscardDialog
        open={discard || blocker.status === "blocked"}
        onClose={() => {
          setDiscard(false);
          afterDiscard.current = undefined;
          if (blocker.status === "blocked") blocker.reset();
        }}
        onDiscard={() => {
          setDrafts({});
          setDiscard(false);
          setChangesOpen(false);
          resetReview();
          afterDiscard.current?.();
          afterDiscard.current = undefined;
          if (blocker.status === "blocked") blocker.proceed();
        }}
      />
    </>,
    {
      // A session opened by its address may lie outside the shown period.
      retry: unread && !events.some((event) => event.id === unread.id) && (
        <ReadRetryButton onPress={unread.retry} isDisabled={locked} />
      ),
      onAdd:
        ready && canPlan && !locked
          ? () =>
              guarded(() => {
                resetReview();
                setCreateSource(source);
                setCreateDraft(emptyCreate(source.initialDate));
                setCreateOpen(true);
              })
          : undefined,
    },
  );
}
