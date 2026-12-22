import { useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import type {
  AuditView,
  AutomationRunSummary,
  TrackingDirectoryItem,
} from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { automationAt } from "../automation/automation";
import { readAutomationQueue } from "../automation/automation-discovery";
import { automationJobReason } from "../automation/automation-presentation";
import {
  accountModule,
  automationModule,
  inRange,
  readOwnSecurity,
  recordEntry,
  runEntries,
  type AuditEntry,
  type AuditResult,
} from "./audit-log";
import { mergeNewest, type AuditRange } from "./audit-newest";
import {
  auditInterval,
  countRuns,
  countUnstartedImports,
  readFilteredTracking,
  readNewestAudit,
  readNewestTracking,
  readOperationRecords,
  type AuditInput,
  type AuditSearch,
  type OperationFilter,
} from "./audit-read";

const recordStep = 12;
const operationStep = 20;
const liveInterval = 10_000;
/** Sekme değişiminde bu süreden yeni okunan listeler yeniden istenmez. */
export const tabRereadAfter = 30_000;
const isCode = (error: unknown, codes: string[]) =>
  error instanceof BackendError && codes.includes(error.code);
// Okuma sürerken liste değiştiyse kaynak imleci reddeder; okuma en baştan bir kez yinelenir.
const retry = (count: number, error: unknown) => count < 1 && isCode(error, ["VERSION_CONFLICT"]);
const options = { retry, retryDelay: 0, refetchOnWindowFocus: false } as const;

/** Geçici bir kesinti, daha önce okunan listeyi ekrandan kaldırmaz; yetki reddi kaldırır. */
const isBlocked = (query: { isError: boolean; error: unknown; data: unknown }) =>
  query.isError && (!query.data || !isCode(query.error, ["SERVICE_UNAVAILABLE"]));

function useReveal(resetKey: string, step: number) {
  const [state, setState] = useState({ key: resetKey, shown: step });
  const shown = state.key === resetKey ? state.shown : step;
  return { shown, more: () => setState({ key: resetKey, shown: shown + step }) };
}

/** Bir listenin sayfaları: en yeniden eskiye, kalan aralıkla sürer. */
function rangePages(data: { pages: { items: TrackingDirectoryItem[] }[] } | undefined) {
  return data?.pages.flatMap((page) => page.items) ?? [];
}
const runsOf = (rows: TrackingDirectoryItem[]) =>
  rows.flatMap((row) => (row.automation_run ? [row.automation_run] : []));

/** Denetim kaydına giren otomasyon çalışmaları, kayıtlarla aynı dönemden. */
export function useAuditRuns(scope: ClientScope, input: AuditInput, enabled: boolean) {
  const query = useInfiniteQuery({
    queryKey: [
      ...trackingKey(scope),
      "runs",
      input.period,
      input.period === "all" ? "" : input.anchor,
      input.timezone,
    ],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: async (context) =>
      readNewestTracking(
        scope,
        "automation_run",
        context.pageParam ?? (await auditInterval(input)),
        context,
      ),
    getNextPageParam: (last) => last.rest,
    enabled: enabled && (!input.module || input.module === automationModule),
    staleTime: tabRereadAfter,
    ...options,
  });
  return { ...query, rows: query.isError ? [] : runsOf(rangePages(query.data)) };
}

/** Denetim kaydı: merkezin kayıtları ve denemeleri, biten çalışmalar ve kişinin kendi hesap kayıtları. */
export function useAuditRecords(
  scope: ClientScope,
  input: AuditInput,
  result: AuditResult | "",
  runs: ReturnType<typeof useAuditRuns>,
  matches: (entry: AuditEntry) => boolean,
  enabled: boolean,
) {
  const reveal = useReveal(JSON.stringify([scope, input, result]), recordStep);
  const center = input.module !== accountModule;
  const outcome =
    result === "denied"
      ? ("rejected" as const)
      : result === "recorded"
        ? ("recorded" as const)
        : ("all" as const);
  const request: AuditInput = { ...input, outcome };
  const source = useInfiniteQuery({
    queryKey: ["audit-directory", scope, request],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) => readNewestAudit(scope, request, context.pageParam, context),
    getNextPageParam: (last) => last.rest,
    enabled: enabled && center,
    staleTime: tabRereadAfter,
    ...options,
  });
  const interval = useQuery({
    queryKey: ["audit-interval", input.period, input.anchor, input.timezone],
    queryFn: async () => ({ range: await auditInterval(input) }),
    enabled,
    ...options,
  });
  const own = useQuery({
    queryKey: ["audit-own-security", scope.accountId],
    queryFn: ({ signal }) => readOwnSecurity(signal),
    enabled: enabled && (!input.module || input.module === accountModule),
    staleTime: tabRereadAfter,
    ...options,
  });
  const range = interval.data?.range;
  const withRuns = !runs.isError && (!input.module || input.module === automationModule);
  const failed = isBlocked(source) || interval.isError;
  const isPending =
    interval.isPending ||
    (center ? source.isPending : own.isPending) ||
    (!input.module && own.isPending) ||
    (withRuns && runs.isPending);
  const wanted = (entry: AuditEntry) => !result || entry.result === result;
  const ownRows = !own.isError && (!input.module || !center) ? (own.data ?? []) : [];
  const extra = [...runEntries(withRuns ? runs.rows : []), ...ownRows].filter(
    (row) => inRange(row, range) && matches(row) && wanted(row),
  );
  const moreRuns = withRuns && runs.hasNextPage;
  const merged =
    failed || isPending
      ? undefined
      : mergeNewest(
          {
            items: center
              ? (source.data?.pages.flatMap((page) => page.items.map(recordEntry)) ?? [])
              : [],
            more: center && source.hasNextPage,
          },
          { items: extra, more: moreRuns },
        );
  const items = merged?.items.filter(wanted);
  const loaded = items?.length ?? 0;
  const more = !!merged && (merged.fetchLeft || merged.fetchRight);
  // Kaynağın sayısı, yalnız ekranda ayrıca elenmeyen sonuçlarda listenin toplamıdır.
  const counted = !result || result === "denied";
  const sourceTotal = center ? source.data?.pages[0]?.first.total_count : 0;
  return {
    isError: failed,
    isOutdated: !failed && source.isError,
    isPending: !failed && isPending,
    isFetching: source.isFetching || interval.isFetching || own.isFetching || runs.isFetching,
    ownFailed: own.isError && !failed,
    retention: source.data?.pages[0]?.first.retention,
    visible: items?.slice(0, reveal.shown),
    total: !items
      ? undefined
      : !more
        ? loaded
        : counted && !moreRuns && sourceTotal !== undefined
          ? sourceTotal + extra.length
          : undefined,
    hasMore: loaded > reveal.shown || more,
    showMore: () => {
      if (merged && loaded < reveal.shown + recordStep) {
        if (merged.fetchLeft) void source.fetchNextPage();
        if (merged.fetchRight) void runs.fetchNextPage();
      }
      reveal.more();
    },
  };
}

export type AuditOperation =
  | { source: "tracking"; created_at: string; row: TrackingDirectoryItem }
  | { source: "run"; created_at: string; row: AutomationRunSummary; canRetry?: boolean };

export const isPartialImport = (row: TrackingDirectoryItem) =>
  row.import_result?.outcome === "partial";
/** Dosyası hazırlanamayan ya da satırlarının tümü aktarılamayan içe aktarma, dosyayla yeniden başlatılır. */
export const isImportRestart = (row: TrackingDirectoryItem) =>
  row.operation === "import_rows_process_v1" &&
  (row.state === "failed" || row.import_result?.outcome === "not_applied" || isPartialImport(row));
export const isRetryable = (row: TrackingDirectoryItem) =>
  (row.state === "failed" && row.retry_mode === "report_export") || isImportRestart(row);

export const trackingKey = (scope: ClientScope) => ["tracking-directory", scope] as const;
export const auditRunsKey = (scope: ClientScope) =>
  ["automation", scope.accountId, scope.orgId, scope.centerId, "audit-runs"] as const;

/** Başkasının işi görünür, fakat onun adına yürütülmez. Kaynak bu alanları vermiyorsa satır kişinindir. */
export const isOwn = (row: TrackingDirectoryItem) => row.own !== false;

/** İşlemler listesi: kişinin görme yetkisi olan bütün merkez işlemleri, en yeniden eskiye. */
export function useAuditOperations(
  scope: ClientScope,
  enabled: boolean,
  visible: boolean,
  filter: OperationFilter | undefined,
  search?: AuditSearch,
) {
  const reveal = useReveal(JSON.stringify([scope, filter, search]), operationStep);
  const tracking = useInfiniteQuery({
    queryKey: [...trackingKey(scope), "list"],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) => readNewestTracking(scope, "all", context.pageParam, context),
    getNextPageParam: (last) => last.rest,
    enabled,
    refetchInterval: ({ state }) => {
      const page = state.data?.pages.length === 1 ? state.data.pages[0] : undefined;
      return visible &&
        !state.error &&
        page &&
        (page.first.summary.running > 0 ||
          page.items.some((row) => row.automation_run?.state === "in_progress"))
        ? liveInterval
        : false;
    },
    ...options,
  });
  const directoryFailed = isBlocked(tracking);
  const summary = directoryFailed ? undefined : tracking.data?.pages[0]?.first.summary;
  const hasRuns = !!summary?.automation_runs;
  // Kaynağın çalışıyor ve tamamlandı sayıları otomasyon çalışmalarını içermez.
  const [running, succeeded] = useQueries({
    queries: (["in_progress", "succeeded"] as const).map((state) => ({
      queryKey: [...trackingKey(scope), "run-count", state],
      queryFn: (context: AccountReadContext) => countRuns(scope, state, context),
      enabled: enabled && visible && hasRuns,
      ...options,
    })),
  });
  const imports = useQuery({
    queryKey: [...trackingKey(scope), "unstarted-imports"],
    queryFn: (context) => countUnstartedImports(scope, context),
    enabled,
    ...options,
  });
  // Kart sayıları aramadan etkilenmesin diye arama ayrı okunur.
  const searched = useInfiniteQuery({
    queryKey: [...trackingKey(scope), "search", search],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) => readNewestTracking(scope, "all", context.pageParam, context, search),
    getNextPageParam: (last) => last.rest,
    enabled: enabled && visible && !!search && !filter,
    ...options,
  });
  const filtered = useQuery({
    queryKey: [...trackingKey(scope), "filtered", filter, hasRuns, search],
    queryFn: async (context) => {
      const rows = filter
        ? await readFilteredTracking(scope, filter, hasRuns, context, search)
        : [];
      return filter === "attention"
        ? rows.filter((row) => row.kind !== "job" || isRetryable(row))
        : rows;
    },
    enabled: enabled && visible && !!filter && !!summary,
    refetchInterval: ({ state }) =>
      filter === "running" && !state.error && state.data?.length ? liveInterval : false,
    ...options,
  });
  const paged = search ? searched : tracking;
  const narrowed = filter ? filtered : search ? searched : undefined;
  const failed = directoryFailed || (!!narrowed && isBlocked(narrowed));
  const loaded = filter ? filtered.data : paged.data && rangePages(paged.data);
  const rows = failed ? undefined : loaded;
  const items = rows?.map((row): AuditOperation =>
    row.automation_run
      ? {
          source: "run",
          created_at: row.created_at,
          row: row.automation_run,
          canRetry: row.can_retry,
        }
      : { source: "tracking", created_at: row.created_at, row },
  );
  const add = (left: number | undefined, right: number | undefined, more = false) =>
    left === undefined || right === undefined ? undefined : { count: left + right, more };
  const runCount = (query: typeof running) =>
    !hasRuns ? 0 : query && !query.isError ? query.data : undefined;
  return {
    isError: failed,
    isOutdated: !failed && (tracking.isError || !!narrowed?.isError),
    isFetching: tracking.isFetching || filtered.isFetching || searched.isFetching,
    runs: runsOf(rows ?? []),
    items: items?.slice(0, reveal.shown),
    isPending: tracking.isPending || (!failed && !!narrowed?.isPending),
    hasMore: !!items && (items.length > reveal.shown || (!filter && paged.hasNextPage)),
    showMore: () => {
      if (!filter && items && items.length < reveal.shown + operationStep && paged.hasNextPage)
        void paged.fetchNextPage();
      reveal.more();
    },
    counts: {
      attention: add(
        summary?.needs_attention?.total,
        imports.isError ? undefined : imports.data?.count,
        imports.data?.more,
      ),
      running: add(summary?.running, runCount(running)),
      retry: add(summary?.retry, 0),
      completed: add(summary?.completed, runCount(succeeded)),
    },
  };
}

/** Tamamlanan işlemlerin denetim kayıtları, listenin her bölümü için tek okumada. */
export function useOperationRecords(scope: ClientScope, rows: TrackingDirectoryItem[]) {
  const operations = rows.filter((row) => row.kind === "operation");
  const parts = Array.from({ length: Math.ceil(operations.length / operationStep) }, (_, index) =>
    operations.slice(index * operationStep, (index + 1) * operationStep),
  );
  return useQueries({
    queries: parts.map((part) => ({
      queryKey: ["audit-subject", scope, "operation-records", part.map(({ id }) => id)],
      queryFn: (context: AccountReadContext) => readOperationRecords(scope, part, context),
      staleTime: 60_000,
      // Yeni bir işlem listeyi kaydırınca okunmuş adlar ekrandan düşmez.
      placeholderData: keepPreviousData<Map<string, AuditView>>,
      ...options,
    })),
    // Kayıtları okuyamayan kişi için satır, işlemin kendi adıyla kalır.
    combine: (results) =>
      new Map(results.flatMap((result) => (result.isError ? [] : [...(result.data ?? [])]))),
  });
}

export type RunReason = Exclude<ReturnType<typeof automationJobReason>, "unknown">;

/** Çalışmanın türü otomasyon tanımından, başarısızlık nedeni kişi satırlarından okunur. */
export function useRunFacts(scope: ClientScope, rows: AutomationRunSummary[]) {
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
