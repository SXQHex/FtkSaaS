import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Badge } from "@ftksaas/ui/components/badge";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
export interface MemberUpcomingRow {
  id: string;
  startsAt?: string;
  offerActive?: boolean;
  time: string;
  duration: string;
  title: string;
  metadata: string;
  hint: string;
  state: string;
  action?: ReactNode;
  policy?: ReactNode;
}
export interface MemberHistoryRow {
  id: string;
  date: string;
  title: string;
  state: string;
}
export function MemberReservationsView({
  upcoming,
  waiting,
  history,
  upcomingPagination,
  waitingPagination,
  historyPagination,
  pending,
  notice,
  footer,
  classes,
  showWaitlist,
}: {
  upcoming: MemberUpcomingRow[] | null;
  waiting: MemberUpcomingRow[] | null;
  history: MemberHistoryRow[] | null;
  upcomingPagination?: ReactNode;
  waitingPagination?: ReactNode;
  historyPagination?: ReactNode;
  pending: { upcoming: boolean; waiting: boolean; history: boolean };
  notice?: ReactNode;
  footer?: ReactNode;
  classes?: ReactNode;
  showWaitlist: boolean;
}) {
  const { t } = useTranslation();
  function list(rows: MemberUpcomingRow[] | null, kind: "upcoming" | "waiting") {
    if (pending[kind]) {
      return (
        <div className="px-5 py-4">
          <MemberReadSkeleton label={t(($) => $.memberReservations.loading)} />
        </div>
      );
    }
    if (rows === null)
      return (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          {t(($) => $.memberReservations.unread[kind])}
        </p>
      );
    if (rows.length === 0)
      return (
        <Empty className="items-start rounded-none px-5 py-4 text-left">
          <EmptyDescription>
            <span>{t(($) => $.memberReservations.empty[kind])}</span>
            {kind === "upcoming" && <> {classes}</>}
          </EmptyDescription>
        </Empty>
      );
    return (
      <ItemGroup className="gap-0">
        {rows.map((row) => (
          <Item
            role="listitem"
            key={row.id}
            className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 rounded-none border-0 border-b border-border px-5 py-4 last:border-b-0 @4xl:grid-cols-[4rem_minmax(0,1fr)_auto]"
          >
            <div className="text-sm tabular-nums">
              {row.startsAt ? (
                <time className="text-base leading-tight font-semibold" dateTime={row.startsAt}>
                  {row.time}
                </time>
              ) : (
                <span className="break-words">{row.time}</span>
              )}
              <p className="mt-1 text-xs text-muted-foreground">{row.duration}</p>
            </div>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle className="break-words">{row.title}</ItemTitle>
              <ItemDescription size="sm" className="line-clamp-none break-words">
                {row.metadata}
              </ItemDescription>
              {row.hint && <p className="text-xs text-muted-foreground">{row.hint}</p>}
              {row.policy}
            </ItemContent>
            <ItemActions className="col-start-2 min-w-0 flex-wrap gap-3 @4xl:col-start-3 @4xl:justify-end">
              <Badge
                variant={row.offerActive ? "default" : "outline"}
                className="max-w-full whitespace-normal"
              >
                {row.state}
              </Badge>
              {row.action}
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    );
  }
  return (
    <div className="@container mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 pt-6 pb-4">
      <header>
        <h1 className="text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">
          {t(($) => $.memberReservations.title)}
        </h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">
          {t(($) => $.memberReservations.description)}
        </p>
      </header>
      {notice}
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>
            <h2>{t(($) => $.memberReservations.upcoming)}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-0">{list(upcoming, "upcoming")}</CardContent>
        {upcomingPagination && <CardFooter>{upcomingPagination}</CardFooter>}
      </Card>
      {showWaitlist && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>{t(($) => $.memberReservations.waiting)}</h2>
            </CardTitle>
            <CardDescription>{t(($) => $.memberReservations.waitingHint)}</CardDescription>
          </CardHeader>
          <CardContent className="px-0">{list(waiting, "waiting")}</CardContent>
          {waitingPagination && <CardFooter>{waitingPagination}</CardFooter>}
        </Card>
      )}
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>
            <h2>{t(($) => $.memberReservations.history)}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="min-w-0 [&_[data-slot=table-container]]:max-h-[min(65dvh,36rem)]">
          {pending.history ? (
            <MemberReadSkeleton label={t(($) => $.memberReservations.loading)} />
          ) : history === null ? (
            <p className="py-6 text-sm text-muted-foreground">
              {t(($) => $.memberReservations.unread.history)}
            </p>
          ) : (
            <Table
              aria-label={t(($) => $.memberReservations.history)}
              scrollRegionLabel={t(($) => $.memberReservations.historyScroll)}
              className="min-w-[18rem] sm:min-w-[30rem]"
            >
              <TableHeader className="sticky top-0 z-20 bg-card">
                <TableHead
                  isRowHeader
                  className="sticky start-0 z-30 bg-card pl-0 text-xs font-normal text-muted-foreground"
                >
                  {t(($) => $.memberReservations.date)}
                </TableHead>
                <TableHead>{t(($) => $.memberReservations.lesson)}</TableHead>
                <TableHead>{t(($) => $.memberReservations.state)}</TableHead>
              </TableHeader>
              <TableBody
                renderEmptyState={() => (
                  <Empty>
                    <EmptyDescription>
                      {t(($) => $.memberReservations.empty.history)}
                    </EmptyDescription>
                  </Empty>
                )}
              >
                {history.map((row) => (
                  <TableRow key={row.id} id={row.id}>
                    <TableCell className="sticky start-0 z-10 bg-card py-3 pl-0 whitespace-nowrap tabular-nums">
                      {row.date}
                    </TableCell>
                    <TableCell>{row.title}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{row.state}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {historyPagination && <CardFooter>{historyPagination}</CardFooter>}
      </Card>
      {footer}
    </div>
  );
}
