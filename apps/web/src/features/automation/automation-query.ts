import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  hashKey,
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { JobState } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import type { ClientScope } from "../../lib/scoped-backend";
import type { useMemberCommand } from "../member-profile/use-member-command";
import type { readWorkspace } from "../workspace/workspace";
import { leadAssigneesQuery } from "../leads/leads-query";
import {
  readAutomationPreparations,
  readAutomations,
  segmentPageQuery,
  type AutomationRecord,
} from "./automation";
import {
  automationDiscoveryKey,
  readAutomationQueue,
  readAutomationRunPreview,
  readAutomationTemplates,
} from "./automation-discovery";
import {
  automationDirectorySummary,
  automationRowModel,
  type AutomationDirectorySummary,
  type AutomationCatalogStatus,
  type AutomationRowModel,
  type SegmentPageStatus,
} from "./automation-presentation";

/**
 * Key factory for the automation screen. These are the exact keys the existing
 * AutomationContent/AutomationEditor observers use, so one cache family serves both.
 * Source: https://tanstack.com/query/v5/docs/framework/react/guides/query-keys
 */
export const automationKeys = {
  all: (scope: ClientScope) =>
    ["automation", scope.accountId, scope.orgId, scope.centerId] as const,
  automations: (scope: ClientScope, cursor?: string) =>
    [...automationKeys.all(scope), "automations", cursor] as const,
  segments: (scope: ClientScope, cursor?: string) =>
    [...automationKeys.all(scope), "segments", cursor] as const,
  jobs: (scope: ClientScope, automationId: string, state: JobState | "all", cursor?: string) =>
    [...automationKeys.all(scope), "jobs", automationId, state, cursor] as const,
  segmentChoices: (scope: ClientScope) =>
    ["automation-segment-choices", scope.accountId, scope.orgId, scope.centerId] as const,
  discovery: automationDiscoveryKey,
  /** discovery:run_preview pages of one automation in the open center. */
  runPreview: (scope: ClientScope, automationId: string) =>
    [...automationDiscoveryKey(scope), "run-preview", automationId] as const,
  /** discovery:templates email template catalog. */
  templates: (scope: ClientScope) => [...automationDiscoveryKey(scope), "templates"] as const,
  /** settings_catalog_get_v1 center automation preparations (key AutomationEditor uses inline). */
  preparations: (scope: ClientScope) =>
    ["automation-preparations", scope.accountId, scope.orgId, scope.centerId] as const,
};

/**
 * One page of the scope job history (discovery:jobs). automationId "" means every automation of
 * the configuration scope, the same convention as the Son işler filter.
 */
export function automationQueueQuery(
  scope: ClientScope,
  filter: { automationId: string; state: JobState | "all" },
  cursor?: string,
  visited: readonly (string | undefined)[] = [cursor],
) {
  return queryOptions({
    queryKey: automationKeys.jobs(scope, filter.automationId, filter.state, cursor),
    queryFn: async (context) => {
      const page = await readAutomationQueue(
        scope,
        { automationId: filter.automationId || undefined, state: filter.state },
        cursor,
        context,
      );
      if (page.nextCursor && visited.includes(page.nextCursor))
        throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
      return page;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/**
 * Scope-wide retryable job count: automation_queue_summary.retry_available of the unfiltered
 * first jobs page.
 */
export function automationRetrySummaryQuery(scope: ClientScope) {
  return automationQueueQuery(scope, { automationId: "", state: "all" });
}

// The native jobs directory has no standalone filter. Scan continuations in its
// maximum supported batch without changing the ten-row history page size.
const legacyJobScanLimit = 200;

export function automationLegacyJobsQuery(
  scope: ClientScope,
  cursor?: string,
  visited: readonly (string | undefined)[] = [cursor],
) {
  return queryOptions({
    queryKey: [...automationKeys.all(scope), "legacy-jobs", cursor],
    queryFn: async ({ client, signal }) => {
      const seen = new Set(visited);
      async function findPage(start: string | undefined) {
        let current = start;
        for (;;) {
          signal.throwIfAborted();
          seen.add(current);
          const page = current
            ? await readAutomationQueue(
                scope,
                { state: "all" },
                current,
                { client, signal },
                legacyJobScanLimit,
              )
            : await client.fetchQuery({ ...automationRetrySummaryQuery(scope), staleTime: 0 });
          signal.throwIfAborted();
          const next = page.nextCursor;
          if (next && seen.has(next)) throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
          const items = page.items.filter((job) => !job.run_id);
          if (items.length || !next) return { items, cursor: current, next };
          current = next;
        }
      }
      const page = await findPage(cursor);
      // Only expose a continuation after locating another independently visible job.
      const continuation = page.next ? await findPage(page.next) : undefined;
      return {
        items: page.items,
        nextCursor: continuation?.items.length ? continuation.cursor : null,
      };
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/**
 * Manual run preview. staleTime 0 and gcTime 0 are deliberate, not blind: the summary carries the
 * preview_fingerprint run_now must repeat, so a cached preview is never a basis for a new run;
 * the dialog reads it fresh on every open and the cache drops it when the dialog closes.
 * Source: https://tanstack.com/query/v5/docs/framework/react/guides/caching
 */
export function automationRunPreviewQuery(scope: ClientScope, automationId: string) {
  return infiniteQueryOptions({
    queryKey: automationKeys.runPreview(scope, automationId),
    initialPageParam: undefined as string | undefined,
    queryFn: (context) => readAutomationRunPreview(scope, automationId, context.pageParam, context),
    getNextPageParam: (page, _pages, _last, pageParams) =>
      page.nextCursor && !pageParams.includes(page.nextCursor) ? page.nextCursor : undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** discovery:templates; the shared default freshness applies (content catalog changes rarely). */
export function automationTemplatesQuery(scope: ClientScope) {
  return queryOptions({
    queryKey: automationKeys.templates(scope),
    queryFn: (context) => readAutomationTemplates(scope, context),
    retry: false,
  });
}

/**
 * F-14e: the editor's preparation catalog query as shared options. Same key as the inline
 * AutomationEditor query; the reader never resolves to undefined (an omitted projection is []).
 */
export function automationPreparationsQuery(scope: ClientScope) {
  return queryOptions({
    queryKey: automationKeys.preparations(scope),
    queryFn: (context) => readAutomationPreparations(scope, context),
    retry: false,
  });
}

/** The CRM assignee catalog for followup assignees and manual run initiators (WF16). */
export const automationAssigneesQuery = leadAssigneesQuery;

/**
 * One native automation page. `visited` is the cursor chain already walked; a continuation
 * that loops back is rejected exactly like the existing inline query.
 * Source: https://tanstack.com/query/v5/docs/framework/react/guides/query-options
 */
export function automationPageQuery(
  scope: ClientScope,
  cursor: string | undefined,
  visited: readonly (string | undefined)[] = [cursor],
) {
  return queryOptions({
    queryKey: automationKeys.automations(scope, cursor),
    queryFn: async (context) => {
      const page = await readAutomations(scope, undefined, cursor, context);
      if (page.next_cursor && visited.includes(page.next_cursor))
        throw Error("AUTOMATION_CURSOR_UNAVAILABLE");
      return page;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
}

type Workspace = Awaited<ReturnType<typeof readWorkspace>>;
export type AutomationCenter = Workspace["centers"][number];

/**
 * Resolves the route center from the shared workspace projection (useWorkspaceQuery).
 * undefined: not resolved yet (or the shell owns a workspace error); null: the resolved
 * organization does not list this center as accessible, so no automation read starts.
 * `preservePending` keeps the last resolved center while a native write holds the screen.
 */
export function resolveAutomationCenter(
  workspace: { data: Workspace | undefined; isError: boolean },
  scope: ClientScope,
  preservePending = false,
): AutomationCenter | null | undefined {
  if (workspace.isError && !preservePending) return undefined;
  const data = workspace.data;
  if (!data || data.selected?.id !== scope.orgId) return undefined;
  return data.centers.find((row) => row.id === scope.centerId && row.accessible) ?? null;
}

/**
 * Mandatory readback after a confirmed automation write (toggle, editor save, job retry)
 * while the Otomasyonlar tab is visible: cancel in-flight reads of the affected families,
 * mark them stale with refetchType "none", then read the first automation page again.
 * The caller resets every cursor chain afterwards (useAutomationDirectory().resetPages()).
 * Failure propagates so the native command keeps its saved-unread recovery state.
 * Source: https://tanstack.com/query/v5/docs/framework/react/guides/invalidations-from-mutations
 */
export async function readbackAutomationDirectory(queries: QueryClient, scope: ClientScope) {
  const page = await invalidateAndReadFirstPage({
    queries,
    families: [
      automationKeys.all(scope),
      automationKeys.segmentChoices(scope),
      automationKeys.discovery(scope),
    ],
    firstPageKey: automationKeys.automations(scope),
    readFirstPage: () => readAutomations(scope),
  });
  // Every automation write can change retry_available (enable, retry, run, delete). A mounted
  // banner/pill observer is not refetched by refetchType "none", so its first page is read here;
  // an unobserved summary stays stale and is read on its next mount.
  const retry = queries
    .getQueryCache()
    .find({ queryKey: automationRetrySummaryQuery(scope).queryKey, exact: true });
  if (retry && retry.getObserversCount() > 0)
    await queries.fetchQuery({ ...automationRetrySummaryQuery(scope), staleTime: 0 });
  return page;
}

export type MemberCommandState = ReturnType<typeof useMemberCommand>["state"];

export type AutomationScreenState =
  | "loading"
  | "empty"
  | "error"
  | "forbidden"
  | "plan-denied"
  | "pending-write"
  | "saved-unread"
  | "success";

/**
 * Pure state machine. Write states win over read states because the visible rows are
 * locked while a native command or its readback is unresolved.
 */
export function automationScreenState(input: {
  center: { timezone: string } | null | undefined;
  status: "pending" | "error" | "success";
  error: unknown;
  itemCount: number | undefined;
  pageIndex: number;
  write?: MemberCommandState;
  /** Screen write lock; without a lifted command state it still means a pending write. */
  locked?: boolean;
}): AutomationScreenState {
  if (input.write && ["writing", "unknown", "pending"].includes(input.write))
    return "pending-write";
  if (input.write === "saved-unread") return "saved-unread";
  if (input.write === undefined && input.locked) return "pending-write";
  if (input.center === null) return "forbidden";
  if (input.status === "error") {
    const code = input.error instanceof BackendError ? input.error.code : undefined;
    if (code === "PLAN_FEATURE_UNAVAILABLE") return "plan-denied";
    if (code === "FORBIDDEN") return "forbidden";
    return "error";
  }
  if (!input.center || input.status === "pending") return "loading";
  return input.itemCount === 0 && input.pageIndex === 0 ? "empty" : "success";
}

/**
 * Tracks `state.isInvalidated` of one exact query without starting a read.
 * Observer results do not expose it, and `isStale` also flips after `staleTime`.
 * Source: https://tanstack.com/query/v5/docs/reference/QueryCache#querycachesubscribe
 */
function useQueryInvalidated(queryKey: readonly unknown[]) {
  const queries = useQueryClient();
  const hash = hashKey(queryKey);
  const subscribe = useCallback(
    (notify: () => void) =>
      queries.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === hash) notify();
      }),
    [queries, hash],
  );
  const snapshot = useCallback(
    () => queries.getQueryCache().get(hash)?.state.isInvalidated ?? false,
    [queries, hash],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

const catalogStatus = (query: {
  isError: boolean;
  data: unknown;
  isFetching: boolean;
}): AutomationCatalogStatus =>
  query.isError ? "error" : query.data ? "success" : query.isFetching ? "pending" : "idle";

export interface AutomationDirectory {
  state: AutomationScreenState;
  /** Visible rows; null whenever the read is not usable (loading, error, denial). */
  rows: AutomationRowModel[] | null;
  /** Native records of the visible page for edit/toggle lookups (clone before handing off). */
  records: AutomationRecord[] | undefined;
  find: (id: string) => AutomationRecord | undefined;
  summary: AutomationDirectorySummary;
  /** First page or first scope retry summary still being read: draw one loading block. */
  initialLoading: boolean;
  /** Only with an exact scope-wide retryable count (queue summary) above zero. */
  banner: { retryableJobs: number } | null;
  /** "<total> otomasyon, <enabled> açık": only for a single complete page. */
  footer: { total: number; enabled: number } | null;
  /** Tab pills; null hides the pill (count not exact or zero retryable jobs). */
  tabCounts: { automations: number | null; segments: number | null; jobs: number | null };
  /** `visible`: draw Önceki/Sonraki only when more than one native page exists. */
  pagination: {
    index: number;
    hasPrevious: boolean;
    hasNext: boolean;
    hasMultiplePages: boolean;
    visible: boolean;
  };
  isFetching: boolean;
  error: unknown;
  /** Error of the scope retry summary/name catalog reads: pass to accessLost like `error`. */
  auxiliaryErrors: unknown[];
  onPageChange: (direction: "previous" | "next") => void;
  /** Call after a confirmed write readback, as AutomationContent.refresh() does today. */
  resetPages: () => void;
  onRetry: () => void;
}

/**
 * Read model for the "Otomasyonlar" tab.
 * - Automations: the same key/queryFn as AutomationContent's inline query.
 * - Segment names and the Segmentler pill: the shared first `segmentPageQuery` page (same key
 *   as the Segmentler tab), read only while this tab is visible.
 * Source: https://tanstack.com/query/v5/docs/framework/react/guides/disabling-queries
 */
export function useAutomationDirectory(
  scope: ClientScope,
  options: {
    /** undefined: workspace not resolved yet; null: the center is not accessible. */
    center: { timezone: string } | null | undefined;
    /** The Otomasyonlar tab is the visible tab. */
    active: boolean;
    locked?: boolean;
    /** State of the open toggle/editor command (useMemberCommand().state), if any. */
    write?: MemberCommandState;
  },
): AutomationDirectory {
  const displayTimeZone = useDisplayTimeZone();
  const { center, active, locked = false, write } = options;
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const cursor = cursors[index];
  const enabled = !!center;
  const visitedCursors = cursors.slice(0, index + 1);
  const automations = useQuery({ ...automationPageQuery(scope, cursor, visitedCursors), enabled });
  const invalidated = useQueryInvalidated(automationKeys.automations(scope));
  const records = automations.isError ? undefined : automations.data?.items;
  const segmentSource = useQuery({ ...segmentPageQuery(scope), enabled: enabled && active });
  const segmentStatus: SegmentPageStatus = catalogStatus(segmentSource);
  // Scope-wide retryable count for the banner and the Son işler pill on every tab.
  const retrySource = useQuery({ ...automationRetrySummaryQuery(scope), enabled });
  const retryInvalidated = useQueryInvalidated(automationRetrySummaryQuery(scope).queryKey);
  // Name catalogs are read only while the tab shows a row that needs them.
  const needsTemplates = !!records?.some((record) => record.definition.action.channel === "email");
  const needsAssignees = !!records?.some((record) => !!record.definition.action.assigned_to);
  const templateSource = useQuery({
    ...automationTemplatesQuery(scope),
    enabled: enabled && active && needsTemplates,
  });
  const assigneeSource = useInfiniteQuery({
    ...automationAssigneesQuery(scope),
    enabled: enabled && active && needsAssignees,
  });

  // A write on another tab marks this page stale with refetchType "none"; validate the
  // first page once when the tab becomes visible again instead of showing stale jobs.
  const wasActive = useRef(active);
  const refetch = automations.refetch,
    refetchRetrySummary = retrySource.refetch;
  useEffect(() => {
    const activated = active && !wasActive.current;
    wasActive.current = active;
    if (!activated || !enabled || locked) return;
    if (invalidated && index === 0) void refetch();
    // The scope retry summary is invalidated by the same writes; read it again with the page.
    if (retryInvalidated) void refetchRetrySummary();
  }, [active, enabled, invalidated, retryInvalidated, index, locked, refetch, refetchRetrySummary]);

  const state = automationScreenState({
    center,
    status: automations.status,
    error: automations.error,
    itemCount: records?.length,
    pageIndex: index,
    write,
    locked,
  });
  const summary = automationDirectorySummary({
    page: automations.isError ? undefined : automations.data,
    pageIndex: index,
    invalidated: index === 0 && invalidated,
    segmentPage: segmentSource.data,
    segmentStatus,
    retry: {
      status: catalogStatus(retrySource),
      retryAvailable: retrySource.isError ? undefined : retrySource.data?.summary.retry_available,
      // OT-AP03: keep the last exact count while its own readback runs, so the banner and the
      // pill are not removed and announced again on every successful write.
      invalidated: retryInvalidated && !retrySource.isFetching,
    },
  });
  const timeZone = displayTimeZone ?? center?.timezone;
  const templateRows = templateSource.isError ? undefined : templateSource.data;
  const templateStatus = catalogStatus(templateSource);
  const assigneeRows = useMemo(
    () => assigneeSource.data?.pages.flatMap((page) => page.items),
    [assigneeSource.data],
  );
  const assigneeStatus = catalogStatus(assigneeSource);
  const rows = useMemo(
    () =>
      records && timeZone
        ? records.map((record) =>
            automationRowModel(record, segmentSource.data, segmentStatus, timeZone, {
              templates: { rows: templateRows, status: templateStatus },
              assignees: { rows: assigneeRows, status: assigneeStatus },
            }),
          )
        : null,
    [
      records,
      segmentSource.data,
      segmentStatus,
      timeZone,
      templateRows,
      templateStatus,
      assigneeRows,
      assigneeStatus,
    ],
  );
  const nextCursor = automations.isError ? undefined : automations.data?.next_cursor;
  const busy = locked || automations.isFetching;
  const onPageChange = useCallback(
    (direction: "previous" | "next") => {
      if (busy) return;
      if (direction === "previous") {
        if (index > 0) setIndex(index - 1);
        return;
      }
      if (nextCursor && !cursors.slice(0, index + 1).includes(nextCursor)) {
        setCursors([...cursors.slice(0, index + 1), nextCursor]);
        setIndex(index + 1);
      }
    },
    [busy, index, nextCursor, cursors],
  );
  const resetPages = useCallback(() => {
    setCursors([undefined]);
    setIndex(0);
  }, []);
  const refetchRetry = retrySource.refetch,
    retryFailed = retrySource.isError;
  const onRetry = useCallback(() => {
    if (locked) return;
    void refetch();
    if (retryFailed) void refetchRetry();
  }, [locked, refetch, retryFailed, refetchRetry]);
  const find = useCallback((id: string) => records?.find((record) => record.id === id), [records]);
  const retryError = retrySource.error,
    templateError = templateSource.error,
    assigneeError = assigneeSource.error;
  const auxiliaryErrors = useMemo(
    () => [retryError, templateError, assigneeError].filter((cause) => cause != null),
    [retryError, templateError, assigneeError],
  );
  const retryable = summary.retryableJobs;
  const usable = !(state === "error" || state === "forbidden" || state === "plan-denied");
  return {
    state,
    initialLoading: state === "loading" || (enabled && retrySource.isPending),
    rows: usable ? rows : null,
    records,
    find,
    summary,
    banner:
      usable && retryable.exact && retryable.value > 0 ? { retryableJobs: retryable.value } : null,
    footer:
      usable && summary.automations.exact && summary.enabledAutomations.exact
        ? { total: summary.automations.value, enabled: summary.enabledAutomations.value }
        : null,
    tabCounts: {
      automations: usable && summary.automations.exact ? summary.automations.value : null,
      segments: summary.segments.exact ? summary.segments.value : null,
      jobs: retryable.exact && retryable.value > 0 ? retryable.value : null,
    },
    pagination: {
      index,
      hasPrevious: index > 0,
      hasNext: !!nextCursor && !visitedCursors.includes(nextCursor),
      hasMultiplePages: summary.hasMultiplePages,
      visible: usable && summary.hasMultiplePages,
    },
    isFetching: automations.isFetching,
    error: automations.error,
    auxiliaryErrors,
    onPageChange,
    resetPages,
    onRetry,
  };
}
