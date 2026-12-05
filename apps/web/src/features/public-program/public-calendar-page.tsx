import { useMemo, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { infiniteQueryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getTemporal } from "../../lib/temporal";
import { PublicShell } from "./public-shell";
import { PublicUnavailableView } from "./public-unavailable-view";
import { PublicCalendarView } from "./public-calendar-view";
import { PublicApplicationPage } from "./public-application-page";
import {
  combinePublicProgramRows,
  publicCalendarIntervalAt,
  readPublicProgramPage,
} from "./public-calendar-read";

const route = getRouteApi("/public/$slug/calendar");
export function PublicCalendarRoutePage() {
  const { slug } = route.useParams();
  const { center_id } = route.useSearch();
  return <PublicCalendarPage key={`${slug}:${center_id ?? ""}`} slug={slug} centerId={center_id} />;
}

export function PublicCalendarPage({ slug, centerId }: { slug: string; centerId?: string }) {
  const [openedAt] = useState(Date.now);
  const [disciplineId, setDisciplineId] = useState("");
  const temporal = useQuery({
    queryKey: ["public-calendar-temporal"],
    queryFn: getTemporal,
    staleTime: Infinity,
    retry: false,
  });
  const interval = useMemo(
    () => temporal.data && publicCalendarIntervalAt(temporal.data, openedAt),
    [openedAt, temporal.data],
  );
  const programOptions = (discipline: string) =>
    infiniteQueryOptions({
      queryKey: ["public-calendar", slug, centerId, interval, discipline],
      enabled: !!interval,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam, signal }) =>
        readPublicProgramPage(
          temporal.data!,
          {
            slug,
            centerId,
            disciplineId: discipline || undefined,
            interval: interval!,
            cursor: pageParam,
          },
          signal,
        ),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
      refetchOnWindowFocus: false,
    });
  const all = useInfiniteQuery(programOptions(""));
  const filtered = useInfiniteQuery({
    ...programOptions(disciplineId),
    enabled: !!interval && !!disciplineId,
  });
  const program = disciplineId ? filtered : all;
  const combine = (pages: NonNullable<typeof all.data>["pages"] | undefined) => {
    if (!temporal.data || !pages) return {};
    try {
      return { data: combinePublicProgramRows(temporal.data, pages) };
    } catch (error) {
      return { error };
    }
  };
  const allProgram = combine(all.data?.pages);
  const presentation = disciplineId ? combine(filtered.data?.pages) : allProgram;
  const allLatest = all.data?.pages.at(-1);
  const latest = program.data?.pages.at(-1) ?? allLatest;
  const profile =
    program.isError && latest?.publicationState === "unavailable" ? undefined : latest?.profile;
  const publicPath = `/public/${encodeURIComponent(slug)}`;
  const suffix = centerId ? `?${new URLSearchParams({ center_id: centerId })}` : "";
  const calendarHref = `${publicPath}/calendar${suffix}`;
  const applyHref =
    latest?.publicationState === "available" &&
    latest.applicationState === "open" &&
    !program.isRefetchError &&
    (!program.isError || !!program.data)
      ? `${publicPath}/apply${suffix}`
      : undefined;
  // The lesson filter uses its own cursor chain. Events keep the unfiltered publication scope.
  const events =
    allLatest?.publicationState === "available" &&
    latest?.publicationState === "available" &&
    !all.isRefetchError
      ? (allProgram.data?.rows ?? []).filter((row) => row.kind === "event")
      : [];
  const rows = (presentation.data?.rows ?? []).filter((row) => row.kind === "lesson");
  const timezones = new Set([...rows, ...events].map(({ timezone }) => timezone));
  const timezone = timezones.size === 1 ? [...timezones][0] : undefined;
  const disciplines = [...(allLatest?.disciplines ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name, "tr"),
  );
  const unavailable = !program.isError && latest?.publicationState === "unavailable";
  return (
    <PublicShell
      heading={profile}
      calendarHref={calendarHref}
      calendarCurrent={!unavailable}
      applyHref={unavailable ? `${publicPath}/apply${suffix}` : applyHref}
    >
      {unavailable ? (
        <PublicUnavailableView email={profile?.email} />
      ) : (
        <PublicCalendarView
          rows={rows}
          events={events}
          address={profile?.address}
          timezone={timezone}
          disciplines={disciplines}
          selected={disciplineId}
          onSelect={setDisciplineId}
          applyHref={applyHref}
          renderEventApplication={
            centerId
              ? (event) => (
                  <PublicApplicationPage
                    slug={slug}
                    centerId={centerId}
                    eventId={event.id}
                    inline
                  />
                )
              : undefined
          }
          applicationUnavailable={!program.isError && latest?.applicationState === "unavailable"}
          loading={temporal.isPending || (program.isPending && !temporal.isError)}
          error={
            temporal.isError ||
            (program.isError && (!program.data || latest?.publicationState === "unavailable")) ||
            Boolean(presentation.error)
          }
          onRetry={() => {
            if (temporal.isError) void temporal.refetch();
            else void program.refetch();
          }}
          hasNext={program.hasNextPage}
          onNext={() => {
            void program.fetchNextPage();
          }}
          loadingNext={program.isFetchingNextPage}
          nextError={program.isFetchNextPageError}
          refreshError={program.isRefetchError && !program.isFetchNextPageError}
        />
      )}
    </PublicShell>
  );
}
