import type { UseQueryResult } from "@tanstack/react-query";
import type { StudioImpact } from "@ftksaas/api-contracts";
import { useTranslation } from "react-i18next";
import { FactList } from "../../components/fact-list";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { closureImpactRows } from "./closure";

/** Sessions and events a closure or leave touches; events are listed but never cancelled by it. */
export function ClosureImpact({
  impact,
  timezone,
  summary = false,
}: {
  impact: UseQueryResult<StudioImpact>;
  timezone?: string;
  /** Totals only, for the form; its confirmation lists the rows. */
  summary?: boolean;
}) {
  const { t } = useTranslation();
  const { data } = impact;
  if (impact.isFetching || impact.isError || !data)
    return (
      <div aria-live="polite">
        <FactList
          facts={[
            impact.isError && !impact.isFetching
              ? {
                  label: t(($) => $.studio.affectedSessions),
                  value: "",
                  onRetry: () => void impact.refetch(),
                }
              : {
                  label: impact.isFetching
                    ? t(($) => $.studio.loading)
                    : t(($) => $.studio.impactPending),
                  value: "",
                },
          ]}
        />
      </div>
    );
  const time = createDisplayDateTimeFormat({
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const sessions = summary ? [] : data.sessions;
  const events = summary ? [] : (data.events?.slice(0, closureImpactRows) ?? []);
  const eventsTotal = data.events_total ?? data.events?.length ?? 0;
  const moreSessions = data.total - sessions.length;
  return (
    <div aria-live="polite">
      <FactList
        facts={[
          {
            label: t(($) => $.studio.closureImpactSummary, {
              sessions: data.total,
              reservations: data.reservations,
            }),
            value: "",
          },
          ...sessions.map((session) => ({
            id: session.session_id,
            label: time.format(new Date(session.starts_at)),
            value: t(($) => $.studio.peopleCount, { count: session.reservations }),
            quiet: true,
          })),
          ...(sessions.length && moreSessions > 0
            ? [{ label: t(($) => $.studio.moreSessions, { count: moreSessions }), value: "" }]
            : []),
          ...(eventsTotal
            ? [
                {
                  label: t(($) => $.studio.closureEvents, { count: eventsTotal }),
                  value: "",
                  detail: t(($) => $.studio.closureEventsKept),
                },
              ]
            : []),
          ...events.map((event) => ({
            id: event.event_id,
            label: event.name,
            value: time.format(new Date(event.starts_at)),
            quiet: true,
          })),
          ...(events.length && eventsTotal > events.length
            ? [
                {
                  label: t(($) => $.studio.moreEvents, { count: eventsTotal - events.length }),
                  value: "",
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
