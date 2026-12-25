import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { AutomationRunSummary, TrackingDirectoryItem } from "@ftksaas/api-contracts";
import {
  BackendError,
  isRepeatableRead,
  isTemporaryFailure,
  temporaryRetryDelay,
} from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { automationJobReason } from "../automation/automation-presentation";
import { recordEntry, type AuditResult } from "./audit-log";
import type { AuditRange } from "./audit-newest";
import {
  readNewestAudit,
  readNewestTracking,
  type AuditInput,
  type AuditOutcome,
  type AuditSearch,
  type OperationFilter,
} from "./audit-read";

const recordStep = 12;
const operationStep = 20;
const liveInterval = 10_000;
/** Bu süre içinde hiçbir alıcısı sonuçlanmayan çalışma saniyeler içinde bitmez; daha seyrek sorulur. */
const stalledAfter = 60 * 60_000;
const stalledInterval = 60_000;
/** Sekme değişiminde bu süreden yeni okunan listeler yeniden istenmez. */
export const tabRereadAfter = 30_000;
// Okuma sürerken liste değiştiyse kaynak imleci reddeder; okuma en baştan bir kez yinelenir.
const isChanged = (error: unknown) =>
  error instanceof BackendError && error.code === "VERSION_CONFLICT";
const options = {
  retry: (count: number, error: unknown) =>
    count < 1 && (isChanged(error) || isRepeatableRead(error)),
  retryDelay: (_count: number, error: unknown) => (isChanged(error) ? 0 : temporaryRetryDelay),
  refetchOnWindowFocus: false,
} as const;

/** Geçici bir kesinti, daha önce okunan listeyi ekrandan kaldırmaz; yetki reddi kaldırır. */
const isBlocked = (query: { isError: boolean; error: unknown; data: unknown }) =>
  query.isError && (!query.data || !isTemporaryFailure(query.error));

const isRunning = (row: TrackingDirectoryItem) => row.automation_run?.state === "in_progress";
const isOld = ({ created_at }: { created_at: string }) =>
  Date.now() - Date.parse(created_at) > stalledAfter;
/** Saatler veya günler süren işler: silme, teslim yanıtı bekleyen gönderim, hiç ilerlemeyen çalışma. */
function isStalled(row: TrackingDirectoryItem) {
  const { automation_run: run, notification_dispatch: dispatch } = row;
  if (run)
    return (
      run.state === "in_progress" &&
      run.succeeded_count + run.failed_count + run.cancelled_count === 0 &&
      isOld(run)
    );
  if (dispatch) return dispatch.state === "running" && isOld(row);
  return (
    (row.kind === "account_deletion" || row.kind === "organization_deletion") &&
    (row.state === "running" || row.state === "withdrawal_period")
  );
}
/** Süren iş varken listenin yeniden okunma aralığı; iş yoksa liste kendiliğinden okunmaz. */
export function refreshInterval(rows: TrackingDirectoryItem[], counted: number) {
  const running = Math.max(counted, rows.filter(isRunning).length);
  if (!running) return false;
  return rows.filter(isStalled).length < running ? liveInterval : stalledInterval;
}

function useReveal(resetKey: string, step: number) {
  const [state, setState] = useState({ key: resetKey, shown: step });
  const shown = state.key === resetKey ? state.shown : step;
  return { shown, more: () => setState({ key: resetKey, shown: shown + step }) };
}

/** Bir listenin sayfaları: en yeniden eskiye, kalan aralıkla sürer. */
function rangePages(data: { pages: { items: TrackingDirectoryItem[] }[] } | undefined) {
  return data?.pages.flatMap((page) => page.items) ?? [];
}
/**
 * Kaynağa sorulan sonuç. Başlatılıp sonradan başarısız olan iş kaynakta kesinleşmiş kayıttır;
 * "Başarısız" süzgeci bu yüzden tüm sonuçları okuyup ekranda ayırır.
 */
export const sourceOutcome = (result: AuditResult | ""): AuditOutcome =>
  result === "denied" ? "rejected" : result === "recorded" ? "recorded" : "all";

/** Denetim kaydı: merkezin kayıtları, denemeleri, kişilerin güvenlik olayları ve otomasyon çalışmaları tek listeden. */
export function useAuditRecords(
  scope: ClientScope,
  input: AuditInput,
  result: AuditResult | "",
  enabled: boolean,
) {
  const reveal = useReveal(JSON.stringify([scope, input, result]), recordStep);
  const request: AuditInput = { ...input, outcome: sourceOutcome(result) };
  const source = useInfiniteQuery({
    queryKey: ["audit-directory", scope, request],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) => readNewestAudit(scope, request, context.pageParam, context),
    getNextPageParam: (last) => last.rest,
    enabled,
    staleTime: tabRereadAfter,
    ...options,
  });
  const failed = isBlocked(source);
  const items =
    failed || !source.data
      ? undefined
      : source.data.pages
          .flatMap((page) => page.items.map(recordEntry))
          .filter((entry) => !result || entry.result === result);
  const loaded = items?.length ?? 0;
  const more = source.hasNextPage;
  // Kaynağın sayısı, yalnız ekranda ayrıca elenmeyen sonuçlarda listenin toplamıdır.
  const sourceTotal = source.data?.pages[0]?.first.total_count;
  const counted = !result || result === "denied";
  return {
    isError: failed,
    isOutdated: !failed && source.isError,
    isPending: !failed && source.isPending,
    isFetching: source.isFetching,
    retention: source.data?.pages[0]?.first.retention,
    visible: items?.slice(0, reveal.shown),
    total: !items ? undefined : !more ? loaded : counted ? sourceTotal : undefined,
    /** Dışa aktarmanın aynı istekle içereceği kayıt sayısı. */
    exported: failed ? undefined : sourceTotal,
    hasMore: loaded > reveal.shown || more,
    showMore: () => {
      if (more && loaded < reveal.shown + recordStep) void source.fetchNextPage();
      reveal.more();
    },
  };
}

export const isPartialImport = (row: TrackingDirectoryItem) =>
  row.import_result?.outcome === "partial";
/** Dosyası hazırlanamayan ya da satırlarının tümü aktarılamayan içe aktarma, dosyayla yeniden başlatılır. */
export const isImportRestart = (row: TrackingDirectoryItem) =>
  row.operation === "import_rows_process_v1" &&
  (row.state === "failed" || row.import_result?.outcome === "not_applied" || isPartialImport(row));
export const isRetryable = (row: TrackingDirectoryItem) =>
  (row.state === "failed" && row.retry_mode === "report_export") || isImportRestart(row);
/** Kendi dosyası burada indirilen dışa aktarmalar; raporların dosyası Raporlar sayfasındadır. */
export const isDirectExport = (row: TrackingDirectoryItem) =>
  row.kind === "audit_export" || row.kind === "organization_export";

export const trackingKey = (scope: ClientScope) => ["tracking-directory", scope] as const;

/** Başkasının önizlemesi onun adına uygulanmaz. Kaynak bu alanı vermiyorsa satır kişinindir. */
export const isOwn = (row: TrackingDirectoryItem) => row.own !== false;

/** İşlemler listesi: başlatıldıktan sonra kendi başına süren merkez işleri, bitenleriyle, en yeniden eskiye. */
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
    queryFn: (context) => readNewestTracking(scope, "tracked", context.pageParam, context),
    getNextPageParam: (last) => last.rest,
    enabled,
    refetchInterval: ({ state }) => {
      const page = state.data?.pages.length === 1 ? state.data.pages[0] : undefined;
      return visible && !state.error && page
        ? refreshInterval(page.items, page.first.summary.running)
        : false;
    },
    ...options,
  });
  const directoryFailed = isBlocked(tracking);
  const summary = directoryFailed ? undefined : tracking.data?.pages[0]?.first.summary;
  // Kart sayıları aramadan ve süzgeçten etkilenmesin diye daraltılmış liste ayrı okunur.
  const isNarrowed = !!filter || !!search;
  const narrowed = useInfiniteQuery({
    queryKey: [...trackingKey(scope), "narrowed", filter, search],
    initialPageParam: undefined as AuditRange | undefined,
    queryFn: (context) =>
      readNewestTracking(scope, "tracked", context.pageParam, context, search, filter),
    getNextPageParam: (last) => last.rest,
    enabled: enabled && visible && isNarrowed,
    refetchInterval: ({ state }) => {
      const page = state.data?.pages.length === 1 ? state.data.pages[0] : undefined;
      return filter === "running" && !state.error && page
        ? refreshInterval(page.items, page.items.length)
        : false;
    },
    ...options,
  });
  const paged = isNarrowed ? narrowed : tracking;
  const failed = directoryFailed || (isNarrowed && isBlocked(narrowed));
  const rows = failed || !paged.data ? undefined : rangePages(paged.data);
  return {
    isError: failed,
    isOutdated: !failed && (tracking.isError || (isNarrowed && narrowed.isError)),
    isFetching: tracking.isFetching || narrowed.isFetching,
    items: rows?.slice(0, reveal.shown),
    isPending: tracking.isPending || (!failed && isNarrowed && narrowed.isPending),
    hasMore: !!rows && (rows.length > reveal.shown || paged.hasNextPage),
    showMore: () => {
      if (rows && rows.length < reveal.shown + operationStep && paged.hasNextPage)
        void paged.fetchNextPage();
      reveal.more();
    },
    counts: summary?.cards,
    asOf: tracking.data?.pages[0]?.first.as_of,
  };
}

export type RunReason = Exclude<ReturnType<typeof automationJobReason>, "unknown">;

/** Nedenlerin tümü biliniyorsa yazılır; bilinmeyen neden kalanları bütünün nedeni gibi gösterir. */
export function runReasons(run: AutomationRunSummary): RunReason[] {
  const reasons = [
    ...new Set((run.failure_reasons ?? []).map(({ code }) => automationJobReason(code))),
  ];
  const known = reasons.filter((reason) => reason !== "unknown");
  return known.length === reasons.length ? known : [];
}
