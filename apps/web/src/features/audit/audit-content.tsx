import { useWorkspaceQuery } from "../workspace/workspace-query";
import { saveDownload } from "../../lib/save-download";
import { BackendError } from "../../lib/backend";
import type { PlanLimitRejection } from "@ftksaas/api-contracts";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { UploadIcon } from "lucide-react";
import type { ClientScope } from "../../lib/scoped-backend";

import { AuditView, type AuditFilter, type TrackingFilter } from "./audit-view";
import { AuditDetailSheet } from "./audit-detail-sheet";
import { auditLabels, trackingTone } from "./audit-labels";
import { auditModules, readAudit, readAuditCsv, readTracking } from "./audit-read";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button, buttonVariants } from "@ftksaas/ui/components/button";
import { cn } from "@ftksaas/ui/lib/utils";
import { Pagination, PaginationNext, PaginationPrevious } from "@ftksaas/ui/components/pagination";
const recordId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [value]);
  return [settled, setSettled] as const;
}

export function AuditContent({
  scope,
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
  const [trackingFilter, setTrackingFilter] = useState<TrackingFilter>({
    query: "",
    kind: "all",
    state: "",
  });
  const [query] = useSettled(filter.query);
  const [trackingQuery, setTrackingQuery] = useSettled(trackingFilter.query);
  const [anchor, setAnchor] = useState(() => new Date().toISOString());
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const [detailId, setDetail] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState<true | PlanLimitRejection>();
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    !workspace.isError && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const timezone = center?.timezone;
  const reset = () => {
    setCursors([undefined]);
    setIndex(0);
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
    cursor: tab === "records" ? cursors[index] : undefined,
  };
  const trackingInput = {
    query: trackingQuery,
    kind: trackingFilter.kind,
    state: trackingFilter.state,
    // A record opened by its exact id can be older than the selected period.
    period: recordId.test(trackingQuery) ? ("all" as const) : filter.period,
    anchor,
    timezone: timezone ?? "UTC",
    cursor: tab === "operations" ? cursors[index] : undefined,
  };
  const records = useQuery({
    queryKey: ["audit-directory", scope, input],
    queryFn: (context) => readAudit(scope, input, context),
    enabled: !!timezone && tab === "records",
    retry: false,
    refetchOnWindowFocus: false,
  });
  // The attention count is shown on the tab before it is opened.
  const tracking = useQuery({
    queryKey: ["tracking-directory", scope, trackingInput],
    queryFn: (context) => readTracking(scope, trackingInput, context),
    enabled: !!timezone,
    refetchInterval: ({ state }) =>
      tab === "operations" && !state.error && (state.data?.summary.running ?? 0) > 0
        ? 10_000
        : false,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const source = tab === "records" ? records : tracking;
  const loading = workspace.isPending || (!!timezone && source.isPending);
  if (
    index > 0 &&
    source.error instanceof BackendError &&
    source.error.code === "VERSION_CONFLICT"
  ) {
    setCursors([undefined]);
    setIndex(0);
    setDetail(undefined);
    setAnchor(new Date(source.errorUpdatedAt).toISOString());
  }
  const rows = timezone && !records.isError ? records.data?.items : undefined;
  const operations = timezone && !tracking.isError ? tracking.data : undefined;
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
  const canOpenOperation =
    !detailOperation.isError && !!detailOperation.data?.items.some((row) => row.id === operationId);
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
  const date = (value: string) =>
    new Intl.DateTimeFormat("tr-TR", {
      timeZone: timezone!,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(value)) + ` ${timezone}`;
  const formatCount = (value: number) => value.toLocaleString("tr-TR");
  const modules = auditModules.map((id) => ({ id, label: t(($) => $.audit.modules[id]) }));
  // Keep the selected center in links opened outside the current history.
  const reportsDestination = {
    to: "/o/$orgId/c/$centerId/reports" as const,
    params: { orgId: scope.orgId, centerId: scope.centerId },
  };
  const next = !source.isError && timezone ? source.data?.next_cursor : undefined;
  const refresh = () => {
    reset();
    setAnchor(new Date().toISOString());
    if (!timezone) void workspace.refetch();
  };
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
          setAnchor(new Date().toISOString());
          reset();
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
          operations?.items.map((row) => {
            const { progress_count: processed, total_count: total } = row;
            const result = row.import_result;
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
              title: labels.operation(row.operation),
              context: `${t(($) => $.audit.kinds[row.kind])} · ${rowDate(row.created_at)}`,
              state: labels.state(row.state),
              stateTone: trackingTone(row.state),
              action:
                row.retry_mode === "report_export" && row.state === "failed" ? (
                  <Link
                    {...reportsDestination}
                    mask={reportsDestination}
                    className={cn(
                      buttonVariants({ variant: "outline-subtle", size: "sm" }),
                      "rounded-lg",
                    )}
                  >
                    {t(($) => $.workspace.links.reports)}
                  </Link>
                ) : undefined,
              definitiveResult: result
                ? t(($) => $.audit.importResult, {
                    outcome: t(($) => $.audit.importOutcomes[result.outcome]),
                    applied: formatCount(result.applied_rows),
                    replayed: formatCount(result.replayed_rows),
                    skipped: formatCount(result.skipped_rows),
                    failed: formatCount(result.failed_rows),
                    unprocessed: formatCount(result.unprocessed_rows),
                    total: formatCount(result.total_rows),
                  })
                : undefined,
              note: [
                row.safe_error_code ? labels.error(row.safe_error_code) : undefined,
                row.retry_mode === "report_export"
                  ? t(($) => $.audit.reportRetryAvailable)
                  : undefined,
                row.kind === "preview" && row.expires_at
                  ? t(($) => $.audit.expiry, { time: date(row.expires_at) })
                  : undefined,
                row.next_attempt_at
                  ? t(($) => $.audit.nextAttempt, { time: rowDate(row.next_attempt_at) })
                  : undefined,
              ]
                .filter(Boolean)
                .join(" · "),
              progress:
                processed !== null && progressLabel
                  ? { count: processed, total: total || undefined, label: progressLabel }
                  : undefined,
            };
          }) ?? null
        }
        summary={{
          attention: operations ? formatCount(operations.summary.attention) : null,
          running: operations ? formatCount(operations.summary.running) : null,
          retry: operations ? formatCount(operations.summary.retry) : null,
          completed: operations ? formatCount(operations.summary.completed) : null,
        }}
        attentionCount={operations ? formatCount(operations.summary.attention) : undefined}
        count={rows ? t(($) => $.audit.pageCount, { count: rows.length }) : undefined}
        onOpen={setDetail}
        refresh={
          (tab === "operations" || source.isError || !timezone) && (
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
          (index > 0 || next) && (
            <Pagination
              aria-label={t(($) => $.audit.pagination)}
              className="m-0 w-auto justify-end gap-2"
            >
              {index > 0 && (
                <PaginationPrevious
                  asButton
                  size="sm"
                  text={t(($) => $.earnings.previousPage)}
                  aria-label={t(($) => $.earnings.previousPage)}
                  isDisabled={source.isFetching}
                  onPress={() => {
                    setIndex((value) => value - 1);
                    setDetail(undefined);
                  }}
                />
              )}
              {next && (
                <PaginationNext
                  asButton
                  size="sm"
                  text={t(($) => $.earnings.nextPage)}
                  aria-label={t(($) => $.earnings.nextPage)}
                  isDisabled={source.isFetching}
                  onPress={() => {
                    setCursors((values) => [...values.slice(0, index + 1), next]);
                    setIndex((value) => value + 1);
                    setDetail(undefined);
                  }}
                />
              )}
            </Pagination>
          )
        }
        trackingFilter={trackingFilter}
        onTrackingFilter={(value) => {
          setTrackingFilter(value);
          reset();
        }}
        trackingStates={labels.states}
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
            date: `${formatRowDate(detail.created_at, true)} (${timezone})`,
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
            operationId && canOpenOperation
              ? {
                  label: t(($) => $.audit.openOperation),
                  onAction: () => {
                    setTrackingFilter({ query: operationId, kind: "all", state: "" });
                    setTrackingQuery(operationId);
                    setTab("operations");
                    reset();
                  },
                }
              : undefined
          }
          onClose={() => setDetail(undefined)}
        />
      )}
    </>
  );
}
