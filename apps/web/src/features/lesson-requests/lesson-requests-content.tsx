import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { offersAction } from "../workspace/workspace";
import { invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import type { LessonRequestView } from "@ftksaas/api-contracts";

import { LessonRequestsView, type RequestRow, type RequestFilter } from "./lesson-requests-view";
import { LessonRequestEditor } from "./lesson-request-editor";
import { readLessonRequests } from "./lesson-requests-read";
import { lessonRequestDateFormat } from "./lesson-request-presentation";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";

export function LessonRequestsContent({
  scope,
  onLockChange,
  preservePending = false,
  requestId,
}: {
  scope: ClientScope;
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
  requestId?: string;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const [filter, setFilter] = useState<RequestFilter>(requestId ? "all" : "pending");
  const [focusedRequest, setFocusedRequest] = useState(requestId);
  const [locked, setLocked] = useState(false);
  // The selected snapshot outlives list refreshes, including unknown writer outcomes.
  const [selected, setSelected] = useState<{ detail: LessonRequestView; row: RequestRow }>();
  const prefix = ["lesson-requests", scope.accountId, scope.orgId, scope.centerId];
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    (!workspace.isError || preservePending) && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const query = useQuery({
    queryKey: [...prefix, filter, cursors[pageIndex], focusedRequest],
    queryFn: async (readContext) => {
      const result = await readLessonRequests(
        scope,
        cursors[pageIndex],
        filter,
        focusedRequest,
        readContext,
      );
      if (result.next_cursor && cursors.slice(0, pageIndex + 1).includes(result.next_cursor))
        throw new Error("LESSON_REQUEST_PAGE_UNAVAILABLE");
      return result;
    },
    enabled: Boolean(center),
    retry: false,
  });
  const accessLost = useCallback(
    (error: unknown) => {
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        queries.removeQueries({ queryKey: ["lesson-requests", scope.accountId] });
        queries.removeQueries({ queryKey: ["lesson-request-editor", scope.accountId] });
        void router.invalidate();
        return true;
      }
      return false;
    },
    [queries, router, scope.accountId],
  );
  useEffect(() => {
    if (query.error) accessLost(query.error);
  }, [query.error, accessLost]);
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const unknown = t(($) => $.lessonRequests.unknown);
  const format = center ? lessonRequestDateFormat(displayTimeZone ?? center.timezone) : undefined;
  const rows: RequestRow[] | null =
    !query.isError && query.data && format
      ? query.data.items.map(({ detail, person, instructor }) => {
          const rights = person?.member_summary?.rights;
          const name = person?.display_name ?? unknown;
          const start = new Date(detail.requested_start);
          const end = new Date(start.getTime() + detail.duration_minutes * 60_000);
          return {
            id: detail.id,
            name,
            initials: person
              ? name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0])
                  .join("")
              : "?",
            rights:
              rights?.status === "available"
                ? t(($) => $.lessonRequests.rightsSummary, {
                    credits: rights.available_credits,
                    packages: rights.available_timed_packages ?? unknown,
                  })
                : rights
                  ? t(($) => $.lessonRequests.visibility[rights.status])
                  : unknown,
            requested: format.requestedDay(start),
            interval: format.interval(start, end),
            instructor:
              instructor?.display_name ??
              (detail.preferred_instructor_id ? unknown : t(($) => $.lessonRequests.noPreference)),
            created: format.createdDay(new Date(detail.created_at)),
            state: detail.state,
            alternativeAccepted:
              detail.state === "alternative_offered" &&
              detail.alternatives.some((alternative) => alternative.state === "accepted"),
          };
        })
      : null;
  function summaryCount(key: "pending" | "alternative_offered" | "approved" | "rejected") {
    return !query.isError && query.data
      ? new Intl.NumberFormat("tr-TR").format(query.data.summary[key])
      : null;
  }
  return (
    <>
      <LessonRequestsView
        filter={filter}
        onFilter={(value) => {
          if (locked || (value === filter && !focusedRequest)) return;
          setFocusedRequest(undefined);
          setFilter(value);
          setCursors([undefined]);
          setPageIndex(0);
        }}
        filtersAvailable
        counts={{
          pending: summaryCount("pending"),
          alternative_offered: summaryCount("alternative_offered"),
          approved: summaryCount("approved"),
          rejected: summaryCount("rejected"),
        }}
        rows={rows}
        loading={!!center && query.isPending}
        locked={locked}
        onOpen={(id) => {
          if (locked) return;
          const item = query.data?.items.find((row) => row.detail.id === id);
          const row = rows?.find((row) => row.id === id);
          if (item && row) setSelected({ detail: item.detail, row });
        }}
        notice={
          (query.isError || !center) && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.lessonRequests.sourceError)}</AlertDescription>
              <Button
                variant="outline"
                isDisabled={locked || query.isFetching}
                onPress={() => {
                  void query.refetch();
                }}
              >
                {t(($) => $.lessonRequests.reload)}
              </Button>
            </Alert>
          )
        }
        pagination={
          (pageIndex > 0 || query.data?.next_cursor) && (
            <Pagination aria-label={t(($) => $.lessonRequests.title)} className="mx-0 w-auto">
              <PaginationContent>
                <PaginationItem>
                  <PaginationPrevious
                    asButton
                    text={false}
                    size="icon-sm"
                    aria-label={t(($) => $.lessonRequests.previous)}
                    isDisabled={locked || query.isFetching || pageIndex === 0}
                    onPress={() => setPageIndex((value) => value - 1)}
                  />
                </PaginationItem>
                <PaginationItem>
                  <PaginationNext
                    asButton
                    text={false}
                    size="icon-sm"
                    aria-label={t(($) => $.lessonRequests.next)}
                    isDisabled={
                      locked || query.isFetching || query.isError || !query.data?.next_cursor
                    }
                    onPress={() => {
                      const next = query.data?.next_cursor;
                      if (!next || cursors.includes(next)) return;
                      setCursors((values) => [...values.slice(0, pageIndex + 1), next]);
                      setPageIndex((value) => value + 1);
                    }}
                  />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )
        }
      />
      {selected && center && (
        <LessonRequestEditor
          key={selected.detail.id}
          scope={scope}
          initial={selected.detail}
          row={selected.row}
          timezone={center.timezone}
          canResolveRequests={offersAction(workspace.data, scope.centerId, "request.resolve")}
          canCreateSession={
            offersAction(workspace.data, scope.centerId, "schedule.manage") ||
            offersAction(workspace.data, scope.centerId, "event.manage")
          }
          onClose={() => {
            if (!locked) setSelected(undefined);
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
          onRefresh={async () => {
            await invalidateAndReadFirstPage({
              queries,
              families: [prefix],
              firstPageKey: [...prefix, filter, undefined, focusedRequest],
              readFirstPage: () => readLessonRequests(scope, undefined, filter, focusedRequest),
            });
            setCursors([undefined]);
            setPageIndex(0);
          }}
        />
      )}
    </>
  );
}
