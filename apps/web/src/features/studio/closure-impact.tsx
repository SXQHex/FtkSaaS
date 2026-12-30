import type { UseQueryResult } from "@tanstack/react-query";
import type { StudioImpact } from "@ftksaas/api-contracts";
import { useTranslation } from "react-i18next";
import { FactList } from "../../components/fact-list";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";

/** Sessions and events a closure or leave touches; events are listed but never cancelled by it. */
export function ClosureImpact({
  impact,
  timezone,
  summary = false,
}: {
  impact: UseQueryResult<StudioImpact, unknown>;
  timezone?: string;
  /** Totals only, for the form; its confirmation lists the rows. */
  summary?: boolean;
}) {
  const { t } = useTranslation();
  const displayDateTime = useDisplayDateTimeFormat();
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
  const time = displayDateTime({
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const events = data.events ?? [];
  const eventsTotal = data.events_total ?? events.length;
  const unreadSessions = data.total - data.sessions.length;
  const unreadEvents = eventsTotal - events.length;
  return (
    <div aria-live="polite">
      <FactList
        facts={[
          {
            id: "sessions",
            label: t(($) => $.studio.closureImpactSummary, {
              sessions: data.total,
              reservations: data.reservations,
            }),
            value: "",
            hidden: summary
              ? []
              : [
                  ...data.sessions.map((session) => ({
                    id: session.session_id,
                    label: time.format(new Date(session.starts_at)),
                    value: t(($) => $.studio.peopleCount, { count: session.reservations }),
                  })),
                  ...(unreadSessions > 0
                    ? [
                        {
                          id: "unread",
                          label: t(($) => $.studio.moreSessions, { count: unreadSessions }),
                          value: "",
                        },
                      ]
                    : []),
                ],
          },
          ...(eventsTotal
            ? [
                {
                  id: "events",
                  label: t(($) => $.studio.closureEvents, { count: eventsTotal }),
                  value: "",
                  detail: t(($) => $.studio.closureEventsKept),
                  hidden: summary
                    ? []
                    : [
                        ...events.map((event) => ({
                          id: event.event_id,
                          label: event.name,
                          value: time.format(new Date(event.starts_at)),
                        })),
                        ...(unreadEvents > 0
                          ? [
                              {
                                id: "unread",
                                label: t(($) => $.studio.moreEvents, { count: unreadEvents }),
                                value: "",
                              },
                            ]
                          : []),
                      ],
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
