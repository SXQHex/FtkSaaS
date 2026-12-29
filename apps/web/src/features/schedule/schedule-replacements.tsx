import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import { keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { ReadRetryButton } from "../../components/read-retry-button";
import {
  Item,
  ItemGroup,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import { readScheduleReplacements } from "./schedule-read";

export function ScheduleReplacements({
  scope,
  sessionId,
  timezone,
  onAccessLost,
}: {
  scope: ClientScope;
  sessionId: string;
  timezone: string;
  onAccessLost: (error: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ["schedule-replacements", scope.accountId, scope.orgId, scope.centerId, sessionId],
    queryFn: (readContext) => readScheduleReplacements(scope, sessionId, readContext),
    ...temporaryReadRetry,
  });
  useEffect(() => {
    if (query.error) onAccessLost(query.error);
  }, [query.error, onAccessLost]);
  const date = displayDateTime({
    timeZone: timezone,
    dateStyle: "short",
    timeStyle: "short",
  });
  return (
    <section className="flex flex-col gap-2" aria-label={t(($) => $.schedule.replacementHistory)}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{t(($) => $.schedule.replacementHistory)}</h3>
        {query.isError && (
          <ReadRetryButton
            isDisabled={query.isFetching}
            onPress={() => {
              void query.refetch();
            }}
          />
        )}
      </div>
      {query.isError && !keepsReadContent(query) ? (
        <p role="status">{t(($) => $.scheduleRoster.readError)}</p>
      ) : query.isPending ? (
        <p>{t(($) => $.products.historyLoading)}</p>
      ) : query.data?.length === 0 ? (
        <p>{t(($) => $.schedule.noReplacements)}</p>
      ) : (
        <ItemGroup>
          {query.data?.map((row) => (
            <Item key={row.id} role="listitem" variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>
                  {date.format(new Date(row.interval.starts_at))} –{" "}
                  {date.format(new Date(row.interval.ends_at))}
                </ItemTitle>
                <ItemDescription>{t(($) => $.schedule.sessionStates[row.state])}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      )}
    </section>
  );
}
