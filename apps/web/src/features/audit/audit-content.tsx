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

import { AuditView, type AuditFilter } from "./audit-view";
import { AuditDetailSheet } from "./audit-detail-sheet";
import { auditModules, readAudit, readAuditCsv, readTracking } from "./audit-read";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button, buttonVariants } from "@ftksaas/ui/components/button";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Pagination, PaginationNext, PaginationPrevious } from "@ftksaas/ui/components/pagination";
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
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "operation" | "preview" | "job">("all");
  const [state, setState] = useState("");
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
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(filter.query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [filter.query]);
  const input = {
    query,
    module: filter.module,
    result: filter.result,
    period: filter.period,
    anchor,
    timezone: timezone ?? "UTC",
    cursor: cursors[index],
  };
  const records = useQuery({
    queryKey: ["audit-directory", scope, input],
    queryFn: (context) => readAudit(scope, input, context),
    enabled: !!timezone && tab === "records",
    retry: false,
    refetchOnWindowFocus: false,
  });
  const tracking = useQuery({
    queryKey: ["tracking-directory", scope, input, kind, state],
    queryFn: (context) => readTracking(scope, { ...input, kind, state }, context),
    enabled: !!timezone && tab === "operations",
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
  const rowDate = new Intl.DateTimeFormat("tr-TR", {
    timeZone: timezone,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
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
  const trackingLabels: Readonly<Partial<Record<string, string>>> = t(
    ($) => $.audit.trackingStates,
    {
      returnObjects: true,
    },
  );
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
              variant="outline"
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
          reset();
        }}
        filter={filter}
        onFilter={(value) => {
          setFilter(value);
          reset();
        }}
        modules={modules}
        results={[{ id: "recorded", label: t(($) => $.audit.recorded) }]}
        filtersAvailable={!!timezone}
        loading={loading}
        rows={
          rows?.map((row) => ({
            id: row.id,
            date: rowDate.format(new Date(row.created_at)),
            dateTime: row.created_at,
            actor: row.actor_display,
            action: row.action,
            subject: row.subject_title ?? row.subject.type,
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
              title: row.operation,
              context: `${t(($) => $.audit.kinds[row.kind])} · ${date(row.created_at)}`,
              state: Object.hasOwn(trackingLabels, row.state)
                ? (trackingLabels[row.state] ?? row.state)
                : row.state,
              action:
                row.retry_mode === "report_export" && row.state === "failed" ? (
                  <Link
                    {...reportsDestination}
                    mask={reportsDestination}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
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
                progressLabel,
                row.safe_error_code,
                row.retry_mode === "report_export"
                  ? t(($) => $.audit.reportRetryAvailable)
                  : undefined,
                row.expires_at
                  ? t(($) => $.audit.expiry, { time: date(row.expires_at) })
                  : undefined,
                row.next_attempt_at
                  ? t(($) => $.audit.nextAttempt, { time: date(row.next_attempt_at) })
                  : undefined,
              ]
                .filter(Boolean)
                .join(" · "),
              progress:
                processed !== null && total !== null && total > 0 && progressLabel
                  ? { count: processed, total, label: progressLabel }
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
          <Button
            variant="outline"
            size="sm"
            isDisabled={source.isFetching || workspace.isFetching}
            onPress={refresh}
          >
            {t(($) => $.audit.refresh)}
          </Button>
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
        trackingFilters={
          tab === "operations" && (
            <div className="mb-3 grid min-w-0 gap-3 @md:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="tracking-kind">{t(($) => $.audit.kind)}</FieldLabel>
                <NativeSelect
                  id="tracking-kind"
                  value={kind}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (
                      value === "all" ||
                      value === "operation" ||
                      value === "preview" ||
                      value === "job"
                    ) {
                      setKind(value);
                      reset();
                    }
                  }}
                >
                  {(["all", "operation", "preview", "job"] as const).map((value) => (
                    <NativeSelectOption key={value} value={value}>
                      {t(($) => $.audit.kinds[value])}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="tracking-state">{t(($) => $.audit.state)}</FieldLabel>
                <Input
                  id="tracking-state"
                  value={state}
                  maxLength={200}
                  onChange={(event) => {
                    setState(event.target.value);
                    reset();
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="tracking-search">{t(($) => $.audit.searchLabel)}</FieldLabel>
                <Input
                  id="tracking-search"
                  type="search"
                  maxLength={200}
                  value={filter.query}
                  onChange={(event) => {
                    setFilter({ ...filter, query: event.target.value });
                    reset();
                  }}
                />
              </Field>
            </div>
          )
        }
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
            title: detail.action,
            subject: detail.subject_title ?? detail.subject.type,
            date: date(detail.created_at),
            actor: detail.actor_display,
            module:
              modules.find(({ id }) => id === detail.module)?.label ?? detail.module ?? undefined,
            result: t(($) => $.audit.recorded),
            reason: detail.reason ?? undefined,
            changes:
              detail.diff?.changes.map((row) => ({
                field: row.field,
                before:
                  row.old_value === null ? t(($) => $.audit.notProvided) : String(row.old_value),
                after:
                  row.new_value === null ? t(($) => $.audit.notProvided) : String(row.new_value),
              })) ?? [],
          }}
          onClose={() => setDetail(undefined)}
        />
      )}
    </>
  );
}
