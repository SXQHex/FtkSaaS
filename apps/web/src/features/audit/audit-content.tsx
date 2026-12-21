import { useWorkspaceQuery } from "../workspace/workspace-query";
import { saveDownload } from "../../lib/save-download";
import { BackendError } from "../../lib/backend";
import type { PlanLimitRejection, TrackingDirectoryItem } from "@ftksaas/api-contracts";
import { useCallback, useEffect, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { UploadIcon } from "lucide-react";
import type { ClientScope } from "../../lib/scoped-backend";

import { AuditView, type AuditFilter } from "./audit-view";
import { AuditDetailSheet } from "./audit-detail-sheet";
import { auditLabels, trackingTone } from "./audit-labels";
import { auditModules, readAudit, readAuditCsv, readTracking } from "./audit-read";
import { PreviewCountdown } from "./audit-countdown";
import { AuditPreviewSheet } from "./audit-preview-sheet";
import { ReportExportEditor } from "../reports/report-export-editor";
import { reportFileName } from "../reports/reports-presentation";
import { retainFirstInfinitePage } from "../../lib/cache-invalidation";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
const accessCodes = ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN", "NOT_FOUND"];
// Rounded down so that an unfinished job never reads as %100.
const formatProgress = (processed: number, total: number) =>
  new Intl.NumberFormat("tr-TR", { style: "percent" }).format(
    Math.floor((processed / total) * 100) / 100,
  );
const isPartialImport = (row: TrackingDirectoryItem) => row.import_result?.outcome === "partial";
const isRetryable = (row: TrackingDirectoryItem) =>
  row.state === "failed" && row.retry_mode === "report_export";

function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [value]);
  return settled;
}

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
  const [focusItem, setFocusItem] = useState<TrackingDirectoryItem>();
  const [previewItem, setPreviewItem] = useState<TrackingDirectoryItem & { expires_at: string }>();
  const [retryItem, setRetryItem] = useState<{ id: string; date: string }>();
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
  };
  const input = {
    query,
    module: filter.module,
    result: filter.result,
    period: filter.period,
    anchor,
    timezone: timezone ?? "UTC",
  };
  const records = useInfiniteQuery({
    queryKey: ["audit-directory", scope, input],
    initialPageParam: undefined as string | undefined,
    queryFn: (context) =>
      readAudit(scope, { ...input, cursor: context.pageParam, limit: 12 }, context),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: !!timezone && tab === "records",
    retry: false,
    refetchOnWindowFocus: false,
  });
  // The attention count is shown on the tab before it is opened.
  const trackingKey = ["tracking-directory", scope, "list"] as const;
  const tracking = useInfiniteQuery({
    queryKey: trackingKey,
    initialPageParam: undefined as string | undefined,
    queryFn: (context) =>
      readTracking(scope, { period: "all", cursor: context.pageParam }, context),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: !!timezone,
    // Continuation cursors are not replayed in the background.
    refetchInterval: ({ state }) =>
      tab === "operations" &&
      !state.error &&
      state.data?.pages.length === 1 &&
      (state.data.pages[0]?.summary.running ?? 0) > 0
        ? 10_000
        : false,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // The source counts only valid previews as attention; partial imports and restartable exports are added.
  const jobs = useQuery({
    queryKey: ["tracking-directory", scope, "jobs"],
    queryFn: (context) => readTracking(scope, { period: "all", kind: "job", limit: 200 }, context),
    enabled: !!timezone,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const refreshTracking = () => {
    retainFirstInfinitePage(queries, trackingKey);
    void queries.invalidateQueries({ queryKey: ["tracking-directory", scope] });
  };
  const source = tab === "records" ? records : tracking;
  const loading = workspace.isPending || (!!timezone && source.isPending);
  if (
    source.isFetchNextPageError &&
    source.error instanceof BackendError &&
    source.error.code === "VERSION_CONFLICT"
  ) {
    setDetail(undefined);
    // A new anchor reads the record list again from its first page.
    if (tab === "records") setAnchor(new Date(source.errorUpdatedAt).toISOString());
  }
  const rows =
    timezone && !records.isError ? records.data?.pages.flatMap((page) => page.items) : undefined;
  const trackingPages = timezone && !tracking.isError ? tracking.data?.pages : undefined;
  const summary = trackingPages?.[0]?.summary;
  const listed = trackingPages?.flatMap((page) => page.items);
  // A record's operation can be older than the loaded pages.
  const operations =
    listed && focusItem && !listed.some((row) => row.id === focusItem.id)
      ? [focusItem, ...listed]
      : listed;
  const attention =
    summary && !jobs.isError && jobs.data
      ? summary.attention +
        jobs.data.items.filter((row) => isPartialImport(row) || isRetryable(row)).length
      : undefined;
  const detail = tab === "records" ? rows?.find((row) => row.id === detailId) : undefined;
  const operationId = detail?.operation_id ?? undefined;
  // Only the account's own operations are readable, so the link is offered once the source confirms it.
  const detailOperation = useQuery({
    queryKey: ["tracking-directory", scope, "detail", operationId],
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
  const formatRowDate = (value: string, withYear: boolean) =>
    new Intl.DateTimeFormat("tr-TR", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  const yearOf = (value: string) =>
    new Intl.DateTimeFormat("tr-TR", { timeZone: timezone, year: "numeric" }).format(
      new Date(value),
    );
  const rowDate = (value: string) => formatRowDate(value, yearOf(value) !== yearOf(anchor));
  const formatCount = (value: number) => value.toLocaleString("tr-TR");
  const modules = auditModules.map((id) => ({ id, label: t(($) => $.audit.modules[id]) }));
  const refresh = () => {
    reset();
    setAnchor(new Date().toISOString());
    if (!timezone) void workspace.refetch();
    if (tab === "operations") refreshTracking();
  };
  const accessLost = (error: unknown) =>
    (error instanceof BackendError && accessCodes.includes(error.code)) ||
    (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message));
  async function exportCsv() {
    if (!timezone || exporting || records.isError || query !== filter.query.trim()) return;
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
              isDisabled={!rows || records.isFetching || exporting || query !== filter.query.trim()}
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
          if (value === "operations") refreshTracking();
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
            date: rowDate(row.created_at),
            dateTime: row.created_at,
            actor: labels.actor(row.actor_display),
            action: labels.done(row.action),
            subject: labels.subject(row.subject.type, row.subject_title),
            result: t(($) => $.audit.recorded),
          })) ?? null
        }
        operations={
          operations?.map((row) => {
            const result = row.import_result;
            const partial = isPartialImport(row);
            const applied = result ? result.applied_rows + result.replayed_rows : 0;
            const processed = partial ? applied : row.progress_count;
            const total = partial && result ? result.total_rows : row.total_count;
            const reportFile = row.report_file;
            const progressLabel =
              processed === null
                ? undefined
                : total === null
                  ? t(($) => $.audit.processed, { processed: formatCount(processed) })
                  : t(($) => $.audit.processedTotal, {
                      processed: formatCount(processed),
                      total: formatCount(total),
                    });
            return {
              id: `${row.kind}:${row.id}`,
              title: reportFile
                ? t(($) => $.audit.reportTitle, { name: reportFileName(reportFile, t) })
                : labels.operation(row.operation),
              context: rowDate(row.created_at),
              state: labels.state(partial ? "partial" : row.state),
              stateTone: trackingTone(partial ? "partial" : row.state),
              action: isRetryable(row) ? (
                <Button
                  variant="outline-subtle"
                  size="sm"
                  className="rounded-lg"
                  isDisabled={locked}
                  onPress={() => setRetryItem({ id: row.id, date: rowDate(row.created_at) })}
                >
                  {t(($) => $.audit.retry)}
                </Button>
              ) : row.kind === "preview" && row.state === "current" && row.expires_at ? (
                <Button
                  variant="outline-subtle"
                  size="sm"
                  className="rounded-lg"
                  isDisabled={locked}
                  onPress={() => setPreviewItem({ ...row, expires_at: row.expires_at! })}
                >
                  {t(($) => $.audit.openPreview)}
                </Button>
              ) : undefined,
              note: [
                row.safe_error_code ? `${labels.error(row.safe_error_code)}.` : undefined,
                result &&
                  (partial
                    ? t(($) => $.audit.importPartial, {
                        applied: formatCount(applied),
                        left: formatCount(result.total_rows - applied),
                      })
                    : result.outcome === "complete"
                      ? t(($) => $.audit.importApplied, { applied: formatCount(applied) })
                      : t(($) => $.audit.importNone)),
                row.state === "succeeded" &&
                reportFile?.expires_at &&
                !reportFile.deleted_at &&
                Date.parse(reportFile.expires_at) > Date.parse(anchor)
                  ? t(($) => $.audit.reportReady)
                  : undefined,
                row.kind === "preview" && row.state === "expired"
                  ? t(($) => $.audit.expiredNote)
                  : undefined,
              ]
                .filter(Boolean)
                .join(" "),
              detail:
                row.kind === "preview" && row.state === "current" && row.expires_at ? (
                  <PreviewCountdown until={row.expires_at} onEnd={refreshTracking} />
                ) : row.next_attempt_at ? (
                  t(($) => $.audit.nextAttempt, { time: rowDate(row.next_attempt_at) })
                ) : undefined,
              progress:
                (partial ||
                  row.state === "running" ||
                  (row.state === "retry_wait" && total === null)) &&
                processed !== null &&
                progressLabel
                  ? {
                      count: processed,
                      total: total || undefined,
                      label: progressLabel,
                      ratio: !total
                        ? undefined
                        : partial
                          ? t(($) => $.audit.processedRatio, {
                              processed: formatCount(processed),
                              total: formatCount(total),
                            })
                          : formatProgress(processed, total),
                    }
                  : undefined,
            };
          }) ?? null
        }
        summary={{
          attention: attention === undefined ? null : formatCount(attention),
          running: summary ? formatCount(summary.running) : null,
          retry: summary ? formatCount(summary.retry) : null,
          completed: summary ? formatCount(summary.completed) : null,
        }}
        attentionCount={attention ? formatCount(attention) : undefined}
        count={rows ? t(($) => $.audit.shownCount, { count: rows.length }) : undefined}
        locked={locked}
        onOpen={setDetail}
        refresh={
          (source.isError || !timezone) && (
            <Button
              variant="outline-subtle"
              size="sm"
              className="rounded-lg"
              isDisabled={source.isFetching || workspace.isFetching}
              onPress={refresh}
            >
              {t(($) => $.audit.refresh)}
            </Button>
          )
        }
        pagination={
          !source.isError &&
          source.hasNextPage && (
            <Button
              variant="outline-subtle"
              size="sm"
              className="rounded-lg"
              isDisabled={source.isFetching || locked}
              onPress={() => void source.fetchNextPage()}
            >
              {t(($) => $.audit.showMore)}
            </Button>
          )
        }
        focusOperation={focusItem && `${focusItem.kind}:${focusItem.id}`}
        notice={
          !loading &&
          (source.isError || !timezone || exportFailed) && (
            <div className="space-y-3 pb-3">
              {(source.isError || !timezone) && (
                <Alert variant="destructive">
                  <AlertDescription role="alert">{t(($) => $.audit.unread)}</AlertDescription>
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
            id: detail.id,
            title: labels.done(detail.action),
            subject: labels.subject(detail.subject.type, detail.subject_title),
            date: `${rowDate(detail.created_at)} (${timezone})`,
            actor: labels.actor(detail.actor_display),
            module:
              modules.find(({ id }) => id === detail.module)?.label ?? detail.module ?? undefined,
            result: t(($) => $.audit.recorded),
            reason: detail.reason ?? undefined,
            changes:
              detail.diff?.changes.map((row) => {
                const show = (value: typeof row.new_value) =>
                  row.field === "state" ? labels.recordState(String(value)) : String(value);
                return {
                  field: labels.field(row.field),
                  before: row.old_value === null ? undefined : show(row.old_value),
                  after:
                    row.new_value === null ? t(($) => $.audit.notProvided) : show(row.new_value),
                };
              }) ?? [],
          }}
          action={
            ownOperation
              ? {
                  label: t(($) => $.audit.openOperation),
                  onAction: () => {
                    setFocusItem(ownOperation);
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
          onSaved={refreshTracking}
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
            refreshTracking();
            setRetryItem(undefined);
          }}
        />
      )}
    </>
  );
}
