import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { formatMinorAmount } from "../../lib/money";
import { hasWorkspaceManagementScope, offersAction } from "../workspace/workspace";
import { EventsView, type EventRow, type EventFilter } from "@/components/events-view";
import { EventEditor } from "./event-editor";
import { readEventsPage } from "./events-read";
import { studioRoomsQuery } from "../studio/studio-rooms-query";

// WF15 uses a finite, half-open interval even for the unfiltered directory.
const directoryInterval = {
  starts_at: "0001-01-01T00:00:00Z",
  ends_at: "9999-12-31T23:59:59.999999Z",
};

export function EventsContent({
  scope,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState<EventFilter>("all"),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [pageIndex, setPageIndex] = useState(0),
    [locked, setLocked] = useState(false),
    [selected, setSelected] = useState<string | null | undefined>();
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    (!workspace.isError || preservePending) && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const canReadSummary =
    !workspace.isError && hasWorkspaceManagementScope(workspace.data, scope.centerId);
  const canPrepare = offersAction(workspace.data, scope.centerId, "event.manage"),
    canDecide = offersAction(workspace.data, scope.centerId, "event.close"),
    canReadRooms = canPrepare || offersAction(workspace.data, scope.centerId, "schedule.manage");
  const prefix = ["events", scope.accountId, scope.orgId, scope.centerId];
  const query = search.trim();
  const directoryKey = [...prefix, directoryInterval];
  const visitedCursors = cursors.slice(0, pageIndex + 1);
  const showIndependentTotals = !!center && canReadSummary && !!query;
  const totals = useQuery({
    queryKey: [...directoryKey, "", "all", true, undefined],
    enabled: showIndependentTotals,
    queryFn: ({ signal, client }) =>
      readEventsPage(
        scope,
        directoryInterval,
        undefined,
        { status: "all", includeSummary: true },
        signal,
        { client, signal },
      ),
    retry: false,
  });
  const program = useQuery({
    queryKey: [...directoryKey, query, filter, canReadSummary, cursors[pageIndex]],
    enabled: !!center && !workspace.isError,
    queryFn: async ({ signal, client }) => {
      const page = await readEventsPage(
        scope,
        directoryInterval,
        cursors[pageIndex],
        {
          query,
          status: filter,
          includeSummary: canReadSummary,
        },
        signal,
        { client, signal },
      );
      if (page.next_cursor && visitedCursors.includes(page.next_cursor))
        throw new Error("EVENT_PAGE_UNAVAILABLE");
      return page;
    },
    retry: false,
  });
  const eventRows =
    center && !workspace.isError && !program.isError ? program.data?.items : undefined;
  const needsRooms =
    canReadRooms && eventRows?.some((row) => row.venue.kind === "internal" && !!row.venue.room_id);
  const rooms = useQuery({
    ...studioRoomsQuery(scope),
    enabled: Boolean(center && !workspace.isError && needsRooms),
  });
  const accessLost = useCallback(
    (cause: unknown) => {
      if (
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(cause.code)) ||
        (cause instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(cause.message))
      ) {
        queries.removeQueries({ queryKey: ["events", scope.accountId] });
        queries.removeQueries({ queryKey: ["event-edit", scope.accountId] });
        void router.invalidate();
        return true;
      }
      return false;
    },
    [queries, router, scope.accountId],
  );
  const totalsError = showIndependentTotals ? totals.error : null;
  useEffect(() => {
    for (const error of [workspace.error, program.error, totalsError, rooms.error])
      if (error) accessLost(error);
  }, [workspace.error, program.error, totalsError, rooms.error, accessLost]);
  const usableRooms = rooms.isError ? undefined : rooms.data;
  const rows = useMemo(
    () =>
      eventRows?.map((row): EventRow => {
        const start = new Date(row.interval.starts_at),
          end = new Date(row.interval.ends_at);
        const time = displayDateTime("tr-TR", {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone: row.timezone,
        });
        const day = displayDateTime("tr-TR", {
          day: "numeric",
          month: "short",
          timeZone: row.timezone,
          year: "numeric",
        });
        const weekday = new Intl.DateTimeFormat("tr-TR", {
          weekday: "short",
          timeZone: row.timezone,
        });
        const practice = !row.terms_pending && row.terms.package_usage === "eligibility_only";
        return {
          id: row.id,
          name: row.name,
          kind: practice ? t(($) => $.events.editor.practice) : t(($) => $.events.editor.workshop),
          day: `${weekday.format(start)} ${day.format(start)}`,
          time: `${time.format(start)} - ${time.format(end)}`,
          venue:
            row.venue.kind === "external"
              ? t(($) => $.events.externalVenue)
              : (usableRooms?.find((room) => room.active && room.id === row.venue.room_id)?.name ??
                t(($) => $.events.unknown)),
          registrations: `${row.active_registration_count === undefined ? "—" : row.active_registration_count.toLocaleString("tr-TR")} / ${"kind" in row.capacity ? t(($) => $.events.unlimited) : row.capacity.maximum.toLocaleString("tr-TR")}`,
          fee: row.terms_pending
            ? t(($) => $.events.termsPending)
            : practice
              ? t(($) => $.events.freePractice)
              : formatMinorAmount(row.terms.fee_minor, row.terms.currency, {
                  trimZeroFraction: true,
                }),
          state: row.state,
        };
      }) ?? null,
    [displayDateTime, eventRows, t, usableRooms],
  );
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const filteredSummary = eventRows ? program.data?.summary : undefined;
  const summary = showIndependentTotals
    ? totalsError
      ? undefined
      : totals.data?.summary
    : filteredSummary;
  const eventCount = filteredSummary
    ? filter === "all"
      ? filteredSummary.published +
        filteredSummary.draft +
        filteredSummary.occurred +
        filteredSummary.cancelled
      : filteredSummary[filter]
    : pageIndex === 0 && !program.data?.next_cursor
      ? eventRows?.length
      : undefined;
  const pending = summary?.pending_payments ?? [];
  const onlyPayment = pending.length === 1 ? pending[0] : undefined;
  const sourceError =
    workspace.isError || program.isError || totalsError || (needsRooms && rooms.isError);
  const next = program.isError ? undefined : program.data?.next_cursor;
  const creationPlanBlocked =
    program.error instanceof BackendError && program.error.code === "PLAN_FEATURE_UNAVAILABLE";
  return (
    <>
      <EventsView
        rows={rows}
        query={search}
        onQuery={(value) => {
          if (!locked) {
            setSearch(value);
            setCursors([undefined]);
            setPageIndex(0);
          }
        }}
        filter={filter}
        onFilter={(value) => {
          if (!locked) {
            setFilter(value);
            setCursors([undefined]);
            setPageIndex(0);
          }
        }}
        eventCount={eventCount}
        summary={{
          published: summary?.published.toLocaleString("tr-TR") ?? null,
          draft: summary?.draft.toLocaleString("tr-TR") ?? null,
          registrations: summary?.published_active_registrations.toLocaleString("tr-TR") ?? null,
          unpaid: onlyPayment
            ? formatMinorAmount(onlyPayment.remaining_minor, onlyPayment.currency, {
                trimZeroFraction: true,
              })
            : summary
              ? pending.length
                ? pending
                    .map(
                      (row) =>
                        `${formatMinorAmount(row.remaining_minor, row.currency)} · ${t(($) => $.events.pendingCount, { count: row.registration_count })}`,
                    )
                    .join(" / ")
                : summary.unresolved_payment_registrations > 0
                  ? t(($) => $.events.paymentSummaryIncomplete)
                  : t(($) => $.events.noPendingPayments)
              : null,
          unpaidHint: onlyPayment
            ? t(($) => $.events.pendingCount, { count: onlyPayment.registration_count })
            : t(($) => $.events.metricHints.unpaid),
        }}
        locked={locked}
        offersAdd={canPrepare}
        onAdd={
          center && canPrepare && !creationPlanBlocked
            ? () => {
                if (!locked) setSelected(null);
              }
            : undefined
        }
        onOpen={(id) => {
          if (!locked)
            void router.navigate({
              to: "/o/$orgId/c/$centerId/events/$eventId",
              params: { orgId: scope.orgId, centerId: scope.centerId, eventId: id },
            });
        }}
        summaryUnavailable={!!eventRows && !canReadSummary}
        unresolvedPayments={summary?.unresolved_payment_registrations ?? 0}
        fetching={program.isFetching || (showIndependentTotals && totals.isFetching)}
        onRetry={
          sourceError
            ? () => {
                if (workspace.isError) void workspace.refetch();
                if (program.isError) void program.refetch();
                if (totalsError) void totals.refetch();
                if (rooms.isError) void rooms.refetch();
              }
            : undefined
        }
        onPrevious={pageIndex > 0 ? () => setPageIndex((value) => value - 1) : undefined}
        onNext={
          next && !visitedCursors.includes(next)
            ? () => {
                setCursors((values) => [...values.slice(0, pageIndex + 1), next]);
                setPageIndex((value) => value + 1);
              }
            : undefined
        }
      />
      {selected !== undefined && center && (
        <EventEditor
          key={selected ?? "new"}
          scope={scope}
          target={selected}
          timezone={center.timezone}
          canSetTerms={canDecide}
          onClose={() => {
            if (!locked) setSelected(undefined);
          }}
          onLockChange={lock}
          onAccessLost={accessLost}
          onSaved={async () => {
            await invalidateAndReadFirstPage({
              queries,
              families: [prefix],
              firstPageKey: [...directoryKey, query, filter, canReadSummary, undefined],
              readFirstPage: () =>
                readEventsPage(scope, directoryInterval, undefined, {
                  query,
                  status: filter,
                  includeSummary: canReadSummary,
                }),
            });
            if (showIndependentTotals) await totals.refetch();
            setCursors([undefined]);
            setPageIndex(0);
          }}
        />
      )}
    </>
  );
}
