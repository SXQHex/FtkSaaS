import { hasWorkspaceManagementScope, workspaceRoles } from "../workspace/workspace";
import { settingsSubscriptionQuery } from "../settings/settings-subscription";
import { LockIcon } from "lucide-react";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { capturePrivateReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { saveDownload } from "../../lib/save-download";
import { useCallback, useEffect, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { v7 as uuidv7 } from "uuid";
import { BackendError } from "../../lib/backend";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import type {
  ReportFilters,
  ReportKind,
  ReportView,
  ImportDirectoryItem,
  JobState,
  JobStatusView,
} from "@ftksaas/api-contracts";

import { isOwn } from "../audit/audit-directory";
import { auditLabels } from "../audit/audit-labels";
import { readTracking } from "../audit/audit-read";
import { ProfilePagination } from "../../components/profile-pagination";
import {
  readFinanceDirectory,
  financeDirectoryTotal,
  formatFinanceDirectoryAmount,
} from "../finance/finance-directory";
import {
  ReportsView,
  type ReportTab,
  type ReportRange,
  type ReportBreakdown,
  type ReportFileRow,
} from "./reports-view";
import {
  reportRowKey,
  reportInterval,
  readReport,
  readImportDirectory,
  groupedReport,
  readStageNames,
} from "./reports-read";
import { reportKeys } from "./reports-query";
import {
  reportFileName,
  reportFilePeriod,
  reportMoney,
  reportCount,
  reportRatio,
  salesPoints,
  shortDate,
  reportDates,
} from "./reports-presentation";
import {
  collectionRates,
  debtorRows,
  revenueRows,
  weeklySales,
  eventSales,
  groupedLessons,
  instructorRows,
  earningAverage,
} from "./report-groups";
import { ReportImportEditor } from "./report-import-editor";
import { ReportExportEditor } from "./report-export-editor";
import type { ReportAction } from "./report-search";
import { downloadReport, readJob } from "./reports-command";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
// Sample the clock only for explicit refresh and download actions.
function freshReportAnchor() {
  return new Date().toISOString();
}

export function ReportsContent({
  scope,
  onLockChange,
  preservePending = false,
  shortcut,
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
  shortcut?: ReportAction;
}) {
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const navigate = useNavigate();
  const [selectedTab, setTab] = useState<ReportTab>("summary"),
    [range, setRange] = useState<ReportRange>("30"),
    [from, setFrom] = useState<string>(),
    [to, setTo] = useState<string>(),
    [breakdown, setBreakdown] = useState<ReportBreakdown>("member");
  const [anchor, setAnchor] = useState(() => new Date().toISOString()),
    [locked, setLocked] = useState(false),
    [lost, setLost] = useState(false),
    [fileError, setFileError] = useState(false),
    [checkedExport, setCheckedExport] = useState<Pick<JobStatusView, "state" | "plan_limit">>();
  const [exportStarted, setExportStarted] = useState(false);
  const [exporting, setExporting] = useState<ReportFilters>();
  const [retryExport, setRetryExport] = useState<{ id: string; date: string }>();
  const [importing, setImporting] = useState<{ initial?: ImportDirectoryItem }>();
  const tab = shortcut === "import" ? "files" : selectedTab;
  const [pages, setPages] = useState<
    Record<string, { cursors: (string | undefined)[]; index: number }>
  >({});
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    (!workspace.isError || preservePending) && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const timezone = center?.timezone;
  const active = !!timezone && !lost;
  // The owner workspace already loads this projection. Do not request extra permissions.
  const plan = useQuery({ ...settingsSubscriptionQuery(scope), enabled: false });
  const starter =
    active &&
    workspaceRoles(workspace.data, scope.centerId).includes("owner") &&
    !plan.isError &&
    plan.data?.subscription.plan === "starter";
  const dates = reportDates(anchor, timezone ?? "UTC", from, to);
  const dateError =
    range === "custom" && dates.error ? t(($) => $.reports[dates.error!]) : undefined;
  const period =
    range === "custom" && !dateError
      ? shortDate(dates.first) + " - " + shortDate(dates.last)
      : t(($) => $.reports.ranges[range]);
  const days = range === "custom" ? dates.days : Number(range);
  const interval = useQuery({
    queryKey: ["report-interval", timezone, range, dates.first, dates.last, anchor],
    queryFn: () => reportInterval(timezone!, range, dates.first, dates.last, anchor),
    enabled: active && !dateError,
    retry: false,
    staleTime: Infinity,
  });
  const filters: ReportFilters | undefined =
    interval.data && !interval.isError && !dateError
      ? { interval: interval.data, center_ids: [scope.centerId] }
      : undefined;
  const cursor = (name: string) => pages[name]?.cursors[pages[name]!.index];
  const finance = useQuery({
    queryKey: [...reportKeys.financeSummary(scope), filters, "debts"],
    queryFn: (context) =>
      readFinanceDirectory(
        scope,
        "debts",
        filters!.interval,
        {},
        undefined,
        context.signal,
        context,
        1,
      ),
    enabled: active && !!filters && tab === "collections",
    retry: false,
    refetchOnWindowFocus: false,
  });
  const canReadDebtors = hasWorkspaceManagementScope(workspace.data, scope.centerId);
  const memberCollections =
    !canReadDebtors ||
    (finance.error instanceof BackendError && finance.error.code === "FORBIDDEN");
  const definitions: {
    name:
      | "weeks"
      | "attendance"
      | "debtors"
      | "revenue"
      | "collections"
      | "products"
      | "sessions"
      | "balances"
      | "crm";
    kind: ReportKind;
    detail?: ReportFilters["detail"];
    breakdown?: "week" | "product" | "person";
    enabled: boolean;
  }[] = [
    {
      name: "weeks",
      kind: "sales",
      detail: starter ? undefined : "weekly_sales",
      breakdown: "week",
      enabled: tab === "summary",
    },
    {
      name: "products",
      kind: "sales",
      breakdown: "product",
      enabled: tab === "summary" || (tab === "collections" && breakdown === "package"),
    },
    {
      name: "collections",
      kind: "collection_breakdown",
      breakdown: "person",
      enabled: tab === "collections" && breakdown === "member" && memberCollections,
    },
    {
      name: "attendance",
      kind: "session_metrics",
      detail: "attendance",
      enabled: tab === "summary",
    },
    {
      name: "debtors",
      kind: "collections_debts",
      detail: "debtors",
      enabled:
        tab === "collections" &&
        breakdown === "member" &&
        !memberCollections &&
        !!finance.data &&
        !finance.isError,
    },
    {
      name: "revenue",
      kind: "session_metrics",
      detail: "instructors",
      enabled: tab === "collections" && breakdown === "instructor" && !starter,
    },
    { name: "sessions", kind: "session_metrics", enabled: tab === "summary" },
    {
      name: "balances",
      kind: "instructor_balances",
      enabled: tab === "instructors",
    },
    { name: "crm", kind: "crm_conversion", enabled: tab === "instructors" },
  ];
  const reports = useQueries({
    queries: definitions.map((item) => ({
      queryKey: [
        ...reportKeys.views(scope),
        item.name,
        item.kind,
        item.breakdown,
        item.detail,
        filters,
        cursor(item.name),
      ],
      queryFn: async (context: AccountReadContext) => {
        const selection = {
          ...filters!,
          ...(item.detail ? { detail: item.detail } : {}),
          ...(item.breakdown ? { breakdown: item.breakdown } : {}),
        };
        if (item.name === "collections" || item.name === "crm")
          return readReport(scope, item.kind, selection, cursor(item.name), context);
        try {
          return await groupedReport(scope, item.kind, selection, context);
        } catch (error) {
          // The plan projection is not available to every report reader.
          if (
            item.detail !== "weekly_sales" ||
            !(error instanceof BackendError) ||
            error.code !== "PLAN_FEATURE_UNAVAILABLE"
          )
            throw error;
          return groupedReport(scope, "sales", { ...filters!, breakdown: "week" }, context);
        }
      },
      enabled: active && !!filters && item.enabled,
      retry: false,
      refetchOnWindowFocus: false,
    })),
  });
  const data = Object.fromEntries(
    definitions.map((item, index) => [
      item.name,
      active && item.enabled && !reports[index]!.isError ? reports[index]!.data : undefined,
    ]),
  ) as Partial<Record<(typeof definitions)[number]["name"], ReportView>>;
  const stages = useQuery({
    queryKey: [...reportKeys.views(scope), "stage-names"],
    enabled:
      active &&
      tab === "instructors" &&
      !!data.crm?.crm_funnel?.stages.some((row) => row.stage_key),
    queryFn: (context) => readStageNames(scope, context),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const imports = useQuery({
    queryKey: ["report-import-directory", scope, cursor("imports")],
    queryFn: (context) => readImportDirectory(scope, cursor("imports"), context),
    enabled: active && tab === "files",
    retry: false,
    refetchOnWindowFocus: false,
  });
  const exports = useQuery({
    queryKey: ["report-export-directory", scope, cursor("exports")],
    queryFn: (context) =>
      readTracking(
        scope,
        {
          period: "all",
          anchor,
          timezone: timezone!,
          kind: "job",
          query: "report_build_v1",
          cursor: cursor("exports"),
        },
        context,
      ),
    enabled: active && tab === "files",
    retry: false,
    refetchOnWindowFocus: false,
  });
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  useEffect(() => () => onLockChange(false), [onLockChange]);
  const accessLost = useCallback(
    (error: unknown) => {
      if (
        (error instanceof BackendError &&
          [
            "AUTH_REQUIRED",
            "SESSION_REVOKED",
            "FORBIDDEN",
            "NOT_FOUND",
            "PLAN_FEATURE_UNAVAILABLE",
          ].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        setLost(true);
        setExporting(undefined);
        setImporting(undefined);
        setLocked(false);
        onLockChange(false);
        void router.invalidate();
        return true;
      }
      return false;
    },
    [router, onLockChange],
  );
  const unknown = "–";
  const jobStates = t(($) => $.reports.jobStates, { returnObjects: true });
  const jobState = (state: string) =>
    Object.hasOwn(jobStates, state) ? jobStates[state as JobState] : unknown;
  const amount = (view: ReportView | undefined, metric: string) =>
    view ? reportMoney(view.totals, metric, true) || unknown : unknown;
  const proportion = (view: ReportView | undefined, metric: string) =>
    view
      ? reportRatio(
          view.totals.find((row) => row.group_key === metric)?.ratio_bps,
          t(($) => $.reports.noDenominator),
        )
      : unknown;
  const conversion = data.crm?.rows.items.find(
    (row) => row.group_key === "crm_conversion" && row.center_id === scope.centerId,
  );
  const funnel = data.crm?.crm_funnel;
  const currentFinance =
    active && tab === "collections" && !finance.isError ? finance.data : undefined;
  const currentImports = active && !imports.isError ? imports.data : undefined,
    currentExports = active && !exports.isError ? exports.data : undefined;
  const importReview =
    importing ?? (shortcut === "import" && currentImports?.limits ? {} : undefined);
  const exportFilters = exporting ?? (shortcut === "export" ? filters : undefined);
  const exportReview = retryExport
    ? { retry: retryExport }
    : exportFilters && {
        filters: exportFilters,
        period,
        days,
        kind:
          tab === "collections"
            ? ("collections" as const)
            : tab === "instructors" && !starter
              ? ("earnings" as const)
              : ("summary" as const),
      };
  function closeShortcut() {
    if (!shortcut) return;
    void navigate({
      to: "/o/$orgId/c/$centerId/reports",
      params: { orgId: scope.orgId, centerId: scope.centerId },
      search: {},
      replace: true,
    });
  }
  const date = (value: string) =>
    new Intl.DateTimeFormat("tr-TR", {
      timeZone: timezone!,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(value));
  const lessons = data.sessions ? groupedLessons(data.sessions, data.attendance) : undefined;
  const earnings = data.balances ? instructorRows(data.balances) : undefined;
  const products = data.products ? salesPoints(data.products.rows.items, "product", t) : undefined;
  const events = data.weeks ? eventSales(data.weeks.totals) : [];
  const packages = data.products
    ? salesPoints([...data.products.rows.items, ...events], "product", t)
    : undefined;
  const eventHint = events.length
    ? t(($) => $.reports.eventHint, { amount: amount(data.weeks, "event_registrations") })
    : "";
  const weeksRead = reports[definitions.findIndex((item) => item.name === "weeks")]?.data;
  const basicSales = starter || (!!weeksRead && !weeksRead.filters.detail);

  const total = (key: "debt_minor" | "credit_minor" | "collections_minor") =>
    currentFinance
      ? (financeDirectoryTotal(currentFinance.totals, key, formatFinanceDirectoryAmount) ?? unknown)
      : unknown;
  const failures =
    interval.isError ||
    definitions.some((item, index) => item.enabled && reports[index]!.isError) ||
    (tab === "collections" && finance.isError && !memberCollections) ||
    (tab === "files" && (imports.isError || exports.isError || fileError)) ||
    !active;

  function pagination(name: string, next: string | null | undefined, busy: boolean) {
    const position = pages[name]?.index ?? 0;
    if (!next && position === 0) return null;
    const label = t(
      ($) =>
        $.reports.sourceNames[
          name as
            | "weeks"
            | "products"
            | "sessions"
            | "collections"
            | "balances"
            | "crm"
            | "exports"
            | "imports"
        ],
    );
    return (
      <ProfilePagination
        key={name}
        label={label}
        busy={busy || locked}
        previous={
          position
            ? {
                label: t(($) => $.reports.previousFor, { name: label }),
                onPress: () =>
                  setPages((values) => ({
                    ...values,
                    [name]: { cursors: values[name]!.cursors, index: position - 1 },
                  })),
              }
            : undefined
        }
        next={
          next
            ? {
                label: t(($) => $.reports.moreFor, { name: label }),
                onPress: () =>
                  setPages((values) => ({
                    ...values,
                    [name]: {
                      cursors: [
                        ...(values[name]?.cursors ?? [undefined]).slice(0, position + 1),
                        next,
                      ],
                      index: position + 1,
                    },
                  })),
              }
            : undefined
        }
      />
    );
  }
  const controls = (names: string[]) =>
    definitions.flatMap((item, index) =>
      names.includes(item.name)
        ? [pagination(item.name, data[item.name]?.rows.next_cursor, reports[index]!.isFetching)]
        : [],
    );
  async function refresh(kind?: "imports" | "exports") {
    const assertCurrent = capturePrivateReadback(queries);
    const nextAnchor = kind ? anchor : freshReportAnchor();
    const importFamily = ["report-import-directory", scope];
    const exportFamily = ["report-export-directory", scope];
    await invalidateCachedFamilies(
      queries,
      kind
        ? [kind === "imports" ? importFamily : exportFamily]
        : [reportKeys.views(scope), reportKeys.financeSummary(scope), exportFamily, importFamily],
    );
    assertCurrent();
    const firstPages = kind ? [kind] : tab === "files" ? (["imports", "exports"] as const) : [];
    await Promise.all(
      firstPages.map((item) =>
        item === "imports"
          ? queries.fetchQuery({
              queryKey: ["report-import-directory", scope, undefined],
              queryFn: () => readImportDirectory(scope),
              staleTime: 0,
              retry: false,
            })
          : queries.fetchQuery({
              queryKey: ["report-export-directory", scope, undefined],
              queryFn: () =>
                readTracking(scope, {
                  period: "all",
                  anchor: nextAnchor,
                  timezone: timezone!,
                  kind: "job",
                  query: "report_build_v1",
                }),
              staleTime: 0,
              retry: false,
            }),
      ),
    );
    assertCurrent();
    if (kind) setPages((current) => ({ ...current, [kind]: { index: 0, cursors: [undefined] } }));
    else {
      setPages({});
      setAnchor(nextAnchor);
    }
    setFileError(false);
  }
  async function file(id: string, action: NonNullable<ReportFileRow["action"]>) {
    if (locked) return;
    setFileError(false);
    setCheckedExport(undefined);
    try {
      if (action === "download") {
        const row = currentExports?.items.find((row) => row.id === id);
        const expires = row?.report_file?.expires_at ?? row?.expires_at;
        if (
          !row ||
          row.state !== "succeeded" ||
          row.report_file?.deleted_at ||
          (expires && Date.parse(expires) <= Date.parse(freshReportAnchor()))
        )
          throw Error("REPORT_FILE_UNAVAILABLE");
        saveDownload(await downloadReport(scope, id, uuidv7()), `report-${id}.csv`);
      } else if (action === "rows") {
        const row = currentImports?.items.find((row) => row.job_id === id);
        if (!row) throw Error("IMPORT_JOB_UNKNOWN");
        setImporting({ initial: row });
      } else {
        const assertCurrent = capturePrivateReadback(queries);
        const job = await readJob(scope, id);
        const refreshed = await exports.refetch({ throwOnError: true });
        assertCurrent();
        setCheckedExport({ state: job.state, plan_limit: job.plan_limit });
        if (action === "retry" && job.state === "failed") {
          const row = refreshed.data?.items.find((row) => row.id === id && row.state === "failed");
          if (row && (row.retry_mode == null || row.retry_mode === "report_export"))
            setRetryExport({ id, date: date(row.created_at) });
        }
      }
    } catch (error) {
      if (!accessLost(error)) setFileError(true);
    }
  }
  return (
    <>
      <ReportsView
        tab={tab}
        onTab={(value) => {
          setExportStarted(false);
          setTab(value);
          closeShortcut();
        }}
        range={range}
        onRange={(value) => {
          setRange(value);
          setPages({});
        }}
        from={dates.first}
        to={dates.last}
        days={days}
        today={dates.today}
        memberCollections={memberCollections}
        period={period}
        dateError={dateError}
        onDates={(a, b) => {
          setFrom(a);
          setTo(b);
          setPages({});
        }}
        breakdown={breakdown}
        onBreakdown={(value) => {
          setBreakdown(value);
          setPages({});
        }}
        onExport={() => {
          if (filters) setExporting(filters);
        }}
        onPeople={() =>
          void router.navigate({
            to: "/o/$orgId/c/$centerId/people",
            params: { orgId: scope.orgId, centerId: scope.centerId },
          })
        }
        onFile={(...args) => void file(...args)}
        locked={locked || !active}
        data={{
          summary: [
            {
              value: amount(data.weeks, ""),
              hint: t(($) => $.reports.revenueHint, { period }) + eventHint,
            },
            {
              value: data.products ? reportCount(data.products.totals, "gross_sales:") : unknown,
              hint: t(($) => $.reports.unit),
            },
            {
              value: proportion(data.sessions, "occupancy"),
              hint: data.sessions
                ? t(($) => $.reports.sessions, {
                    count:
                      data.sessions.totals.find((row) => row.group_key === "closed_attendance")
                        ?.basis_count ?? 0,
                  })
                : undefined,
            },
            {
              value: proportion(data.attendance, "attendance"),
              hint: t(($) => $.reports.closedHint),
            },
          ],
          collections: [
            { value: total("collections_minor"), hint: period },
            {
              value: total("debt_minor"),
              hint: currentFinance
                ? currentFinance.totals
                    .map(
                      (row) =>
                        (currentFinance.totals.length > 1 ? row.currency + " " : "") +
                        t(($) => $.reports.members, { count: row.debt_people }),
                    )
                    .join(" · ")
                : undefined,
            },
            { value: total("credit_minor"), hint: t(($) => $.reports.creditHint) },
            {
              value: currentFinance ? collectionRates(currentFinance.totals) || unknown : unknown,
              hint: t(($) => $.reports.rateHint),
            },
          ],
          instructors: [
            {
              value: amount(data.balances, "earning_accrual"),
              hint: earnings
                ? t(($) => $.reports.instructorCount, { count: earnings.length })
                : undefined,
            },
            { value: amount(data.balances, "instructor_paid"), hint: t(($) => $.reports.paidHint) },
            {
              value: amount(data.balances, "instructor_remaining"),
              hint: t(($) => $.reports.remainingHint),
            },
            {
              value: data.balances ? earningAverage(data.balances) : unknown,
              hint: t(($) => $.reports.columns.closedSessions),
            },
          ],
          weeks: data.weeks ? salesPoints(weeklySales(data.weeks), "week", t) : undefined,
          packages,
          packageSummary: data.products
            ? t(($) => $.reports.packageSummary, {
                number: reportCount(data.products.totals, "gross_sales:"),
                amount: amount(data.products, "gross_sales:"),
              }) + eventHint
            : unknown,
          lessons,
          earnings,
          breakdowns: {
            member: {
              description: t(($) =>
                memberCollections ? $.reports.memberCollections : $.reports.debtBreakdown,
              ),
              rows: memberCollections
                ? (data.collections?.rows.items.map((row) => ({
                    id: reportRowKey(row),
                    cells: [
                      row.display_name ?? unknown,
                      row.count ?? unknown,
                      row.currency && row.amount_minor != null
                        ? formatFinanceDirectoryAmount(row.amount_minor, row.currency)
                        : unknown,
                    ],
                  })) ?? [])
                : data.debtors && timezone
                  ? debtorRows(data.debtors, t, timezone)
                  : [],
            },
            instructor: {
              description: t(($) => $.reports.instructorBreakdown),
              rows: data.revenue ? revenueRows(data.revenue, t) : [],
            },
            package: {
              description: t(($) => $.reports.productBreakdown),
              rows:
                products?.map((row) => ({
                  id: row.id,
                  cells: [row.label, row.count ?? unknown, row.display],
                })) ?? [],
            },
          },
          funnel: funnel
            ? {
                rate: reportRatio(
                  funnel.cohort_count
                    ? Math.round((funnel.converted_count / funnel.cohort_count) * 10000)
                    : undefined,
                  t(($) => $.reports.noDenominator),
                ),
              }
            : conversion && {
                rate: reportRatio(
                  conversion.ratio_bps,
                  t(($) => $.reports.noDenominator),
                ),
              },
          funnelStages: funnel
            ? [
                {
                  id: "all",
                  label: t(($) => $.reports.newLeads),
                  value: funnel.cohort_count ? 100 : 0,
                  detail: t(($) => $.reports.peopleCount, { count: funnel.cohort_count }),
                },
                ...funnel.stages.map((row, index) => ({
                  id: "stage" + index,
                  label: row.stage_key
                    ? (stages.data?.get(row.stage_key) ??
                      t(($) => $.reports.stageNumber, { number: index + 1 }))
                    : t(($) => $.reports.crmNoStage),
                  detail: t(($) => $.reports.peopleCount, { count: row.count }),
                  value: funnel.cohort_count ? (100 * row.count) / funnel.cohort_count : 0,
                })),
                {
                  id: "converted",
                  label: t(($) => $.reports.convertedLeads),
                  value: funnel.cohort_count
                    ? (100 * funnel.converted_count) / funnel.cohort_count
                    : 0,
                  detail: t(($) => $.reports.peopleCount, { count: funnel.converted_count }),
                },
              ]
            : conversion
              ? [
                  {
                    id: "all",
                    label: t(($) => $.reports.newLeads),
                    value: 100,
                    detail: t(($) => $.reports.peopleCount, { count: conversion.basis_count ?? 0 }),
                  },
                  {
                    id: "converted",
                    label: t(($) => $.reports.convertedLeads),
                    value: (conversion.ratio_bps ?? 0) / 100,
                    detail: t(($) => $.reports.peopleCount, { count: conversion.count ?? 0 }),
                  },
                ]
              : undefined,
          funnelSources: funnel?.sources.map((row) => ({
            id: row.source,
            label: t(($) => $.reports.crmFunnelSourceNames[row.source]),
            count: row.count,
            converted: row.converted_count,
          })),
          funnelEmpty: data.crm ? t(($) => $.reports.empty) : unknown,
          exports: currentExports?.items.map((row) => {
            const meta = row.report_file;
            const expires = meta?.expires_at ?? row.expires_at;
            const ended = meta?.deleted_at
              ? t(($) => $.reports.fileDeleted)
              : row.state === "succeeded" &&
                  expires &&
                  Date.parse(expires) <= Date.parse(currentExports.as_of)
                ? t(($) => $.reports.fileExpired)
                : undefined;
            return {
              id: row.id,
              name: meta ? reportFileName(meta, t) : t(($) => $.reports.exportTitle),
              pending: ["running", "pending", "retry_wait"].includes(row.state),
              detail: [
                !isOwn(row) &&
                  auditLabels(t).actor(
                    row.actor_display ?? t(($) => $.audit.unknownActor),
                    row.actor_state,
                  ),
                meta?.interval ? reportFilePeriod(meta.interval, timezone!) : date(row.created_at),
                meta?.currency,
                meta?.filename === `report-${row.id}.csv` ? meta.filename : "CSV",
                meta?.ready_at
                  ? t(($) => $.reports.fileReadyAt, { date: date(meta.ready_at) })
                  : null,
                meta?.exported_rows != null && meta.skipped_rows != null
                  ? t(($) => $.reports.exportCounts, {
                      exported: meta.exported_rows,
                      skipped: meta.skipped_rows,
                    })
                  : null,
                meta?.deleted_at
                  ? t(($) => $.reports.fileDeletedAt, { date: date(meta.deleted_at) })
                  : expires && row.state === "succeeded"
                    ? t(($) => $.reports.expires, { date: date(expires) })
                    : null,
                row.state === "retry_wait" && row.next_attempt_at
                  ? t(($) => $.reports.exportNextAttempt, { date: date(row.next_attempt_at) })
                  : null,
              ]
                .filter(Boolean)
                .join(" · "),
              state: ended ?? jobState(row.state),
              action: !isOwn(row)
                ? undefined
                : row.state === "succeeded" && !ended
                  ? "download"
                  : "status",
              canRetry:
                (row.can_retry ?? isOwn(row)) &&
                row.state === "failed" &&
                (row.retry_mode == null || row.retry_mode === "report_export"),
              progress:
                row.progress_count !== null && row.total_count
                  ? (row.progress_count / row.total_count) * 100
                  : undefined,
            };
          }),
          imports: currentImports?.items.map((row) => ({
            id: row.job_id,
            name:
              row.kind === "students"
                ? t(($) => $.reports.studentImport)
                : t(($) => $.reports.crmImport),
            detail: `${date(row.created_at)} · ${t(($) => (row.phase === "apply" ? $.reports.applyPhase : $.reports.previewPhase))}`,
            state: jobState(row.state),
            action: "rows",
            pending: ["pending", "running", "retry_wait"].includes(row.state),
            progress: row.total_count ? (row.progress_count / row.total_count) * 100 : undefined,
          })),
        }}
        after={{
          collections:
            breakdown === "member" && memberCollections ? controls(["collections"]) : undefined,
          instructors: controls(["crm"]),
          files: (
            <>
              {pagination("exports", currentExports?.next_cursor, exports.isFetching)}
              {pagination("imports", currentImports?.next_cursor, imports.isFetching)}
            </>
          ),
        }}
        notice={
          <>
            {starter && (
              <p className="flex gap-2 text-[0.8125rem] text-muted-foreground">
                <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t(($) => $.reports.starterHint)}
              </p>
            )}
            {exportStarted && tab === "files" && active && !checkedExport && (
              <p role="status">{t(($) => $.reports.exportStarted)}</p>
            )}
            {failures && (
              <Alert variant="destructive">
                <AlertDescription>
                  {interval.isError
                    ? t(($) => $.reports.intervalInvalid)
                    : t(($) => $.reports.readFailed)}
                  <Button variant="outline" isDisabled={locked} onPress={() => void refresh()}>
                    {t(($) => $.reports.readAgain)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {shortcut === "import" && currentImports && !currentImports.limits && (
              <Alert>
                <AlertDescription>{t(($) => $.reports.noImportLimits)}</AlertDescription>
              </Alert>
            )}
            {tab === "files" && active && checkedExport && (
              <p role="status" className="text-sm text-muted-foreground">
                {t(($) => $.reports.exportChecked, {
                  state: t(($) => $.reports.jobStates[checkedExport.state]),
                })}
                {checkedExport.plan_limit && (
                  <>
                    {" "}
                    · <PlanLimitMessage limit={checkedExport.plan_limit} />
                  </>
                )}
              </p>
            )}
          </>
        }
      />
      {importReview && active && (
        <ReportImportEditor
          key={importReview.initial?.job_id ?? "new"}
          scope={scope}
          limits={currentImports?.limits ?? null}
          initial={importReview.initial}
          onClose={() => {
            if (locked) return;
            if (shortcut === "import") setTab("files");
            setImporting(undefined);
            closeShortcut();
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
          onSaved={() => refresh("imports")}
        />
      )}
      {exportReview && active && (
        <ReportExportEditor
          key={retryExport?.id ?? "export"}
          scope={scope}
          starter={starter}
          basicSales={basicSales}
          canReadDebtors={canReadDebtors}
          review={exportReview}
          onClose={() => {
            if (locked) return;
            setExporting(undefined);
            setRetryExport(undefined);
            closeShortcut();
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
          onSaved={async () => {
            await refresh("exports");
            setCheckedExport(undefined);
            setExportStarted(true);
            setTab("files");
            setExporting(undefined);
            setRetryExport(undefined);
            closeShortcut();
          }}
        />
      )}
    </>
  );
}
