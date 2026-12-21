import { useState } from "react";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import type { TrackingDirectoryItem } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { automationAt } from "../automation/automation";
import {
  readAutomationQueue,
  readAutomationRuns,
  type AutomationRunRow,
} from "../automation/automation-discovery";
import { automationJobReason } from "../automation/automation-presentation";
import { mergeNewest, type AuditRange } from "./audit-newest";
import {
  readNewestAudit,
  readNewestTracking,
  readTrackingJobs,
  type AuditInput,
} from "./audit-read";

const recordStep = 12;
const operationStep = 20;
const liveInterval = 10_000;
const isCode = (error: unknown, codes: string[]) =>
  error instanceof BackendError && codes.includes(error.code);
// Okuma sürerken liste değiştiyse kaynak imleci reddeder; okuma en baştan bir kez yinelenir.
const retry = (count: number, error: unknown) => count < 1 && isCode(error, ["VERSION_CONFLICT"]);
const options = { retry, retryDelay: 0, refetchOnWindowFocus: false } as const;

function useReveal(resetKey: string, step: number) {
  const [state, setState] = useState({ key: resetKey, shown: step });
  const shown = state.key === resetKey ? state.shown : step;
  return { shown, more: () => setState({ key: resetKey, shown: shown + step }) };
}

export function useAuditRecords(scope: ClientScope, input: AuditInput, enabled: boolean) {
  const reveal = useReveal(JSON.stringify([scope, input]), recordStep);
  const source = useInfiniteQuery({
    queryKey: ["audit-directory", scope, input],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) => readNewestAudit(scope, input, context.pageParam, context),
    getNextPageParam: (last) => last.rest,
    enabled,
    ...options,
  });
  const items = source.isError ? undefined : source.data?.pages.flatMap((page) => page.items);
  const loaded = items?.length ?? 0;
  return {
    source,
    items,
    visible: items?.slice(0, reveal.shown),
    // Toplam yalnız dönemin bütün kayıtları okunduysa bilinir.
    total: items && !source.hasNextPage ? loaded : undefined,
    hasMore: loaded > reveal.shown || source.hasNextPage,
    showMore: () => {
      if (source.hasNextPage && loaded < reveal.shown + recordStep) void source.fetchNextPage();
      reveal.more();
    },
  };
}

export type AuditOperation =
  | { source: "tracking"; created_at: string; row: TrackingDirectoryItem }
  | { source: "run"; created_at: string; row: AutomationRunRow };

export const isPartialImport = (row: TrackingDirectoryItem) =>
  row.import_result?.outcome === "partial";
export const isRetryable = (row: TrackingDirectoryItem) =>
  row.state === "failed" && row.retry_mode === "report_export";

export const trackingKey = (scope: ClientScope) => ["tracking-directory", scope] as const;
export const auditRunsKey = (scope: ClientScope) =>
  ["automation", scope.accountId, scope.orgId, scope.centerId, "audit-runs"] as const;

const attentionStates = ["partial", "failed", "in_progress"] as const;

/** İşlemler listesi: kaynağın kendi işlemleri ile otomasyon çalışmaları, en yeniden eskiye. */
export function useAuditOperations(scope: ClientScope, enabled: boolean, visible: boolean) {
  const reveal = useReveal(JSON.stringify(scope), operationStep);
  const tracking = useInfiniteQuery({
    queryKey: [...trackingKey(scope), "list"],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) => readNewestTracking(scope, context.pageParam, context),
    getNextPageParam: (last) => last.rest,
    enabled,
    refetchInterval: ({ state }) =>
      visible &&
      !state.error &&
      state.data?.pages.length === 1 &&
      (state.data.pages[0]?.first.summary.running ?? 0) > 0
        ? liveInterval
        : false,
    ...options,
  });
  // Kaynağın dikkat sayısı yalnız geçerli önizlemelerdir; kısmi ve yeniden başlatılabilir işler eklenir.
  const jobs = useQuery({
    queryKey: [...trackingKey(scope), "jobs"],
    queryFn: (context) => readTrackingJobs(scope, context),
    enabled,
    ...options,
  });
  const runs = useInfiniteQuery({
    queryKey: [...auditRunsKey(scope), "list"],
    initialPageParam: undefined as string | undefined,
    queryFn: (context) => readAutomationRuns(scope, { state: "all" }, context.pageParam, context),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    refetchInterval: ({ state }) =>
      visible &&
      !state.error &&
      state.data?.pages.length === 1 &&
      state.data.pages[0]?.items.some((row) => row.state === "in_progress")
        ? liveInterval
        : false,
    ...options,
  });
  const openRuns = useQueries({
    queries: attentionStates.map((state) => ({
      queryKey: [...auditRunsKey(scope), state],
      queryFn: (context: AccountReadContext) =>
        readAutomationRuns(scope, { state }, undefined, context),
      // Çalışma yoksa durum okumaları da boştur.
      enabled: enabled && !!runs.data?.pages[0]?.items.length,
      ...options,
    })),
  });
  // Otomasyon planda veya yetkide yoksa bu satırlar da yoktur; bu bir okuma hatası değildir.
  const runsHidden = isCode(runs.error, ["FORBIDDEN", "NOT_FOUND", "PLAN_FEATURE_UNAVAILABLE"]);
  const runItems = runs.isError ? [] : (runs.data?.pages.flatMap((page) => page.items) ?? []);
  const trackingItems = tracking.isError
    ? undefined
    : tracking.data?.pages.flatMap((page) => page.items);
  const merged =
    trackingItems &&
    mergeNewest(
      {
        items: trackingItems.map((row): AuditOperation => ({
          source: "tracking",
          created_at: row.created_at,
          row,
        })),
        more: tracking.hasNextPage,
      },
      {
        items: runItems.map((row): AuditOperation => ({
          source: "run",
          created_at: row.created_at,
          row,
        })),
        more: !runs.isError && runs.hasNextPage,
      },
    );
  const summary = trackingItems && tracking.data?.pages[0]?.first.summary;
  const [partial, failed, running] = openRuns.map((query) =>
    query.isError ? undefined : query.data,
  );
  const runCounts =
    runs.isError || !runItems.length
      ? { attention: 0, running: 0, completed: 0 }
      : {
          attention:
            partial && failed
              ? partial.items.length +
                failed.items.filter((row) => row.retry_available_count > 0).length
              : undefined,
          running: running?.items.length,
          completed: runItems.filter((row) => row.state === "succeeded").length,
        };
  const add = (left: number | undefined, right: number | undefined, more = false) =>
    left === undefined || right === undefined ? undefined : { count: left + right, more };
  const hasMore =
    !!merged && (merged.items.length > reveal.shown || merged.fetchLeft || merged.fetchRight);
  return {
    tracking,
    runs,
    runsFailed: (runs.isError && !runsHidden) || openRuns.some((query) => query.isError),
    items: merged?.items.slice(0, reveal.shown),
    isPending: tracking.isPending || runs.isPending,
    isFetchingMore: tracking.isFetchingNextPage || runs.isFetchingNextPage,
    hasMore,
    showMore: () => {
      if (merged && merged.items.length < reveal.shown + operationStep) {
        if (merged.fetchLeft) void tracking.fetchNextPage();
        if (merged.fetchRight) void runs.fetchNextPage();
      }
      reveal.more();
    },
    counts: {
      attention: add(
        summary && jobs.data && !jobs.isError
          ? summary.attention +
              jobs.data.filter((row) => isPartialImport(row) || isRetryable(row)).length
          : undefined,
        runCounts.attention,
        !!(partial?.nextCursor || failed?.nextCursor),
      ),
      running: add(summary?.running, runCounts.running, !!running?.nextCursor),
      retry: add(summary?.retry, 0),
      completed: add(summary?.completed, runCounts.completed, !runs.isError && runs.hasNextPage),
    },
  };
}

/** Çalışmanın türü otomasyon tanımından, başarısızlık nedeni kişi satırlarından okunur. */
export function useRunFacts(scope: ClientScope, rows: AutomationRunRow[]) {
  const automations = [...new Set(rows.map((row) => row.automation_id))];
  const kinds = useQueries({
    queries: automations.map((id) => ({
      queryKey: [...auditRunsKey(scope), "definition", id],
      queryFn: () => automationAt(scope, id),
      staleTime: 60_000,
      ...options,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, index) =>
          result.data && !result.isError
            ? [[automations[index]!, result.data.definition.action.kind] as const]
            : [],
        ),
      ),
  });
  const failing = rows.filter((row) => row.failed_count > 0);
  const reasons = useQueries({
    queries: failing.map((row) => ({
      queryKey: [...auditRunsKey(scope), "reason", row.run_id, row.failed_count],
      queryFn: async (context: AccountReadContext) => {
        const page = await readAutomationQueue(
          scope,
          { runId: row.run_id, state: "failed" },
          undefined,
          context,
          100,
        );
        const codes = new Set(page.items.map((job) => automationJobReason(job.safe_error_code)));
        const [reason] = codes;
        // Tek neden bütün başarısız satırlar için geçerliyse yazılır.
        return !page.nextCursor && codes.size === 1 && reason !== "unknown" ? reason : null;
      },
      staleTime: 60_000,
      ...options,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, index) =>
          result.data && !result.isError ? [[failing[index]!.run_id, result.data] as const] : [],
        ),
      ),
  });
  return { kinds, reasons };
}
