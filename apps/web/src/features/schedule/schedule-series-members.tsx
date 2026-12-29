import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { Collapsible, CollapsibleContent } from "@ftksaas/ui/components/collapsible";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { ReadRetryButton } from "../../components/read-retry-button";
import { temporaryReadRetry } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { scheduleCacheKeys } from "./schedule-cache";
import { readSeriesMembers } from "./schedule-read";

/** Names behind the series totals, read only when the person opens the list. */
export function ScheduleSeriesMembers({
  scope,
  previewId,
  sessionIds,
}: {
  scope: ClientScope;
  previewId: string;
  sessionIds: string[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const members = useQuery({
    queryKey: [...scheduleCacheKeys.draftMembers(scope), "series", previewId],
    queryFn: (readContext) => readSeriesMembers(scope, sessionIds, readContext),
    enabled: open,
    ...temporaryReadRetry,
  });
  return (
    <Collapsible className="group/series-members" isExpanded={open} onExpandedChange={setOpen}>
      <div className="flex items-center">
        <Button type="button" slot="trigger" variant="ghost" size="sm" className="-ms-2.5">
          {t(($) => $.schedule.seriesMembers.title)}
          <ChevronDownIcon className="group-data-expanded/series-members:rotate-180" />
        </Button>
        {members.isError && <ReadRetryButton onPress={() => void members.refetch()} />}
      </div>
      <CollapsibleContent>
        {members.isFetching && !members.data && <Skeleton className="h-4 w-1/2" />}
        {members.data &&
          (["returned", "kept"] as const).map(
            (group) =>
              members.data[group].length > 0 && (
                <div key={group} className="mt-1.5 text-xs">
                  <p className="font-medium">{t(($) => $.schedule.seriesMembers[group])}</p>
                  <ul className="mt-0.5 grid gap-0.5 text-muted-foreground">
                    {members.data[group].map(({ id, name, count }) => (
                      <li key={id} className="flex justify-between gap-3">
                        <span>{name ?? t(($) => $.schedule.unknown)}</span>
                        <span className="tabular-nums">
                          {group === "returned"
                            ? t(($) => $.schedule.seriesMembers.credits, { count })
                            : t(($) => $.schedule.seriesMembers.reservations, { count })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ),
          )}
      </CollapsibleContent>
    </Collapsible>
  );
}
