import { useWorkspaceQuery } from "../workspace/workspace-query";
import { saveDownload } from "../../lib/save-download";
import { BackendError } from "../../lib/backend";
import type { PlanLimitRejection } from "@ftksaas/api-contracts";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { UploadIcon } from "lucide-react";
import type { ClientScope } from "../../lib/scoped-backend";

import { AuditView, type AuditFilter } from "./audit-view";
import { AuditDetailSheet } from "./audit-detail-sheet";
import {
  auditRunsKey,
  trackingKey,
  useAuditOperations,
  useAuditRecords,
  useRunFacts,
  type AuditOperation,
} from "./audit-directory";
import { auditLabels } from "./audit-labels";
import { auditOperationRows, operationRowId, type PreviewItem } from "./audit-operation-rows";
import { auditModules, readAuditCsv, readTracking } from "./audit-read";
import { namedSubjects, useAuditSubjects, useSessionChanges } from "./audit-subject";
import { auditText, shortCode } from "./audit-text";
import { AuditPreviewSheet } from "./audit-preview-sheet";
import { automationAt, type AutomationRecord } from "../automation/automation";
import { AutomationAction } from "../automation/automation-action";
import { readAutomationQueue, type AutomationRunRow } from "../automation/automation-discovery";
import { ReportExportEditor } from "../reports/report-export-editor";
import { retainFirstInfinitePage } from "../../lib/cache-invalidation";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
const accessCodes = ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN", "NOT_FOUND"];
function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [value]);
  return settled;
}

const rowKey = (item: AuditOperation) =>
  operationRowId({
    source: item.source,
    id: item.source === "run" ? item.row.run_id : item.row.id,
  });

export function AuditContent({
  scope,
  onLockChange,
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"records" | "operations">("records");
  const [filter, setFilter] = useState<AuditFilter>({
    query: "",
    module: "",
    result: "",
    period: "30",
  });
  const query = useSettled(filter.query);
  const [anchor, setAnchor] = useState(() => new Date().toISOString());
  const [detailId, setDetail] = useState<string>();
  const [focusItem, setFocusItem] = useState<AuditOperation>();
  const [previewItem, setPreviewItem] = useState<PreviewItem>();
  const [retryItem, setRetryItem] = useState<{ id: string; date: string }>();
  const [runRetry, setRunRetry] = useState<{
    before: AutomationRecord;
    job: { id: string; fingerprint: string; count: number };
  }>();
  const [runRetryFailed, setRunRetryFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  const queries = useQueryClient();
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState<true | PlanLimitRejection>();
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    !workspace.isError && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const timezone = center?.timezone;
  const reset = () => {
    setDetail(undefined);
    setExportFailed(undefined);
    setRunRetryFailed(false);
  };
  const input = {
    query,
    module: filter.module,
    result: filter.result,
    period: filter.period,
    anchor,
    timezone: timezone ?? "UTC",
  };
  const records = useAuditRecords(scope, input, !!timezone && tab === "records");
  // The attention count is shown on the tab before it is opened.
  const operations = useAuditOperations(scope, !!timezone, tab === "operations");
  const refreshOperations = () => {
    retainFirstInfinitePage(queries, [...trackingKey(scope), "list"]);
    retainFirstInfinitePage(queries, [...auditRunsKey(scope), "list"]);
    void queries.invalidateQueries({ queryKey: trackingKey(scope) });
    void queries.invalidateQueries({ queryKey: auditRunsKey(scope) });
    void queries.invalidateQueries({ queryKey: ["audit-subject", scope] });
  };
  const failed = tab === "records" ? records.source.isError : operations.tracking.isError;
  const fetching =
    tab === "records"
      ? records.source.isFetching
      : operations.tracking.isFetching || operations.runs.isFetching;
  const loading =
    workspace.isPending ||
    (!!timezone && (tab === "records" ? records.source.isPending : operations.isPending));
  const rows = timezone ? records.visible : undefined;
  const listed = timezone ? operations.items : undefined;
  // A record's operation can be older than the loaded pages.
  const shown =
    listed && focusItem && !listed.some((item) => rowKey(item) === rowKey(focusItem))
      ? [focusItem, ...listed]
      : listed;
  const recordSubjects = useAuditSubjects(
    scope,
    (rows ?? [])
      // The record already carries the title of a named subject.
      .filter((row) => !namedSubjects.includes(row.subject.type))
      .map((row) => ({ ...row.subject, operation: row.action, at: row.created_at })),
  );
  const visible = tab === "operations" ? (shown ?? []) : [];
  const trackingRows = visible.flatMap((item) => (item.source === "tracking" ? [item.row] : []));
  const operationSubjects = useAuditSubjects(
    scope,
    trackingRows.flatMap((row) =>
      row.result_reference && row.kind === "operation"
        ? [{ ...row.result_reference, operation: row.operation, at: row.created_at }]
        : [],
    ),
  );
  const changes = useSessionChanges(
    scope,
    trackingRows.filter(
      (row) => row.operation === "session_change_preview_v1" && row.state === "current",
    ),
  );
  const facts = useRunFacts(
    scope,
    visible.flatMap((item) => (item.source === "run" ? [item.row] : [])),
  );
  const detail = tab === "records" ? rows?.find((row) => row.id === detailId) : undefined;
  const operationId = detail?.operation_id ?? undefined;
  // Only the account's own operations are readable, so the link is offered once the source confirms it.
  const detailOperation = useQuery({
    queryKey: [...trackingKey(scope), "detail", operationId],
    queryFn: (context) =>
      readTracking(scope, { query: operationId, kind: "operation", period: "all" }, context),
    enabled: !!timezone && !!operationId,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const ownOperation = detailOperation.isError
    ? undefined
    : detailOperation.data?.items.find((row) => row.id === operationId);
  const labels = auditLabels(t);
  const text = auditText(t, timezone, anchor);
  const formatCount = (value: number) => value.toLocaleString("tr-TR");
  const modules = auditModules.map((id) => ({ id, label: t(($) => $.audit.modules[id]) }));
  const refresh = () => {
    reset();
    setAnchor(new Date().toISOString());
    if (!timezone) void workspace.refetch();
    if (tab === "operations") refreshOperations();
  };
  const accessLost = (error: unknown) =>
    (error instanceof BackendError && accessCodes.includes(error.code)) ||
    (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message));
  async function exportCsv() {
    if (!timezone || exporting || failed || query !== filter.query.trim()) return;
    setExporting(true);
    setExportFailed(undefined);
    try {
      const data = await readAuditCsv(scope, input);
      saveDownload(new Blob([data.csv], { type: data.mime }), data.filename);
    } catch (error) {
      setExportFailed(error instanceof BackendError ? (error.planLimit ?? true) : true);
    } finally {
      setExporting(false);
    }
  }
  async function prepareRunRetry(run: AutomationRunRow) {
    if (locked) return;
    lock(true);
    setRunRetryFailed(false);
    try {
      const [before, queue] = await Promise.all([
        automationAt(scope, run.automation_id),
        readAutomationQueue(scope, {
          runId: run.run_id,
          state: "all",
          includeRetryFingerprint: true,
        }),
      ]);
      const { retry_fingerprint: fingerprint, retry_available: count } = queue.summary;
      if (before.version !== run.automation_version || !fingerprint || !count)
        throw Error("AUTOMATION_SOURCE_UNAVAILABLE");
      setRunRetry({ before, job: { id: run.run_id, fingerprint, count } });
    } catch {
      setRunRetryFailed(true);
    } finally {
      lock(false);
    }
  }
  const metric = (value?: { count: number; more: boolean }) =>
    value
      ? value.more
        ? t(($) => $.audit.atLeast, { value: formatCount(value.count) })
        : formatCount(value.count)
      : null;
  const recordSubject = (row: NonNullable<typeof rows>[number]) => {
    const subject = recordSubjects.get(`${row.action}:${row.subject.id}`);
    return subject
      ? text.subject(subject, row.action)
      : labels.subject(row.subject.type, row.subject_title);
  };
  const recordDetails = (row: NonNullable<typeof rows>[number]) => {
    const details = text.details(recordSubjects.get(`${row.action}:${row.subject.id}`), row.action);
    return (row.diff?.changes ?? [])
      .flatMap((change) => {
        // The row version is a storage counter, and a first state adds nothing to a known detail.
        if (change.field === "version" || (details.length && change.old_value === null)) return [];
        const show = (value: typeof change.new_value) =>
          change.field === "state" ? labels.recordState(String(value)) : String(value);
        const after =
          change.new_value === null ? t(($) => $.audit.notProvided) : show(change.new_value);
        return [
          `${labels.field(change.field)}: ${
            change.old_value === null ? after : `${show(change.old_value)} → ${after}`
          }`,
        ];
      })
      .concat(details);
  };
  return (
    <>
      <AuditView
        tab={tab}
        headerAction={
          tab === "records" && (
            <Button
              variant="outline-subtle"
              className="rounded-lg has-data-[icon=inline-start]:pl-4"
              aria-busy={exporting}
              isDisabled={!rows || fetching || exporting || query !== filter.query.trim()}
              onPress={() => void exportCsv()}
            >
              <UploadIcon data-icon="inline-start" />
              {t(($) => $.audit.exportCsv)}
            </Button>
          )
        }
        onTab={(value) => {
          setTab(value);
          setFocusItem(undefined);
          setAnchor(new Date().toISOString());
          reset();
          if (value === "operations") refreshOperations();
        }}
        filter={filter}
        onFilter={(value) => {
          setFilter(value);
          if (value.query === filter.query) setAnchor(new Date().toISOString());
          reset();
        }}
        modules={modules}
        results={[{ id: "recorded", label: t(($) => $.audit.recorded) }]}
        filtersAvailable={!!timezone}
        loading={loading}
        rows={
          rows?.map((row) => ({
            id: row.id,
            date: text.date(row.created_at),
            dateTime: row.created_at,
            actor: labels.actor(row.actor_display),
            action: labels.done(row.action),
            subject: recordSubject(row),
            result: t(($) => $.audit.recorded),
          })) ?? null
        }
        operations={
          shown && timezone
            ? auditOperationRows(shown, {
                t,
                text,
                timezone,
                now: anchor,
                locked,
                subjects: operationSubjects,
                changes,
                facts,
                onPreview: setPreviewItem,
                onPreviewEnd: refreshOperations,
                onRetryReport: setRetryItem,
                onRetryRun: (run) => void prepareRunRetry(run),
              })
            : null
        }
        summary={{
          attention: metric(operations.counts.attention),
          running: metric(operations.counts.running),
          retry: metric(operations.counts.retry),
          completed: metric(operations.counts.completed),
        }}
        attentionCount={
          operations.counts.attention?.count
            ? (metric(operations.counts.attention) ?? undefined)
            : undefined
        }
        count={
          rows
            ? records.total === undefined
              ? t(($) => $.audit.shownCount, { count: rows.length })
              : t(($) => $.audit.shownOf, {
                  total: formatCount(records.total),
                  shown: formatCount(rows.length),
                })
            : undefined
        }
        locked={locked}
        onOpen={setDetail}
        refresh={
          (failed || !timezone) && (
            <Button
              variant="outline-subtle"
              size="sm"
              className="rounded-lg"
              isDisabled={fetching || workspace.isFetching}
              onPress={refresh}
            >
              {t(($) => $.audit.refresh)}
            </Button>
          )
        }
        pagination={
          !failed &&
          (tab === "records" ? records.hasMore : operations.hasMore) && (
            <Button
              variant="outline-subtle"
              size="sm"
              className="rounded-lg"
              isDisabled={fetching || locked}
              onPress={tab === "records" ? records.showMore : operations.showMore}
            >
              {t(($) => $.audit.showMore)}
            </Button>
          )
        }
        focusOperation={focusItem && rowKey(focusItem)}
        notice={
          !loading &&
          (failed ||
            !timezone ||
            exportFailed ||
            (tab === "operations" && (operations.runsFailed || runRetryFailed))) && (
            <div className="space-y-3 pb-3">
              {(failed || !timezone) && (
                <Alert variant="destructive">
                  <AlertDescription role="alert">{t(($) => $.audit.unread)}</AlertDescription>
                </Alert>
              )}
              {tab === "operations" && !failed && operations.runsFailed && (
                <Alert variant="destructive">
                  <AlertDescription role="alert">{t(($) => $.audit.runs.unread)}</AlertDescription>
                </Alert>
              )}
              {tab === "operations" && runRetryFailed && (
                <Alert variant="destructive">
                  <AlertDescription role="alert">
                    {t(($) => $.audit.runs.retryUnread)}
                  </AlertDescription>
                </Alert>
              )}
              {tab === "records" && exportFailed && (
                <Alert variant="destructive">
                  <AlertDescription role={exportFailed === true ? undefined : "status"}>
                    <PlanLimitMessage
                      limit={timezone && exportFailed !== true ? exportFailed : undefined}
                      fallback={t(($) => $.audit.exportFailed)}
                    />
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )
        }
      />
      {detail && timezone && (
        <AuditDetailSheet
          detail={{
            id: t(($) => $.audit.recordCode, { code: shortCode(detail.id) }),
            title: labels.done(detail.action),
            subject: recordSubject(detail),
            date: `${text.date(detail.created_at)} (${timezone})`,
            actor: labels.actor(detail.actor_display),
            module:
              modules.find(({ id }) => id === detail.module)?.label ?? detail.module ?? undefined,
            result: t(($) => $.audit.recorded),
            device: detail.actor_display === "System" ? t(($) => $.audit.systemDevice) : undefined,
            reason: detail.reason ?? undefined,
            details: recordDetails(detail),
          }}
          action={
            ownOperation
              ? {
                  label: t(($) => $.audit.openOperation, {
                    code: t(($) => $.audit.operationCode, { code: shortCode(ownOperation.id) }),
                  }),
                  onAction: () => {
                    setFocusItem({
                      source: "tracking",
                      created_at: ownOperation.created_at,
                      row: ownOperation,
                    });
                    setTab("operations");
                    reset();
                  },
                }
              : undefined
          }
          onClose={() => setDetail(undefined)}
        />
      )}
      {previewItem && timezone && (
        <AuditPreviewSheet
          key={previewItem.id}
          scope={scope}
          item={previewItem}
          timezone={timezone}
          onClose={() => setPreviewItem(undefined)}
          onLockChange={lock}
          onAccessLost={accessLost}
          onSaved={refreshOperations}
        />
      )}
      {runRetry && (
        <AutomationAction
          key={runRetry.job.id}
          scope={scope}
          before={runRetry.before}
          retryJob={runRetry.job}
          onSaved={async () => {
            refreshOperations();
            await queries.invalidateQueries({
              queryKey: ["automation", scope.accountId, scope.orgId, scope.centerId],
            });
          }}
          onClose={() => {
            if (!locked) setRunRetry(undefined);
          }}
          onReload={() => {
            refreshOperations();
            setRunRetry(undefined);
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
        />
      )}
      {retryItem && (
        <ReportExportEditor
          key={retryItem.id}
          scope={scope}
          starter={false}
          basicSales={false}
          canReadDebtors={false}
          review={{ retry: retryItem }}
          onClose={() => {
            if (!locked) setRetryItem(undefined);
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
          onSaved={async () => {
            refreshOperations();
            setRetryItem(undefined);
          }}
        />
      )}
    </>
  );
}
