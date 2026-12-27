import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { saveDownload } from "../../lib/save-download";
import { BackendError, isTemporaryFailure } from "../../lib/backend";
import type {
  AuditAction,
  AutomationRunSummary,
  PlanLimitRejection,
  TrackingDirectoryItem,
} from "@ftksaas/api-contracts";
import { useCallback, useEffect, useId, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { UploadIcon } from "lucide-react";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";

import { AuditView, type AuditFilter } from "./audit-view";
import { AuditDetailSheet } from "./audit-detail-sheet";
import {
  sourceOutcome,
  trackingKey,
  tabRereadAfter,
  useAuditOperations,
  useAuditRecords,
} from "./audit-directory";
import { auditEntryText } from "./audit-entry-text";
import { auditLabels } from "./audit-labels";
import { accountEvents, auditResults, securityModule, type AuditEntry } from "./audit-log";
import { auditOperationRows, operationRowId } from "./audit-operation-rows";
import { auditOperations } from "./audit-operations";
import {
  auditModules,
  readTracking,
  retryDispatch,
  retryExport,
  startAuditExport,
  type OperationFilter,
} from "./audit-read";
import { detailedSubjects, sourceNames, sourceSubject, useAuditSubjects } from "./audit-subject";
import { auditText, shortCode } from "./audit-text";
import { automationAt, type AutomationRecord } from "../automation/automation";
import { AutomationAction } from "../automation/automation-action";
import { readAutomationQueue } from "../automation/automation-discovery";
import { ReportExportEditor } from "../reports/report-export-editor";
import { downloadReport } from "../reports/reports-command";
import { ReportImportEditor, type ImportRerun } from "../reports/report-import-editor";
import { retainFirstInfinitePage } from "../../lib/cache-invalidation";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
/** Bir kayıt birçok seansın bildirimini başlatabilir; bağlantıları bu sayıda kalır. */
const linkedOperations = 5;
const accessCodes = ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN", "NOT_FOUND"];
function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [value]);
  return settled;
}

/** Denetim kaydını dışa aktarmak da kayıt ve İşlemler satırı bırakır. */
const listedOperations = [...auditOperations, "audit_center_export_v1"] as const;

const isOrganizationRecord = (entry: AuditEntry) =>
  entry.source === "record" && !!entry.row.scope && entry.row.scope !== "center";

export function AuditContent({
  scope,
  onLockChange,
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const displayTimeZone = useDisplayTimeZone();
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
  const [focusItem, setFocusItem] = useState<TrackingDirectoryItem>();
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
  const exportScopeId = useId();
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState<true | PlanLimitRejection>();
  const [status, setStatus] = useState<{ text: string; failed?: boolean }>();
  // Sonucu bilinmeyen istek aynı anahtarla yinelenir; kaynak ikinci iş açmaz.
  const [commandKeys] = useState(() => new Map<string, string>());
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
    setStatus(undefined);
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
  const runNames = [
    t(($) => $.audit.runs.notifyStarted),
    t(($) => $.audit.runs.notifyDone),
    t(($) => $.audit.runs.followupStarted),
    t(($) => $.audit.runs.followupDone),
    t(($) => $.audit.runs.unknownStarted),
  ];
  const dispatchNames = Object.values(t(($) => $.audit.dispatch.kinds, { returnObjects: true }));
  const input = {
    query,
    actions: search
      ? actionsNamed<AuditAction>([...accountEvents, ...listedOperations], query, (name) => [
          labels.done(name),
          t(($) => $.audit.attempted, { name: labels.operation(name) }),
          ...(name.startsWith("session_change_") ? [t(($) => $.audit.sessionMoved)] : []),
          ...(name === "automation_run_v1" ? runNames : []),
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
          actions: actionsNamed(listedOperations, operationQuery, (name) => [
            labels.operation(name),
            ...(name === "automation_run_v1"
              ? [t(($) => $.audit.runs.kindNotify), t(($) => $.audit.runs.kindFollowup)]
              : /^(?:session_(?:change|cancel)|event_cancel)_apply/.test(name)
                ? dispatchNames
                : /_export_/.test(name) || name === "report_build_v1"
                  ? [t(($) => $.audit.exportKind)]
                  : []),
          ]),
        }
      : undefined,
  );
  const text = auditText(t, displayTimeZone ?? timezone, anchor);
  const modules = auditModules
    .map((id) => ({ id, label: t(($) => $.audit.modules[id]) }))
    .sort((left, right) => left.label.localeCompare(right.label, "tr"));
  const moduleLabel = (id?: string) => modules.find((row) => row.id === id)?.label ?? id;
  const entryText = { t, text };
  const records = useAuditRecords(scope, input, filter.result, !!timezone && tab === "records");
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
    listed &&
    focusItem &&
    !listed.some((item) => operationRowId(item) === operationRowId(focusItem))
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
  const detail = tab === "records" ? rows?.find((row) => row.id === detailId) : undefined;
  // Bağlantı, satır listeden okunduktan sonra açılır; böylece hangi satıra gittiği kesindir.
  const linked = useQueries({
    queries: (detail?.tracking ?? []).slice(0, linkedOperations).map(({ kind, id }) => ({
      queryKey: [...trackingKey(scope), "detail", kind, id],
      queryFn: (context: AccountReadContext) =>
        readTracking(scope, { query: id, kind, period: "all" }, context),
      enabled: !!timezone,
      retry: false,
      refetchOnWindowFocus: false,
    })),
    combine: (results) =>
      results.flatMap((result, index) => {
        const id = detail?.tracking[index]?.id;
        const row = result.isError ? undefined : result.data?.items.find((item) => item.id === id);
        return row ? [row] : [];
      }),
  });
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
  const exportRequest = { ...input, outcome: sourceOutcome(filter.result) };
  /** Başlayan işi İşlemler'de gösterir. */
  async function showOperation(kind: TrackingDirectoryItem["kind"], id: string, message: string) {
    refreshOperations();
    const started = await readTracking(scope, { query: id, kind, period: "all" }).catch(
      () => undefined,
    );
    setOperationFilter(undefined);
    setOperationText("");
    setFocusItem(started?.items.find((row) => row.id === id));
    setTab("operations");
    setStatus({ text: message });
  }
  /** Yanıtı gelmeyen istek aynı işi ikinci kez başlatmasın diye anahtarını korur. */
  async function command<Result>(name: string, run: (key: string) => Promise<Result>) {
    const key = commandKeys.get(name) ?? uuidv7();
    commandKeys.set(name, key);
    try {
      const result = await run(key);
      commandKeys.delete(name);
      return result;
    } catch (error) {
      // Kaynağın kesin reddi anahtarı kapatır; bir sonraki deneme yeni istektir.
      if (error instanceof BackendError && !isTemporaryFailure(error)) commandKeys.delete(name);
      throw error;
    }
  }
  async function startExport() {
    if (!timezone || exporting || failed || query !== filter.query.trim()) return;
    setExporting(true);
    setExportFailed(undefined);
    setStatus(undefined);
    try {
      const id = await command(`export:${JSON.stringify(exportRequest)}`, (key) =>
        startAuditExport(scope, exportRequest, key),
      );
      await showOperation(
        "audit_export",
        id,
        t(($) => $.audit.exportStarted),
      );
    } catch (error) {
      setExportFailed(error instanceof BackendError ? (error.planLimit ?? true) : true);
    } finally {
      setExporting(false);
    }
  }
  /** Satırdaki tek adımlık iş: yeniden gönderme, yeniden başlatma veya indirme. */
  async function rowCommand(run: () => Promise<string | undefined>, failure: string) {
    if (locked) return;
    lock(true);
    setStatus(undefined);
    try {
      const text = await run();
      if (text) setStatus({ text });
    } catch (error) {
      const code = error instanceof BackendError ? error.code : undefined;
      const reason = code && labels.error(code) !== code ? `${labels.error(code)}. ` : "";
      setStatus({ text: reason + failure, failed: true });
    } finally {
      lock(false);
    }
  }
  const resendDispatch = (row: TrackingDirectoryItem) =>
    rowCommand(
      async () => {
        const queued = await command(`dispatch:${row.id}`, (key) =>
          retryDispatch(scope, row.id, key),
        );
        refreshOperations();
        return queued
          ? t(($) => $.audit.dispatch.queued, { count: queued })
          : t(($) => $.audit.dispatch.nothingQueued);
      },
      t(($) => $.audit.retryFailedToStart),
    );
  const restartExport = (row: TrackingDirectoryItem) =>
    rowCommand(
      async () => {
        const id = await command(`retry:${row.id}`, (key) => retryExport(scope, row, key));
        await showOperation(
          row.kind,
          id,
          t(($) => $.audit.retryStarted),
        );
        return undefined;
      },
      t(($) => $.audit.retryFailedToStart),
    );
  const downloadExport = (row: TrackingDirectoryItem) =>
    rowCommand(
      async () => {
        const zip = row.kind === "organization_export";
        saveDownload(
          await downloadReport(scope, row.id, uuidv7(), zip ? "zip" : "csv"),
          row.report_file?.filename ?? (zip ? `organization-${row.id}.zip` : `audit-${row.id}.csv`),
        );
        return undefined;
      },
      t(($) => $.audit.downloadFailed),
    );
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
  const exportScope = [
    t(($) => $.audit.exportPeriods[filter.period]),
    // Başlayıp sonra başarısız olan işler kaynakta kesinleşmiş kayıttır; dosya ayıklanmış liste vermez.
    filter.result === "failed" ? t(($) => $.audit.exportAllResults) : undefined,
    records.exported === undefined
      ? undefined
      : t(($) => $.audit.exportCount, {
          count: records.exported,
          value: formatCount(records.exported),
        }),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <>
      <AuditView
        tab={tab}
        headerAction={
          tab === "records" && (
            <>
              {rows && (
                <span id={exportScopeId} className="text-[0.8125rem] text-muted-foreground">
                  {exportScope}
                </span>
              )}
              <Button
                variant="outline-subtle"
                className="rounded-md has-data-[icon=inline-start]:pl-4"
                aria-busy={exporting}
                aria-describedby={rows ? exportScopeId : undefined}
                isDisabled={!rows || fetching || exporting || query !== filter.query.trim()}
                onPress={() => void startExport()}
              >
                <UploadIcon data-icon="inline-start" />
                {t(($) => $.audit.exportCsv)}
              </Button>
            </>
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
                now: operations.asOf ?? anchor,
                locked,
                importHref: `/o/${scope.orgId}/c/${scope.centerId}/reports?action=import`,
                onDownload: (row) => void downloadExport(row),
                onRetryDispatch: (row) => void resendDispatch(row),
                onRetryExport: (row) => void restartExport(row),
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
        focusOperation={focusItem && operationRowId(focusItem)}
        notice={
          !loading &&
          (failed ||
            outdated ||
            !timezone ||
            exportFailed ||
            status ||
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
              {status && (
                <Alert variant={status.failed ? "destructive" : "default"}>
                  <AlertDescription role={status.failed ? "alert" : "status"}>
                    {status.text}
                  </AlertDescription>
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
            date: text.date(detail.created_at),
            module: moduleLabel(description.module),
            result: detail.result,
            retention: retention(detail),
          }}
          actions={linked.map((row) => ({
            label: t(($) => $.audit.openOperation, {
              code: t(($) => $.audit.operationCode, { code: shortCode(row.id) }),
            }),
            onAction: () => {
              setOperationFilter(undefined);
              setOperationText("");
              setFocusItem(row);
              setTab("operations");
              reset();
            },
          }))}
          onClose={() => setDetail(undefined)}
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
