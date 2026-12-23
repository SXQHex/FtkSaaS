import { useWorkspaceQuery } from "../workspace/workspace-query";
import { saveDownload } from "../../lib/save-download";
import { BackendError } from "../../lib/backend";
import type { AuditAction, AutomationRunSummary, PlanLimitRejection } from "@ftksaas/api-contracts";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { UploadIcon } from "lucide-react";
import type { ClientScope } from "../../lib/scoped-backend";

import { AuditView, type AuditFilter } from "./audit-view";
import { AuditDetailSheet } from "./audit-detail-sheet";
import {
  trackingKey,
  tabRereadAfter,
  useAuditOperations,
  useAuditRecords,
  useAuditRuns,
  useOperationRecords,
  runFacts,
  type AuditOperation,
} from "./audit-directory";
import { auditEntryText } from "./audit-entry-text";
import { auditLabels } from "./audit-labels";
import {
  accountEvents,
  auditResults,
  operationIdOf,
  securityModule,
  type AuditEntry,
} from "./audit-log";
import { auditOperationRows, operationRowId, type PreviewItem } from "./audit-operation-rows";
import { auditOperations } from "./audit-operations";
import { auditModules, readAuditCsv, readTracking, type OperationFilter } from "./audit-read";
import {
  detailedSubjects,
  operationReference,
  sourceNames,
  sourceSubject,
  useAuditSubjects,
  useSessionChanges,
} from "./audit-subject";
import { auditText, shortCode } from "./audit-text";
import { AuditPreviewSheet } from "./audit-preview-sheet";
import { automationAt, type AutomationRecord } from "../automation/automation";
import { AutomationAction } from "../automation/automation-action";
import { readAutomationQueue } from "../automation/automation-discovery";
import { ReportExportEditor } from "../reports/report-export-editor";
import { ReportImportEditor, type ImportRerun } from "../reports/report-import-editor";
import { useProgramSchedules } from "./audit-programs";
import { retainFirstInfinitePage } from "../../lib/cache-invalidation";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
/** Dosya, listede seçilen sonucu taşır. */
const csvOutcomes = {
  all: "all",
  recorded: "recorded",
  failed: "failed",
  denied: "rejected",
} as const;
const accessCodes = ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN", "NOT_FOUND"];
function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [value]);
  return settled;
}

const isOrganizationRecord = (entry: AuditEntry) =>
  entry.source === "record" && !!entry.row.scope && entry.row.scope !== "center";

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
  const [operationFilter, setOperationFilter] = useState<OperationFilter>();
  const [operationText, setOperationText] = useState("");
  const operationQuery = useSettled(operationText);
  const [focusItem, setFocusItem] = useState<AuditOperation>();
  const [previewItem, setPreviewItem] = useState<PreviewItem>();
  const [retryItem, setRetryItem] = useState<{ id: string; date: string }>();
  const [runRetry, setRunRetry] = useState<{
    before: AutomationRecord;
    job: { id: string; fingerprint: string; count: number };
  }>();
  const [importRerun, setImportRerun] = useState<ImportRerun>();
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
  const labels = auditLabels(t);
  const search = query.toLocaleLowerCase("tr");
  // The source knows only operation codes; the searched text is matched to their visible names here.
  const actionsNamed = <Action extends AuditAction>(
    actions: readonly Action[],
    value: string,
    names: (name: Action) => string[],
  ) => {
    const wanted = value.toLocaleLowerCase("tr");
    return actions.filter((name) =>
      names(name).some((label) => label.toLocaleLowerCase("tr").includes(wanted)),
    );
  };
  const input = {
    query,
    actions: search
      ? actionsNamed<AuditAction>([...accountEvents, ...auditOperations], query, (name) => [
          labels.done(name),
          t(($) => $.audit.attempted, { name: labels.operation(name) }),
          ...(name.startsWith("session_change_") ? [t(($) => $.audit.sessionMoved)] : []),
        ])
      : undefined,
    module: filter.module,
    period: filter.period,
    anchor,
    timezone: timezone ?? "UTC",
  };
  // The attention count is shown on the tab before it is opened, but it waits for the open list.
  const [recordsSettled, setRecordsSettled] = useState(false);
  const operations = useAuditOperations(
    scope,
    !!timezone && (tab === "operations" || recordsSettled),
    tab === "operations",
    operationFilter,
    operationQuery
      ? {
          query: operationQuery,
          actions: actionsNamed(auditOperations, operationQuery, (name) => [
            labels.operation(name),
          ]),
        }
      : undefined,
  );
  const text = auditText(t, timezone, anchor);
  const modules = auditModules
    .map((id) => ({ id, label: t(($) => $.audit.modules[id]) }))
    .sort((left, right) => left.label.localeCompare(right.label, "tr"));
  const moduleLabel = (id?: string) => modules.find((row) => row.id === id)?.label ?? id;
  // Runs appear in both tabs and are searchable by their visible action, so their facts are read first.
  const runs = useAuditRuns(scope, input, !!timezone && tab === "records");
  const facts = runFacts([
    ...new Map([...runs.rows, ...operations.runs].map((row) => [row.run_id, row])).values(),
  ]);
  const entryText = { t, text, facts };
  const plain = auditEntryText({ ...entryText, subjects: new Map() });
  const records = useAuditRecords(
    scope,
    input,
    filter.result,
    runs,
    // The source searches its own records; the merged rows are matched by their visible text.
    (entry) => {
      const { action, actor, subject, module } = plain(entry);
      return [actor, action, subject, moduleLabel(module)]
        .join(" ")
        .toLocaleLowerCase("tr")
        .includes(search);
    },
    !!timezone && tab === "records",
  );
  if (!recordsSettled && timezone && tab === "records" && !records.isPending)
    setRecordsSettled(true);
  const refreshOperations = () => {
    retainFirstInfinitePage(queries, [...trackingKey(scope), "list"]);
    void queries.invalidateQueries({ queryKey: trackingKey(scope) });
    void queries.invalidateQueries({ queryKey: ["audit-subject", scope] });
  };
  const {
    isError: failed,
    isOutdated: outdated,
    isFetching: fetching,
  } = tab === "records" ? records : operations;
  const loading =
    workspace.isPending ||
    (!!timezone && (tab === "records" ? records.isPending : operations.isPending));
  const rows = timezone ? records.visible : undefined;
  const listed = timezone ? operations.items : undefined;
  // A record's operation can be older than the loaded pages.
  const shown =
    listed && focusItem && !listed.some((item) => rowKey(item) === rowKey(focusItem))
      ? [focusItem, ...listed]
      : listed;
  const readRecordSubjects = useAuditSubjects(
    scope,
    (rows ?? []).flatMap((entry) => {
      if (entry.source !== "record") return [];
      const { row } = entry;
      if (row.module === securityModule || sourceSubject(row)) return [];
      const { title } = sourceNames(row);
      // The source's title is enough unless the row also shows an amount, a time, a role or a version.
      return title && !detailedSubjects.includes(row.subject.type)
        ? []
        : [{ ...row.subject, operation: row.action, at: row.created_at, title }];
    }),
  );
  const recordSubjects = new Map([
    ...readRecordSubjects,
    ...(rows ?? []).flatMap((entry) => {
      const subject = entry.source === "record" ? sourceSubject(entry.row) : undefined;
      return entry.source === "record" && subject
        ? [[`${entry.row.action}:${entry.row.subject.id}`, subject] as const]
        : [];
    }),
  ]);
  const visible = tab === "operations" ? (shown ?? []) : [];
  const trackingRows = visible.flatMap((item) => (item.source === "tracking" ? [item.row] : []));
  const operationRecords = useOperationRecords(scope, trackingRows);
  const readOperationSubjects = useAuditSubjects(
    scope,
    trackingRows.flatMap((row) => {
      const reference = operationReference(row, operationRecords.get(row.id));
      if (!reference || row.operation === "import_rows_process_v1" || sourceSubject(row)) return [];
      // The directory names its own subjects; only an amount, a time, a role or a version is read apart.
      if (row.subject && (row.kind === "preview" || !detailedSubjects.includes(reference.type)))
        return [];
      const { title } = sourceNames(row);
      return [{ ...reference, operation: row.operation, at: row.created_at, title }];
    }),
  );
  const operationSubjects = new Map([
    ...readOperationSubjects,
    ...trackingRows.flatMap((row) => {
      const subject = sourceSubject(row);
      return row.subject && subject
        ? [[`${row.operation}:${row.subject.id}`, subject] as const]
        : [];
    }),
  ]);
  const changes = useSessionChanges(
    scope,
    trackingRows.filter(
      (row) => row.operation === "session_change_preview_v1" && row.state === "current",
    ),
  );
  const schedules = useProgramSchedules(scope, trackingRows);
  const detail = tab === "records" ? rows?.find((row) => row.id === detailId) : undefined;
  const operationId = detail?.source === "record" ? operationIdOf(detail.row) : undefined;
  // The link is offered once the source confirms that the operation is in the list and readable.
  const detailOperation = useQuery({
    queryKey: [...trackingKey(scope), "detail", operationId],
    queryFn: (context) =>
      readTracking(scope, { query: operationId, kind: "tracked", period: "all" }, context),
    enabled: !!timezone && !!operationId,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const readableOperation = detailOperation.isError
    ? undefined
    : detailOperation.data?.items.find((row) => row.id === operationId);
  const formatCount = (value: number) => value.toLocaleString("tr-TR");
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
      const data = await readAuditCsv(scope, {
        ...input,
        outcome: csvOutcomes[filter.result || "all"],
      });
      saveDownload(new Blob([data.csv], { type: data.mime }), data.filename);
    } catch (error) {
      setExportFailed(error instanceof BackendError ? (error.planLimit ?? true) : true);
    } finally {
      setExporting(false);
    }
  }
  async function prepareRunRetry(run: AutomationRunSummary) {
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
  const metric = (value?: number) => (value === undefined ? null : formatCount(value));
  const describe = auditEntryText({ ...entryText, subjects: recordSubjects });
  const description = detail && describe(detail);
  function retention(entry: AuditEntry) {
    if (entry.source !== "record" || !records.retention) return undefined;
    return entry.row.result === "recorded"
      ? t(($) => $.audit.retainedUntilErasure)
      : t(($) => $.audit.retainedDays, { count: records.retention.attempt_days });
  }
  const linked: AuditOperation | undefined =
    detail?.source === "run"
      ? { source: "run", created_at: detail.created_at, row: detail.row }
      : readableOperation && {
          source: "tracking",
          created_at: readableOperation.created_at,
          row: readableOperation,
        };
  return (
    <>
      <AuditView
        tab={tab}
        headerAction={
          tab === "records" && (
            <Button
              variant="outline-subtle"
              className="rounded-md has-data-[icon=inline-start]:pl-4"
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
          reset();
          const old = Date.now() - Date.parse(anchor) > tabRereadAfter;
          if (old) setAnchor(new Date().toISOString());
          if (value === "operations" && (old || operations.isError || operations.isOutdated))
            refreshOperations();
        }}
        filter={filter}
        onFilter={(value) => {
          setFilter(value);
          if (value.query === filter.query) setAnchor(new Date().toISOString());
          reset();
        }}
        modules={modules}
        results={auditResults.map((id) => ({ id, label: t(($) => $.audit.results[id]) }))}
        emptyText={t(($) => $.audit.empty)}
        filtersAvailable={!!timezone}
        loading={loading}
        rows={
          rows?.map((entry) => {
            const { action, subject, actor } = describe(entry);
            return {
              id: entry.id,
              date: text.date(entry.created_at),
              dateTime: entry.created_at,
              actor,
              action,
              subject,
              result: entry.result,
            };
          }) ?? null
        }
        operations={
          shown && timezone
            ? auditOperationRows(shown, {
                t,
                text,
                timezone,
                now: anchor,
                locked,
                importHref: `/o/${scope.orgId}/c/${scope.centerId}/reports?action=import`,
                subjects: operationSubjects,
                records: operationRecords,
                describe: auditEntryText({ ...entryText, subjects: operationSubjects }),
                changes,
                schedules,
                facts,
                onPreview: setPreviewItem,
                onPreviewEnd: refreshOperations,
                onRetryReport: setRetryItem,
                onRetryRun: (run) => void prepareRunRetry(run),
                onRerunImport: setImportRerun,
              })
            : null
        }
        summary={{
          attention: metric(operations.counts?.attention),
          running: metric(operations.counts?.running),
          retry: metric(operations.counts?.retry),
          completed: metric(operations.counts?.completed),
        }}
        operationFilter={operationFilter}
        onOperationFilter={(value) => {
          setOperationFilter(value);
          setFocusItem(undefined);
        }}
        operationQuery={operationText}
        onOperationQuery={(value) => {
          setOperationText(value);
          setFocusItem(undefined);
        }}
        attentionCount={
          operations.counts?.attention ? formatCount(operations.counts.attention) : undefined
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
          (failed || outdated || !timezone) && (
            <Button
              variant="outline-subtle"
              size="sm"
              className="rounded-md"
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
              className="rounded-md"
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
            outdated ||
            !timezone ||
            exportFailed ||
            (tab === "records" && runs.isError) ||
            (tab === "operations" && runRetryFailed)) && (
            <div className="space-y-3 pb-3">
              {(failed || !timezone) && (
                <Alert variant="destructive">
                  <AlertDescription role="alert">{t(($) => $.audit.unread)}</AlertDescription>
                </Alert>
              )}
              {outdated && timezone && (
                <Alert>
                  <AlertDescription role="alert">{t(($) => $.audit.outdated)}</AlertDescription>
                </Alert>
              )}
              {tab === "records" && !failed && runs.isError && (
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
                      fallback={t(($) =>
                        filter.period === "all" ? $.audit.exportTooLong : $.audit.exportFailed,
                      )}
                    />
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )
        }
      />
      {detail && description && timezone && (
        <AuditDetailSheet
          detail={{
            ...description,
            details: isOrganizationRecord(detail)
              ? [...description.details, t(($) => $.audit.organizationRecord)]
              : description.details,
            date: `${text.date(detail.created_at)} (${timezone})`,
            module: moduleLabel(description.module),
            result: detail.result,
            retention: retention(detail),
          }}
          action={
            linked
              ? {
                  label: t(($) => $.audit.openOperation, {
                    code: t(($) => $.audit.operationCode, {
                      code: shortCode(linked.source === "run" ? linked.row.run_id : linked.row.id),
                    }),
                  }),
                  onAction: () => {
                    setOperationFilter(undefined);
                    setOperationText("");
                    setFocusItem(linked);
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
      {importRerun && (
        <ReportImportEditor
          key={importRerun.file_id}
          scope={scope}
          limits={null}
          rerun={importRerun}
          onClose={() => {
            if (!locked) setImportRerun(undefined);
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
          onSaved={async () => refreshOperations()}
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
