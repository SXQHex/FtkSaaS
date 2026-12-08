import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  hashKey,
  queryOptions,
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
import { readAutomations, segmentPageQuery, type AutomationRecord } from "./automation";
import { automationDiscoveryKey } from "./automation-discovery";
import {
  automationDirectorySummary,
  automationRowModel,
  type AutomationDirectorySummary,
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
};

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
export function readbackAutomationDirectory(queries: QueryClient, scope: ClientScope) {
  return invalidateAndReadFirstPage({
    queries,
    families: [
      automationKeys.all(scope),
      automationKeys.segmentChoices(scope),
      automationKeys.discovery(scope),
    ],
    firstPageKey: automationKeys.automations(scope),
    readFirstPage: () => readAutomations(scope),
  });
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
 * Tracks `state.isInvalidated` of the first automation page without starting a read.
 * Observer results do not expose it, and `isStale` also flips after `staleTime`.
 * Source: https://tanstack.com/query/v5/docs/reference/QueryCache#querycachesubscribe
 */
function useFirstPageInvalidated(accountId: string, orgId: string, centerId: string) {
  const queries = useQueryClient();
  const subscribe = useCallback(
    (notify: () => void) => {
      const hash = hashKey(automationKeys.automations({ accountId, orgId, centerId }));
      return queries.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === hash) notify();
      });
    },
    [queries, accountId, orgId, centerId],
  );
  const snapshot = useCallback(
    () =>
      queries.getQueryState(automationKeys.automations({ accountId, orgId, centerId }))
        ?.isInvalidated ?? false,
    [queries, accountId, orgId, centerId],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export interface AutomationDirectory {
  state: AutomationScreenState;
  /** Visible rows; null whenever the read is not usable (loading, error, denial). */
  rows: AutomationRowModel[] | null;
  /** Native records of the visible page for edit/toggle lookups (clone before handing off). */
  records: AutomationRecord[] | undefined;
  find: (id: string) => AutomationRecord | undefined;
  summary: AutomationDirectorySummary;
  /** Only with an exact retryable count above zero. */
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
  const { center, active, locked = false, write } = options;
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const cursor = cursors[index];
  const enabled = !!center;
  const automations = useQuery({ ...automationPageQuery(scope, cursor, cursors), enabled });
  const invalidated = useFirstPageInvalidated(scope.accountId, scope.orgId, scope.centerId);
  const records = automations.isError ? undefined : automations.data?.items;
  const segmentSource = useQuery({ ...segmentPageQuery(scope), enabled: enabled && active });
  const segmentStatus: SegmentPageStatus = segmentSource.isError
    ? "error"
    : segmentSource.data
      ? "success"
      : segmentSource.isFetching
        ? "pending"
        : "idle";

  // A write on another tab marks this page stale with refetchType "none"; validate the
  // first page once when the tab becomes visible again instead of showing stale jobs.
  const wasActive = useRef(active);
  const refetch = automations.refetch;
  useEffect(() => {
    const activated = active && !wasActive.current;
    wasActive.current = active;
    if (activated && enabled && invalidated && index === 0 && !locked) void refetch();
  }, [active, enabled, invalidated, index, locked, refetch]);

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
  });
  const timeZone = center?.timezone;
  const rows = useMemo(
    () =>
      records && timeZone
        ? records.map((record) =>
            automationRowModel(record, segmentSource.data, segmentStatus, timeZone),
          )
        : null,
    [records, segmentSource.data, segmentStatus, timeZone],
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
      if (nextCursor && !cursors.includes(nextCursor)) {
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
  const onRetry = useCallback(() => {
    if (!locked) void refetch();
  }, [locked, refetch]);
  const find = useCallback((id: string) => records?.find((record) => record.id === id), [records]);
  const retryable = summary.retryableJobs;
  const usable = !(state === "error" || state === "forbidden" || state === "plan-denied");
  return {
    state,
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
      jobs: usable && retryable.exact && retryable.value > 0 ? retryable.value : null,
    },
    pagination: {
      index,
      hasPrevious: index > 0,
      hasNext: !!nextCursor && !cursors.includes(nextCursor),
      hasMultiplePages: summary.hasMultiplePages,
      visible: usable && summary.hasMultiplePages,
    },
    isFetching: automations.isFetching,
    error: automations.error,
    onPageChange,
    resetPages,
    onRetry,
  };
}
