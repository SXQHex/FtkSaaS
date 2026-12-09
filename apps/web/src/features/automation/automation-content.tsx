import { useWorkspaceQuery } from "../workspace/workspace-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { AutomationJobView, JobState } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { capturePrivateReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";

import { useMemberCommand } from "../member-profile/use-member-command";
import { EventActionDialog } from "../events/event-action-dialog";
import { EventCommandNotice } from "../events/event-command-notice";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import { AutomationView, type AutomationTab } from "./automation-view";
import {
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
  segmentPageQuery,
  automationIntent,
  writeAutomation,
  readAutomationReceipt,
  readAutomationResult,
  type AutomationRecord,
} from "./automation";
import { automationDiscoveryKey, readAutomationQueue } from "./automation-discovery";
import { SegmentDiscovery } from "./segment-discovery";
import { automationJobTone } from "./automation-presentation";
import { segmentDraft } from "./automation-form";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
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
    [jobsFor, setJobsFor] = useState(""),
    [jobState, setJobState] = useState<JobState | "all">("all"),
    [jobCursors, setJobCursors] = useState<(string | undefined)[]>([undefined]),
    [jobIndex, setJobIndex] = useState(0),
    [discovery, setDiscovery] = useState<{
      id: string;
      name: string;
      mode: "matches" | "automations";
    }>(),
    [selection, setSelection] = useState<AutomationEditorProps["selection"]>(),
    [action, setAction] = useState<{
      before: AutomationRecord;
      retry: AutomationJobView;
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
  const segmentLoop =
    !!segmentSource.data?.next_cursor && segmentCursors.includes(segmentSource.data.next_cursor);
  const segments = {
    error: segmentSource.error,
    isFetching: segmentSource.isFetching,
    data: segmentLoop ? undefined : segmentSource.data,
    isError: segmentLoop || segmentSource.isError,
  };
  const jobsSource = useQuery({
    queryKey: [...prefix, "jobs", jobsFor, jobState, jobCursors[jobIndex]],
    queryFn: async (context) => {
      const page = await readAutomationQueue(
        scope,
        { automationId: jobsFor || undefined, state: jobState },
        jobCursors[jobIndex],
        context,
      );
      if (page.nextCursor && jobCursors.includes(page.nextCursor))
        throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
      return page;
    },
    enabled: !!center && tab === "jobs",
    retry: false,
    refetchOnWindowFocus: false,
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
    for (const cause of [workspace.error, directory.error, segments.error, jobsSource.error])
      if (cause) accessLost(cause);
  }, [workspace.error, directory.error, segments.error, jobsSource.error, accessLost]);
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
    setJobCursors([undefined]);
    setJobIndex(0);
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
        await queries.fetchQuery({
          queryKey: [...prefix, "jobs", jobsFor, jobState, undefined],
          queryFn: () =>
            readAutomationQueue(scope, { automationId: jobsFor || undefined, state: jobState }),
          staleTime: 0,
          retry: false,
        });
    }
    assertCurrent();
    resetCursors();
  }
  const format = center
    ? new Intl.DateTimeFormat("tr-TR", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: center.timezone,
      })
    : undefined;
  const jobRows = !jobsSource.isError
    ? jobsSource.data?.items.map((row) => {
        const result = row.result_reference;
        return {
          id: row.id,
          automationId: row.automation_id,
          automation: row.automation_name,
          when: format!.format(new Date(row.created_at)),
          initiator:
            row.initiator_kind === "manual"
              ? t(($) => $.automation.initiatorManual)
              : t(($) => $.automation.initiatorAutomation),
          state: t(($) => $.automation.jobStates[row.state]),
          tone: automationJobTone[row.state],
          result: result
            ? { label: t(($) => $.automation.jobResults[result.type]), id: result.id }
            : undefined,
          targets: "1",
          // Email actions only: provider acceptance and delivery evidence are read apart (P14).
          emailAccepted: !row.email_job
            ? t(($) => $.automation.notApplicable)
            : row.email_job.state === "succeeded"
              ? t(($) => $.automation.email.accepted)
              : ["failed", "cancelled"].includes(row.email_job.state)
                ? t(($) => $.automation.email.notAccepted)
                : t(($) => $.automation.email.waiting),
          delivery: !row.email_job
            ? t(($) => $.automation.notApplicable)
            : row.email_job.email_delivery?.state === "delivered"
              ? t(($) => $.automation.email.delivered)
              : ["bounced", "complained", "failed"].includes(
                    row.email_job.email_delivery?.state ?? "",
                  )
                ? t(($) => $.automation.email.undelivered)
                : row.email_job.state === "succeeded"
                  ? t(($) => $.automation.email.deliveryWaiting)
                  : "–",
          canRetry: row.retry_available && row.state === "failed",
        };
      })
    : undefined;
  const pagination =
    tab === "jobs" ? (
      <div className="flex w-full flex-wrap items-end gap-3">
        <Button
          variant="outline"
          isDisabled={screenLocked || jobsSource.isFetching || !center}
          onPress={() => void jobsSource.refetch()}
        >
          {t(($) => $.automation.reloadJobs)}
        </Button>
        <Field className="w-full max-w-sm">
          <FieldLabel htmlFor="automation-job-target">{t(($) => $.automation.jobsFor)}</FieldLabel>
          <NativeSelect
            id="automation-job-target"
            value={jobsFor}
            disabled={screenLocked || directory.isFetching || !directory.records}
            onChange={(event) => {
              setJobsFor(event.target.value);
              setJobCursors([undefined]);
              setJobIndex(0);
            }}
          >
            <NativeSelectOption value="">
              {t(($) => $.automation.allAutomations)}
            </NativeSelectOption>
            {directory.records?.map((row) => (
              <NativeSelectOption key={row.id} value={row.id}>
                {row.definition.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field className="w-full max-w-xs">
          <FieldLabel htmlFor="automation-job-state">{t(($) => $.automation.jobFilter)}</FieldLabel>
          <NativeSelect
            id="automation-job-state"
            value={jobState}
            disabled={screenLocked}
            onChange={(event) => {
              setJobState(event.target.value as JobState | "all");
              setJobCursors([undefined]);
              setJobIndex(0);
            }}
          >
            <NativeSelectOption value="all">
              {t(($) => $.automation.allJobStates)}
            </NativeSelectOption>
            {(
              ["pending", "running", "retry_wait", "succeeded", "failed", "cancelled"] as const
            ).map((state) => (
              <NativeSelectOption key={state} value={state}>
                {t(($) => $.automation.jobStates[state])}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button
          variant="outline"
          isDisabled={screenLocked || jobsSource.isFetching || jobIndex === 0}
          onPress={() => setJobIndex((value) => value - 1)}
        >
          {t(($) => $.people.previous)}
        </Button>
        <Button
          variant="outline"
          isDisabled={
            screenLocked ||
            jobsSource.isFetching ||
            jobsSource.isError ||
            !jobsSource.data?.nextCursor
          }
          onPress={() => {
            const next = jobsSource.data?.nextCursor;
            if (next && !jobCursors.includes(next)) {
              setJobCursors([...jobCursors.slice(0, jobIndex + 1), next]);
              setJobIndex((value) => value + 1);
            }
          }}
        >
          {t(($) => $.people.next)}
        </Button>
      </div>
    ) : (
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          isDisabled={screenLocked || segments.isFetching || segmentIndex === 0}
          onPress={() => setSegmentIndex((value) => value - 1)}
        >
          {t(($) => $.people.previous)}
        </Button>
        <Button
          variant="outline"
          size="sm"
          isDisabled={
            screenLocked || segments.isFetching || segments.isError || !segments.data?.next_cursor
          }
          onPress={() => {
            const next = segments.data?.next_cursor;
            if (next && !segmentCursors.includes(next)) {
              setSegmentCursors([...segmentCursors.slice(0, segmentIndex + 1), next]);
              setSegmentIndex((value) => value + 1);
            }
          }}
        >
          {t(($) => $.people.next)}
        </Button>
      </div>
    );
  const automationPagination = directory.pagination.visible && (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        isDisabled={screenLocked || directory.isFetching || !directory.pagination.hasPrevious}
        onPress={() => directory.onPageChange("previous")}
      >
        {t(($) => $.people.previous)}
      </Button>
      <Button
        variant="outline"
        size="sm"
        isDisabled={screenLocked || directory.isFetching || !directory.pagination.hasNext}
        onPress={() => directory.onPageChange("next")}
      >
        {t(($) => $.people.next)}
      </Button>
    </div>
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
                  ? row.definition.all.map((condition) =>
                      condition.field === "remaining_credits" &&
                      condition.operator === "lte" &&
                      typeof condition.value === "number"
                        ? t(($) => $.automation.conditionValue, {
                            name: t(($) => $.automation.conditions.remaining),
                            value: condition.value,
                            unit: t(($) => $.automation.creditsOrLess),
                          })
                        : condition.field === "active_student" && condition.value === true
                          ? t(($) => $.automation.activeMembers)
                          : t(($) => $.automation.existingCondition),
                    )
                  : [t(($) => $.automation.existingCondition)],
              })) ?? null)
            : null
        }
        jobs={jobRows ?? null}
        reportsLink={
          center &&
          !screenLocked &&
          !jobsSource.isError &&
          jobsSource.data && (
            <Link
              to="/o/$orgId/c/$centerId/reports"
              params={{ orgId: scope.orgId, centerId: scope.centerId }}
              className="text-sm font-medium underline underline-offset-4"
            >
              {t(($) => $.automation.centerReports)}
            </Link>
          )
        }
        jobsPlaceholder={
          <p>
            {jobsSource.isError ? t(($) => $.automation.readError) : t(($) => $.automation.loading)}
          </p>
        }
        jobSummary={
          !jobsSource.isError &&
          jobsSource.data && (
            <dl
              aria-label={t(($) => $.automation.queueTitle)}
              className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-sm"
            >
              {(["total", "notifications_created", "followups_created"] as const).map((key) => (
                <div key={key} className="flex gap-2">
                  <dt>{t(($) => $.automation.queueCounts[key])}</dt>
                  <dd className="font-medium tabular-nums">
                    {new Intl.NumberFormat("tr-TR").format(jobsSource.data!.summary[key])}
                  </dd>
                </div>
              ))}
              {(
                ["pending", "running", "retry_wait", "succeeded", "failed", "cancelled"] as const
              ).map((state) => (
                <div key={state} className="flex gap-2">
                  <dt>{t(($) => $.automation.jobStates[state])}</dt>
                  <dd className="tabular-nums">
                    {new Intl.NumberFormat("tr-TR").format(jobsSource.data!.summary[state])}
                  </dd>
                </div>
              ))}
            </dl>
          )
        }
        onDiscover={(id, mode) => {
          if (!screenLocked) {
            const segment = segments.data?.items.find((row) => row.id === id);
            if (segment) setDiscovery({ id, name: segment.name, mode });
          }
        }}
        locked={screenLocked}
        pagination={pagination}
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
        onRetry={(automationId, id) => {
          if (screenLocked || preflight.current) return;
          const job =
            !jobsSource.isError &&
            jobsSource.data?.items.find(
              (row) => row.id === id && row.automation_id === automationId,
            );
          if (!job || !job.retry_available) return;
          preflight.current = true;
          pending(true);
          void automationAt(scope, automationId)
            .then((before) => {
              if (before.version !== job.automation_version)
                throw new Error("AUTOMATION_SOURCE_UNAVAILABLE");
              if (active.current) setAction({ before, retry: structuredClone(job) });
            })
            .catch((cause) => {
              if (active.current && !accessLost(cause)) setNotice(t(($) => $.automation.readError));
            })
            .finally(() => {
              preflight.current = false;
              if (active.current) pending(false);
            });
        }}
        notice={
          <>
            {tab !== "automations" && (
              <Alert>
                <AlertDescription>
                  {t(($) => $.automation.nativeLimit)} {t(($) => $.automation.jobsLimit)}
                </AlertDescription>
              </Alert>
            )}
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
            {tab !== "automations" &&
              (!!directory.error || segments.isError || jobsSource.isError) && (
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
          centerName={center.name}
          onSaved={() => refresh(selection.kind === "segment")}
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
  retryJob: AutomationJobView;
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
      const intent = await automationIntent(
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
  const title = t(($) => $.automation.retry);
  return (
    <EventActionDialog
      title={title}
      description={
        <>
          {before.definition.name}
          <span className="mt-2 block">{t(($) => $.automation.retryHint)}</span>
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
