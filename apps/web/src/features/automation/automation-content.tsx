import { useWorkspaceQuery } from "../workspace/workspace-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { AutomationJobView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { capturePrivateReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";

import { useMemberCommand } from "../member-profile/use-member-command";
import { EventActionDialog } from "../events/event-action-dialog";
import { EventCommandNotice } from "../events/event-command-notice";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import { AutomationView, type AutomationHistoryRow, type AutomationTab } from "./automation-view";
import { AutomationJobDetails } from "./automation-job-details";
import {
  automationLegacyJobsQuery,
  readbackAutomationDirectory,
  resolveAutomationCenter,
  useAutomationDirectory,
} from "./automation-query";
import { useAutomationToggle, automationToggleMessage } from "./automation-toggle";
import { useAutomationRunNow } from "./automation-command";
import { AutomationRunDialog } from "./automation-run-dialog";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { AutomationEditor, type AutomationEditorProps } from "./automation-editor";
import {
  automationAt,
  readSegments,
  automationRetryRunIntent,
  segmentPageQuery,
  automationIntent,
  writeAutomation,
  readAutomationReceipt,
  readAutomationResult,
  type AutomationRecord,
} from "./automation";
import {
  automationDiscoveryKey,
  automationPageSize,
  readAutomationQueue,
  readAutomationRuns,
} from "./automation-discovery";
import { SegmentDiscovery } from "./segment-discovery";
import { automationJobTone, automationRunTone } from "./automation-presentation";
import { segmentDraft } from "./automation-form";
import type { SegmentRecord } from "./automation";
import { Button } from "@ftksaas/ui/components/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
type HistoryPage = {
  run: string | null | undefined;
  job: string | null | undefined;
  runOffset: number;
  jobOffset: number;
};
const firstHistoryPage: HistoryPage = {
  run: undefined,
  job: undefined,
  runOffset: 0,
  jobOffset: 0,
};

function AutomationPagination({
  label,
  hasPrevious,
  hasNext,
  disabled,
  onPrevious,
  onNext,
}: {
  label: string;
  hasPrevious: boolean;
  hasNext: boolean;
  disabled: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  if (!hasPrevious && !hasNext) return null;
  return (
    <Pagination aria-label={label} className="m-0 w-auto">
      <PaginationContent className="gap-2">
        <PaginationItem>
          <PaginationPrevious
            asButton
            text={false}
            aria-label={t(($) => $.people.previous)}
            variant="outline-subtle"
            size="icon-sm"
            className="size-8"
            isDisabled={disabled || !hasPrevious}
            onPress={onPrevious}
          />
        </PaginationItem>
        <PaginationItem>
          <PaginationNext
            asButton
            text={false}
            aria-label={t(($) => $.people.next)}
            variant="outline-subtle"
            size="icon-sm"
            className="size-8"
            isDisabled={disabled || !hasNext}
            onPress={onNext}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
export function AutomationContent({
  scope,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const { t } = useTranslation(),
    queries = useQueryClient(),
    router = useRouter();
  const [tab, setTab] = useState<AutomationTab>("automations"),
    [segmentCursors, setSegmentCursors] = useState<(string | undefined)[]>([undefined]),
    [segmentIndex, setSegmentIndex] = useState(0),
    [historyPages, setHistoryPages] = useState<HistoryPage[]>([firstHistoryPage]),
    [detail, setDetail] = useState<AutomationHistoryRow>(),
    [detailRetryError, setDetailRetryError] = useState(false),
    [detailCursors, setDetailCursors] = useState<(string | undefined)[]>([undefined]),
    [discovery, setDiscovery] = useState<{
      id: string;
      name: string;
      mode: "matches" | "automations";
    }>(),
    [selection, setSelection] = useState<AutomationEditorProps["selection"]>(),
    [action, setAction] = useState<{
      before: AutomationRecord;
      retry: AutomationJobView | { id: string; fingerprint: string; count: number };
    }>(),
    [locked, setLocked] = useState(false),
    [notice, setNotice] = useState<string>();
  const preflight = useRef(false),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const prefix = ["automation", scope.accountId, scope.orgId, scope.centerId];
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center = resolveAutomationCenter(workspace, scope, preservePending);
  const segmentSource = useQuery({
    ...segmentPageQuery(scope, segmentCursors[segmentIndex]),
    enabled: !!center && tab === "segments",
  });
  const segmentCursor = segmentSource.data?.next_cursor;
  const segmentLoop =
    !!segmentCursor && segmentCursors.slice(0, segmentIndex + 1).includes(segmentCursor);
  const segments = {
    error: segmentSource.error,
    isFetching: segmentSource.isFetching,
    data: segmentLoop ? undefined : segmentSource.data,
    isError: segmentLoop || segmentSource.isError,
  };
  const nextSegmentCursor = segments.isError ? undefined : segmentCursor;
  const history = historyPages.at(-1) ?? firstHistoryPage;
  const jobsEnabled = !!center && tab === "jobs";
  const legacySource = useQuery({
    ...automationLegacyJobsQuery(
      scope,
      history.job ?? undefined,
      historyPages.flatMap((page) => (page.job === null ? [] : [page.job])),
    ),
    enabled: jobsEnabled && history.job !== null,
  });
  const runsQuery = (cursor?: string, visited: readonly (string | undefined)[] = [cursor]) =>
    queryOptions({
      queryKey: [...prefix, "runs", cursor],
      queryFn: async (context) => {
        const page = await readAutomationRuns(scope, { state: "all" }, cursor, context);
        if (page.nextCursor && visited.includes(page.nextCursor))
          throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
        return page;
      },
      retry: false,
      refetchOnWindowFocus: false,
    });
  const runsSource = useQuery({
    ...runsQuery(
      history.run ?? undefined,
      historyPages.flatMap((page) => (page.run === null ? [] : [page.run])),
    ),
    enabled: jobsEnabled && history.run !== null,
  });
  const detailRun = detail?.kind === "run" ? detail.id : undefined;
  const detailQuery = (runId?: string, cursors: readonly (string | undefined)[] = [undefined]) =>
    queryOptions({
      queryKey: [...prefix, "run-jobs", runId, cursors.at(-1)],
      queryFn: async (context) => {
        const page = await readAutomationQueue(
          scope,
          { runId, state: "all", includeRetryFingerprint: true },
          cursors.at(-1),
          context,
        );
        if (page.nextCursor && cursors.includes(page.nextCursor))
          throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
        return page;
      },
      retry: false,
      refetchOnWindowFocus: false,
    });
  const detailSource = useQuery({
    ...detailQuery(detailRun, detailCursors),
    enabled: jobsEnabled && !!detailRun,
  });
  const accessLost = useCallback(
    (cause: unknown) => {
      if (
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(cause.code)) ||
        (cause instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(cause.message))
      ) {
        queries.removeQueries({ queryKey: ["automation", scope.accountId] });
        queries.removeQueries({ queryKey: ["automation-segment-choices", scope.accountId] });
        queries.removeQueries({ queryKey: ["automation-discovery", scope.accountId] });
        void router.invalidate();
        return true;
      }
      return false;
    },
    [queries, router, scope.accountId],
  );
  const toggle = useAutomationToggle(scope, {
    onAccessLost: accessLost,
    onSaved: () => resetCursors(),
  });
  const run = useAutomationRunNow(scope, {
    onAccessLost: accessLost,
    onSaved: () => resetCursors(),
  });
  // The dialog hides itself after the confirmed readback; the result stays as a status notice
  // until the next run opens.
  const runDone =
    run.result && run.target
      ? t(($) => $.automation.run.done, {
          name: run.target.name,
          count: run.preview?.counts.eligible ?? 0,
        })
      : undefined;
  const toastText = toggle.toast
    ? toggle.toast.enabled
      ? t(($) => $.automation.toastEnabled, { name: toggle.toast.name })
      : t(($) => $.automation.toastDisabled, { name: toggle.toast.name })
    : undefined;
  const screenLocked = locked || toggle.locked || run.locked;
  const directory = useAutomationDirectory(scope, {
    center,
    active: tab === "automations",
    locked: screenLocked,
    write: toggle.command.state,
  });
  const creationError = tab === "segments" ? segments.error : directory.error;
  const creationPlanBlocked =
    creationError instanceof BackendError && creationError.code === "PLAN_FEATURE_UNAVAILABLE";
  useEffect(() => {
    for (const cause of [
      workspace.error,
      directory.error,
      segments.error,
      legacySource.error,
      detailSource.error,
      runsSource.error,
    ])
      if (cause) accessLost(cause);
  }, [
    workspace.error,
    directory.error,
    segments.error,
    legacySource.error,
    detailSource.error,
    runsSource.error,
    accessLost,
  ]);
  useEffect(() => {
    onLockChange(screenLocked);
  }, [screenLocked, onLockChange]);
  const pending = useCallback((value: boolean) => setLocked(value), []);
  function reloadAfterToggle() {
    if (screenLocked) return;
    toggle.dismiss();
    void refresh().catch(accessLost);
  }
  const { resetPages } = directory;
  const onDeleted = useCallback(() => {
    setSelection(undefined);
    setNotice(t(($) => $.automation.deleteDialog.done));
    resetPages();
  }, [resetPages, t]);
  function resetCursors() {
    resetPages();
    setSegmentCursors([undefined]);
    setSegmentIndex(0);
    setHistoryPages([firstHistoryPage]);
    setDetailCursors([undefined]);
  }
  async function refresh(segmentWritten = false) {
    const assertCurrent = capturePrivateReadback(queries);
    const choicesKey = ["automation-segment-choices", scope.accountId, scope.orgId, scope.centerId];
    // Every cursor family is stale; validate only the visible tab's first page.
    if (tab === "automations") {
      await readbackAutomationDirectory(queries, scope);
      if (segmentWritten) queries.removeQueries({ queryKey: choicesKey });
    } else {
      await invalidateCachedFamilies(queries, [prefix, choicesKey, automationDiscoveryKey(scope)]);
      if (segmentWritten) queries.removeQueries({ queryKey: choicesKey });
      assertCurrent();
      if (tab === "segments")
        await queries.fetchQuery({
          queryKey: [...prefix, "segments", undefined],
          queryFn: () => readSegments(scope, undefined, undefined),
          staleTime: 0,
          retry: false,
        });
      else
        await Promise.all([
          queries.fetchQuery({ ...automationLegacyJobsQuery(scope), staleTime: 0 }),
          queries.fetchQuery({ ...runsQuery(), staleTime: 0 }),
          detailRun && queries.fetchQuery({ ...detailQuery(detailRun), staleTime: 0 }),
        ]);
    }
    assertCurrent();
    resetCursors();
  }
  const format = center
    ? new Intl.DateTimeFormat("tr-TR", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: center.timezone,
      })
    : undefined;
  /** Target cText: one readable badge per native condition; unknown shapes stay generic. */
  const conditionText = (
    condition: NonNullable<SegmentRecord["definition"]["all"]>[number],
  ): string => {
    const { field, operator, value } = condition;
    if (field === "remaining_credits" && operator === "lte" && typeof value === "number")
      return t(($) => $.automation.conditionValue, {
        name: t(($) => $.automation.conditions.remaining),
        value,
        unit: t(($) => $.automation.creditsOrLess),
      });
    if (field === "entitlement_days_left" && operator === "lte" && typeof value === "number")
      return t(($) => $.automation.conditionValue, {
        name: t(($) => $.automation.conditions.ending),
        value,
        unit: t(($) => $.automation.daysOrLess),
      });
    if (field === "has_open_debt" && operator === "eq" && value === true)
      return t(($) => $.automation.conditions.debt);
    if (field === "has_upcoming_reservation" && operator === "eq" && value === false)
      return t(($) => $.automation.conditions.noNext);
    if (
      field === "entitlement_kind" &&
      operator === "eq" &&
      (value === "credits" || value === "timed")
    )
      return t(($) => $.automation.conditionOption, {
        name: t(($) => $.automation.conditions.kind),
        value: value === "credits" ? t(($) => $.automation.credits) : t(($) => $.automation.timed),
      });
    if (field === "active_student" && operator === "eq" && value === true)
      return t(($) => $.automation.activeMembers);
    return t(($) => $.automation.existingCondition);
  };
  const runRows =
    format && history.run !== null && !runsSource.isError
      ? runsSource.data?.items.map((row): AutomationHistoryRow => {
          const configuration = directory.records?.find(
            (value) => value.id === row.automation_id && value.version === row.automation_version,
          );
          // A changed or deleted definition cannot classify a historical run with no accepted mail.
          const email =
            row.email_accepted_count > 0 || configuration?.definition.action.channel === "email";
          return {
            kind: "run",
            id: row.run_id,
            automationId: row.automation_id,
            automationVersion: row.automation_version,
            createdAt: row.created_at,
            automation: row.automation_name,
            when: format.format(new Date(row.created_at)),
            initiator:
              row.initiator_kind === "automation"
                ? t(($) => $.automation.initiatorAutomation)
                : row.initiator_display_name
                  ? t(($) => $.automation.namedManualInitiator, {
                      name: row.initiator_display_name,
                    })
                  : t(($) => $.automation.initiatorManual),
            state: t(($) => $.automation.runStates[row.state]),
            tone: automationRunTone[row.state],
            retryable: row.retry_available_count > 0,
            targets: row.target_count,
            emailAccepted: email
              ? t(($) => $.automation.runRatio, {
                  value: row.email_accepted_count,
                  of: row.job_count,
                })
              : "–",
            delivery: email
              ? {
                  value: t(($) => $.automation.runRatio, {
                    value: row.email_delivered_count,
                    of: row.email_accepted_count,
                  }),
                  waiting: row.email_delivered_count < row.email_accepted_count,
                }
              : { value: "–", waiting: false },
          };
        })
      : undefined;
  const legacyRows =
    format && history.job !== null && !legacySource.isError
      ? legacySource.data?.items.map((row): AutomationHistoryRow => ({
          kind: "legacy",
          id: row.id,
          createdAt: row.created_at,
          automation: row.automation_name,
          when: format.format(new Date(row.created_at)),
          initiator: t(($) => $.automation.initiatorAutomation),
          state: t(($) => $.automation.jobStates[row.state]),
          tone: automationJobTone[row.state],
          retryable: row.retry_available && row.state === "failed",
          targets: 1,
          emailAccepted: row.email_job
            ? t(($) => $.automation.runRatio, {
                value: Number(row.email_job.state === "succeeded"),
                of: 1,
              })
            : "–",
          delivery: row.email_job
            ? {
                value: t(($) => $.automation.runRatio, {
                  value: Number(row.email_job.email_delivery?.state === "delivered"),
                  of: Number(row.email_job.state === "succeeded"),
                }),
                waiting: row.email_job.state === "succeeded" && !row.email_job.email_delivery,
              }
            : { value: "–", waiting: false },
        }))
      : [];
  const hasRunRows = !!runRows?.length;
  const legacyFailed = history.job !== null && legacySource.isError;
  const legacyUnavailable =
    legacyFailed &&
    legacySource.error instanceof BackendError &&
    ["SERVICE_UNAVAILABLE", "TEMPORARY_FAILURE", "TRANSPORT_ERROR"].includes(
      legacySource.error.code,
    );
  const historyError =
    (history.run !== null && runsSource.isError) ||
    (legacyFailed && (!hasRunRows || !legacyUnavailable));
  const historyLoading =
    (history.run !== null && runsSource.isPending) ||
    (history.job !== null && legacySource.isPending && !hasRunRows);
  const historyRows =
    historyError || historyLoading
      ? null
      : [
          ...(runRows ?? []).slice(history.runOffset),
          ...(legacyRows ?? []).slice(history.jobOffset),
        ]
          .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
          .slice(0, automationPageSize);
  const shownRuns = historyRows?.filter((row) => row.kind === "run").length ?? 0;
  const runOffset = history.runOffset + shownRuns;
  const jobOffset = history.jobOffset + (historyRows?.length ?? 0) - shownRuns;
  // Native runs and older standalone jobs have separate cursors. Carry eligible rows
  // forward on the same cursor until displayed, then advance that source independently.
  const moreRunsInPage = runOffset < (runRows?.length ?? 0);
  const moreJobsInPage = jobOffset < (legacyRows?.length ?? 0);
  const nextHistory: HistoryPage = {
    run: moreRunsInPage
      ? history.run
      : history.run !== null
        ? (runsSource.data?.nextCursor ?? null)
        : null,
    job: moreJobsInPage
      ? history.job
      : history.job !== null
        ? (legacySource.data?.nextCursor ?? null)
        : null,
    runOffset: moreRunsInPage ? runOffset : 0,
    jobOffset: moreJobsInPage ? jobOffset : 0,
  };
  const historyPagination = (
    <AutomationPagination
      label={t(($) => $.automation.tabs.jobs)}
      hasPrevious={historyPages.length > 1}
      hasNext={
        !legacyFailed &&
        historyRows !== null &&
        (nextHistory.run !== null || nextHistory.job !== null)
      }
      disabled={screenLocked || runsSource.isFetching || legacySource.isFetching}
      onPrevious={() => setHistoryPages((pages) => pages.slice(0, -1))}
      onNext={() => setHistoryPages((pages) => [...pages, nextHistory])}
    />
  );
  const detailJobs =
    detail?.kind === "legacy"
      ? legacySource.data?.items.filter((row) => row.id === detail.id)
      : detailSource.data?.items;
  const retrySummary =
    !detailSource.isError && !detailSource.isFetching ? detailSource.data?.summary : undefined;
  const batchRetry =
    detail?.kind === "run" && retrySummary?.retry_fingerprint && retrySummary.retry_available > 0
      ? {
          id: detail.id,
          fingerprint: retrySummary.retry_fingerprint,
          count: retrySummary.retry_available,
        }
      : undefined;
  function prepareRetry(
    automationId: string,
    version: number,
    retry: AutomationJobView | { id: string; fingerprint: string; count: number },
  ) {
    if (screenLocked || preflight.current) return;
    setDetailRetryError(false);
    preflight.current = true;
    pending(true);
    void automationAt(scope, automationId)
      .then((before) => {
        if (before.version !== version) throw new Error("AUTOMATION_SOURCE_UNAVAILABLE");
        if (active.current) setAction({ before, retry: structuredClone(retry) });
      })
      .catch((cause) => {
        if (active.current && !accessLost(cause)) setDetailRetryError(true);
      })
      .finally(() => {
        preflight.current = false;
        if (active.current) pending(false);
      });
  }
  const segmentPagination = (
    <AutomationPagination
      label={t(($) => $.automation.tabs.segments)}
      hasPrevious={segmentIndex > 0}
      hasNext={!!nextSegmentCursor}
      disabled={screenLocked || segments.isFetching}
      onPrevious={() => setSegmentIndex((value) => value - 1)}
      onNext={() => {
        if (nextSegmentCursor) {
          setSegmentCursors([...segmentCursors.slice(0, segmentIndex + 1), nextSegmentCursor]);
          setSegmentIndex((value) => value + 1);
        }
      }}
    />
  );
  const automationPagination = directory.pagination.visible && (
    <AutomationPagination
      label={t(($) => $.automation.tabs.automations)}
      hasPrevious={directory.pagination.hasPrevious}
      hasNext={directory.pagination.hasNext}
      disabled={screenLocked || directory.isFetching}
      onPrevious={() => directory.onPageChange("previous")}
      onNext={() => directory.onPageChange("next")}
    />
  );
  return (
    <>
      <AutomationView
        tab={tab}
        onTab={(value) => {
          if (!screenLocked) {
            setTab(value);
            setNotice(undefined);
          }
        }}
        automations={{
          state: directory.state,
          rows: directory.rows,
          displayEnabled: toggle.displayEnabled,
          footer: directory.footer,
          pagination: automationPagination || undefined,
          onRetryRead: directory.onRetry,
        }}
        counts={directory.tabCounts}
        retryableJobs={directory.banner?.retryableJobs ?? null}
        initialLoading={tab === "automations" && directory.initialLoading}
        addHidden={tab === "automations" && directory.state === "forbidden"}
        segments={
          !segments.isError
            ? (segments.data?.items.map((row) => ({
                id: row.id,
                name: row.name,
                conditions: row.definition.all?.length
                  ? row.definition.all.map(conditionText)
                  : [t(($) => $.automation.existingCondition)],
                ...(row.summary
                  ? {
                      summary: {
                        members: row.summary.matchedCount,
                        usedBy: {
                          names: row.summary.automations.map((value) => value.name),
                          total: row.summary.usingAutomations,
                        },
                      },
                    }
                  : {}),
              })) ?? null)
            : null
        }
        jobs={historyRows}
        jobsPagination={historyPagination}
        jobsPartialError={hasRunRows && legacyUnavailable}
        jobsError={historyError}
        onRetryJobs={() => void refresh().catch(accessLost)}
        onJobDetail={(row) => {
          setDetail(row);
          setDetailRetryError(false);
          setDetailCursors([undefined]);
        }}
        onDiscover={(id, mode) => {
          if (!screenLocked) {
            const segment = segments.data?.items.find((row) => row.id === id);
            if (segment) setDiscovery({ id, name: segment.name, mode });
          }
        }}
        locked={screenLocked}
        segmentPagination={segmentPagination}
        onAdd={
          creationPlanBlocked
            ? undefined
            : () => {
                if (!screenLocked)
                  setSelection({ kind: tab === "segments" ? "segment" : "automation" });
              }
        }
        onEdit={(id) => {
          if (!screenLocked) {
            const row = directory.find(id);
            if (row) setSelection({ kind: "automation", before: structuredClone(row) });
          }
        }}
        onSegment={(id) => {
          if (screenLocked) return;
          const row = segments.data?.items.find((value) => value.id === id);
          if (!row) return;
          if (!segmentDraft(row)) {
            setNotice(t(($) => $.automation.conditionUnsupported));
            return;
          }
          setSelection({ kind: "segment", before: structuredClone(row) });
        }}
        onToggle={(id, enabled) => {
          if (screenLocked) return;
          const row = directory.find(id);
          if (row) toggle.toggle(row, enabled);
        }}
        onRunNow={(id) => {
          if (screenLocked) return;
          const row = directory.find(id);
          if (row) {
            setNotice(undefined);
            run.open(row);
          }
        }}
        notice={
          <>
            {tab === "automations" && toggle.error && (
              <Alert variant="destructive">
                <AlertDescription>
                  <p role="alert">
                    <PlanLimitMessage
                      limit={toggle.error.kind === "plan" ? toggle.command.planLimit : undefined}
                      fallback={automationToggleMessage(toggle.error, t)}
                    />
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    isDisabled={screenLocked}
                    onPress={reloadAfterToggle}
                  >
                    {t(($) => $.profile.loadCurrent)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {tab === "automations" &&
              // OT-AP03: "saved-unread" while busy is the normal readback, not a failure.
              (["unknown", "pending"].includes(toggle.command.state) ||
                (toggle.command.state === "saved-unread" && !toggle.command.busy)) && (
                <EventCommandNotice command={toggle.command} onReload={reloadAfterToggle} />
              )}
            {/* OT-AP04: persistent polite live region exists before the result node is inserted;
                it has no role so the status queries still see only the result alerts. Empty, it takes no space. */}
            <div aria-live="polite" className="grid gap-4 empty:sr-only">
              {tab === "automations" && toastText && (
                <Alert role="status">
                  <AlertDescription>{toastText}</AlertDescription>
                </Alert>
              )}
              {notice && (
                <Alert>
                  <AlertDescription>{notice}</AlertDescription>
                </Alert>
              )}
              {tab === "automations" && runDone && (
                <Alert role="status">
                  <AlertDescription>{runDone}</AlertDescription>
                </Alert>
              )}
            </div>
            {tab === "segments" && (!!directory.error || segments.isError) && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(($) => $.automation.readError)}
                  <Button
                    variant="outline"
                    isDisabled={screenLocked}
                    onPress={() => {
                      void refresh();
                    }}
                  >
                    {t(($) => $.auth.retry)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </>
        }
      />
      <AutomationRunDialog
        run={run}
        segment={directory.rows?.find((row) => row.id === run.target?.id)?.segment}
        onReload={() => {
          run.close();
          void refresh().catch(accessLost);
        }}
      />
      {discovery && (
        <SegmentDiscovery
          key={`${discovery.id}:${discovery.mode}`}
          scope={scope}
          target={discovery}
          onClose={() => setDiscovery(undefined)}
          onAccessLost={accessLost}
        />
      )}
      {selection && center && (
        <AutomationEditor
          key={`${selection.kind}:${selection.before?.id ?? "new"}`}
          scope={scope}
          selection={selection}
          ownPersonId={workspace.data?.selected?.self_context?.person_id}
          onSaved={() => refresh(selection.kind === "segment")}
          onStandardSaved={() => {
            setSelection(undefined);
            setNotice(t(($) => $.events.commandStates.saved));
          }}
          onDeleted={onDeleted}
          onClose={() => {
            if (!screenLocked) setSelection(undefined);
          }}
          onReload={() => {
            if (screenLocked) return;
            setSelection(undefined);
            void refresh().catch(accessLost);
          }}
          onLockChange={pending}
          onAccessLost={accessLost}
        />
      )}
      {detail && (
        <AutomationJobDetails
          scope={scope}
          detail={detail}
          jobs={detailJobs}
          error={detail.kind === "legacy" ? legacySource.isError : detailSource.isError}
          retryError={detailRetryError}
          batchRetry={
            batchRetry && detail.kind === "run"
              ? {
                  onPress: () =>
                    prepareRetry(detail.automationId, detail.automationVersion, batchRetry),
                }
              : undefined
          }
          locked={screenLocked}
          onClose={() => setDetail(undefined)}
          onReload={() => {
            if (detail.kind === "legacy") void legacySource.refetch();
            else void detailSource.refetch();
          }}
          pagination={
            detailRun && (
              <AutomationPagination
                label={t(($) => $.automation.jobDetailTitle)}
                hasPrevious={detailCursors.length > 1}
                hasNext={!detailSource.isError && !!detailSource.data?.nextCursor}
                disabled={screenLocked || detailSource.isFetching}
                onPrevious={() => setDetailCursors((cursors) => cursors.slice(0, -1))}
                onNext={() => {
                  const next = detailSource.data?.nextCursor;
                  if (next) setDetailCursors((cursors) => [...cursors, next]);
                }}
              />
            )
          }
          onRetry={(id) => {
            const job = detailJobs?.find((row) => row.id === id);
            if (job?.state === "failed" && job.retry_available)
              prepareRetry(job.automation_id, job.automation_version, job);
          }}
        />
      )}
      {action && (
        <AutomationAction
          key={`${action.before.id}:${action.retry.id}`}
          scope={scope}
          before={action.before}
          retryJob={action.retry}
          onSaved={refresh}
          onClose={() => {
            if (!screenLocked) setAction(undefined);
          }}
          onReload={() => {
            if (screenLocked) return;
            setAction(undefined);
            void refresh().catch(accessLost);
          }}
          onLockChange={pending}
          onAccessLost={accessLost}
        />
      )}
    </>
  );
}
function AutomationAction({
  scope,
  before,
  retryJob,
  onSaved,
  onClose,
  onReload,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  before: AutomationRecord;
  retryJob: AutomationJobView | { id: string; fingerprint: string; count: number };
  onSaved: () => Promise<void>;
  onClose: () => void;
  onReload: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
}) {
  const { t } = useTranslation(),
    [reviewed, setReviewed] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    running = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useMemberCommand({
    write: writeAutomation,
    readReceipt: readAutomationReceipt,
    readResult: readAutomationResult,
    onRefresh: async () => {
      await onSaved();
    },
    onAccessLost,
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function confirm() {
    if (running.current || locked || !reviewed || command.state !== "ready") return;
    running.current = true;
    setPreparing(true);
    setError(undefined);
    try {
      const intent =
        "fingerprint" in retryJob
          ? await automationRetryRunIntent(scope, before, retryJob)
          : await automationIntent(
              scope,
              structuredClone(before.definition),
              true,
              before,
              retryJob,
            );
      if (mounted.current) await command.start(intent);
    } catch (cause) {
      if (mounted.current && !onAccessLost(cause))
        setError(
          cause instanceof BackendError
            ? scheduleBackendError(cause.code, t)
            : t(($) => $.automation.invalid),
        );
    } finally {
      running.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const title =
    "fingerprint" in retryJob
      ? t(($) => $.automation.retryFailedRun)
      : t(($) => $.automation.retry);
  return (
    <EventActionDialog
      title={title}
      description={
        <>
          {before.definition.name}
          <span className="mt-2 block">
            {"fingerprint" in retryJob
              ? t(($) => $.automation.retryFailedRunBody, { count: retryJob.count })
              : t(($) => $.automation.retryHint)}
          </span>
        </>
      }
      confirmLabel={title}
      reason=""
      onReason={() => {}}
      reviewed={reviewed}
      onReviewed={setReviewed}
      onConfirm={() => {
        void confirm();
      }}
      onClose={onClose}
      locked={locked}
      disabled={command.state !== "ready"}
      error={error}
      notice={<EventCommandNotice command={command} onReload={onReload} />}
    />
  );
}
