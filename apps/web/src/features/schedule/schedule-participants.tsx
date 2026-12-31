import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@ftksaas/ui/components/item";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { ReadRetryButton } from "@/components/read-retry-button";
import { keepsReadContent } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { reservationRight, useSessionParticipants } from "./session-participants";

const shown = 3;

export function ScheduleParticipants({
  scope,
  sessionId,
  besideGroup,
  isDisabled,
  onAll,
}: {
  scope: ClientScope;
  sessionId: string;
  /** The fixed group is listed above; only the others appear here. */
  besideGroup: boolean;
  isDisabled?: boolean;
  onAll: () => void;
}) {
  const { t } = useTranslation();
  const query = useSessionParticipants(scope, sessionId);
  const data = keepsReadContent(query) ? query.data : undefined;
  const rows = data?.items.filter(
    ({ reservation: { state, mode } }) =>
      state !== "cancelled" && !(besideGroup && mode === "priority"),
  );
  const more = data?.next_cursor != null;
  if (besideGroup && !query.isError && !rows?.length && !more) return null;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">
          {t(($) => (besideGroup ? $.schedule.participants.others : $.schedule.participants.title))}
        </h3>
        {query.isError && (
          <ReadRetryButton
            isDisabled={isDisabled || query.isFetching}
            onPress={() => void query.refetch()}
          />
        )}
      </div>
      {query.isPending && <Skeleton className="h-13 rounded-[0.625rem]" />}
      {!data && query.isError && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(($) => $.scheduleRoster.readError)}
        </p>
      )}
      {rows && !rows.length && !more && (
        <p className="rounded-[0.625rem] border px-3 py-2.5 text-[0.8125rem] text-muted-foreground">
          {t(($) => $.schedule.participants.empty)}
        </p>
      )}
      {Boolean(rows?.length) && (
        <ItemGroup className="gap-0 overflow-hidden rounded-[0.625rem] border">
          {rows!.slice(0, shown).map(({ reservation, person }) => (
            <Item
              key={reservation.id}
              role="listitem"
              className="rounded-none border-0 border-t border-border px-3 py-2.5 first:border-t-0"
            >
              <ItemContent>
                <ItemTitle>{person?.display_name ?? t(($) => $.sessionDetail.unknown)}</ItemTitle>
                <ItemDescription>{reservationRight(reservation, t)}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      )}
      {rows && (more || rows.length > shown) && (
        <Button
          variant="muted-link"
          size="sm"
          className="self-start px-0"
          isDisabled={isDisabled}
          onPress={onAll}
        >
          {more
            ? t(($) => $.schedule.participants.all)
            : t(($) => $.schedule.participants.allWithCount, { count: rows.length })}
        </Button>
      )}
    </section>
  );
}
