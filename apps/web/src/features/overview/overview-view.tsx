import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@ftksaas/ui/lib/utils";
import { PlusIcon } from "lucide-react";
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
  ItemMedia,
} from "@ftksaas/ui/components/item";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Progress } from "@ftksaas/ui/components/progress";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
export interface OverviewLesson {
  id: string;
  title: string;
  starts: string;
  ends: string;
  metadata: string;
  instructors: string;
  rooms: string;
  state: string;
  past: boolean;
  next: boolean;
  capacity: { held: number; total: number; remaining: number };
}
export interface OverviewParticipant {
  id: string;
  name: string;
  initials: string;
  source: string;
}
export interface OverviewTask {
  id: string;
  title: string;
  context: string;
  status: string;
  due?: string;
  actionLabel: string;
  onAction: () => void;
}
export function OverviewView({
  date,
  now,
  lessons,
  selected,
  participants,
  participantNotice,
  onSelect,
  onProgram,
  onAdd,
  onSession,
  onAttendance,
  onAllParticipants,
  canAdd = false,
  canAttend = false,
  notice,
  loading = false,
  tasks = null,
  taskNotice,
  taskPagination,
  taskEmptyMessage,
}: {
  date: string;
  now: string;
  lessons: OverviewLesson[] | null;
  selected?: OverviewLesson;
  participants: OverviewParticipant[] | null;
  participantNotice?: ReactNode;
  onSelect: (id: string) => void;
  onProgram: () => void;
  onAdd: () => void;
  onSession: () => void;
  onAttendance: () => void;
  onAllParticipants: () => void;
  canAdd?: boolean;
  canAttend?: boolean;
  notice?: ReactNode;
  loading?: boolean;
  tasks?: OverviewTask[] | null;
  taskNotice?: ReactNode;
  taskPagination?: ReactNode;
  taskEmptyMessage?: string;
}) {
  const { t } = useTranslation();
  const nowRow = (
    <div
      role="listitem"
      className="relative z-1 h-0 border-t-[1.5px] border-[var(--now)] text-[var(--now)] first:mt-3 last:mb-3 before:absolute before:-top-[5px] before:start-3.5 before:size-[9px] before:rounded-full before:bg-current"
      aria-label={t(($) => $.overview.now, { time: now })}
    >
      <span className="absolute -top-2.5 start-8 bg-card px-1.5 text-xs leading-normal font-semibold tabular-nums">
        {now}
      </span>
    </div>
  );
  return (
    <div className="@container flex w-full min-w-0 max-w-[76rem] flex-col gap-4 pt-5 pe-[max(1rem,env(safe-area-inset-right,0px))] pb-12 ps-[max(1rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))] min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance">
            {t(($) => $.overview.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">{date}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button className="rounded-lg dark:bg-background" variant="outline" onPress={onProgram}>
            {t(($) => $.overview.openProgram)}
          </Button>
          <Button
            className="rounded-lg has-data-[icon=inline-start]:pl-4"
            isDisabled={!canAdd}
            onPress={onAdd}
          >
            <PlusIcon data-icon="inline-start" />
            {t(($) => $.overview.addLesson)}
          </Button>
        </div>
      </header>
      {notice}
      <div className="grid min-w-0 items-start gap-6 @min-[40rem]:grid-cols-[minmax(0,1fr)_22rem]">
        <Card className="@container/timeline min-w-0 gap-0 py-0">
          <CardHeader className="sr-only">
            <CardTitle>
              <h2>{t(($) => $.overview.timeline)}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="flex flex-col gap-4 p-5">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : lessons === null ? (
              <p className="p-5">{t(($) => $.overview.unread)}</p>
            ) : lessons.length === 0 ? (
              <Empty>
                <EmptyDescription>{t(($) => $.overview.empty)}</EmptyDescription>
              </Empty>
            ) : (
              <ItemGroup aria-label={t(($) => $.overview.timeline)} className="gap-0">
                {lessons.map((row, index) => (
                  <Fragment key={row.id}>
                    {row.next && nowRow}
                    <Item
                      role="listitem"
                      className={cn(
                        "grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-4 rounded-none border-0 px-5 py-4 @min-[30rem]/timeline:grid-cols-[4rem_minmax(0,1fr)_auto]",
                        index > 0 && !row.next && "border-t border-border",
                        row.next && "bg-accent",
                        row.past && "opacity-60",
                      )}
                    >
                      <div className="self-start tabular-nums">
                        <p className="text-base leading-[1.2] font-semibold">{row.starts}</p>
                        <p className="text-xs leading-normal text-muted-foreground">{row.ends}</p>
                      </div>
                      <ItemContent className="gap-0.5">
                        <ItemTitle>
                          <Button
                            variant="link"
                            size="sm"
                            className="min-h-0 min-w-0 justify-start border-0 p-0 text-start leading-normal whitespace-normal text-foreground"
                            onPress={() => onSelect(row.id)}
                          >
                            {row.title}
                          </Button>
                        </ItemTitle>
                        <ItemDescription className="line-clamp-none text-[0.8125rem] leading-normal wrap-anywhere">
                          {row.metadata}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions className="col-start-2 flex-wrap gap-3 @min-[30rem]/timeline:col-start-3 @min-[30rem]/timeline:flex-nowrap">
                        <div className="grid w-30 max-w-full justify-items-end gap-1 text-xs leading-normal text-muted-foreground tabular-nums">
                          <span>
                            {row.capacity.held} / {row.capacity.total}
                          </span>
                          {row.capacity.total > 0 && (
                            <Progress
                              className="w-full [&_[data-slot=progress-track]]:h-1"
                              aria-label={t(($) => $.overview.capacityProgress, {
                                name: row.title,
                              })}
                              value={Math.min(row.capacity.held, row.capacity.total)}
                              maxValue={row.capacity.total}
                            />
                          )}
                        </div>
                        <Badge
                          className="h-5.5 min-w-[6.25rem] justify-center rounded-full px-2 text-xs"
                          variant={row.next ? "default" : row.past ? "secondary" : "outline"}
                        >
                          {row.state}
                        </Badge>
                      </ItemActions>
                    </Item>
                  </Fragment>
                ))}
                {!lessons.some((row) => row.next) && nowRow}
              </ItemGroup>
            )}
          </CardContent>
        </Card>
        <Card
          className="min-w-0 gap-0"
          role="region"
          aria-label={t(($) =>
            selected && !selected.next ? $.overview.selectedLesson : $.overview.nextLesson,
          )}
        >
          <CardHeader>
            <CardTitle className="leading-[1.4] tracking-[-0.01em]">
              <h2>
                {selected?.title ??
                  t(($) =>
                    loading
                      ? $.overview.loading
                      : lessons === null
                        ? $.overview.unread
                        : $.overview.noNextLesson,
                  )}
              </h2>
            </CardTitle>
            {selected && (
              <CardDescription className="tabular-nums">
                {selected.starts} – {selected.ends}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-6 pt-3.5 pb-4">
            {selected && (
              <>
                <dl className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">{t(($) => $.overview.instructor)}</dt>
                  <dd className="wrap-anywhere">{selected.instructors}</dd>
                  <dt className="text-muted-foreground">{t(($) => $.overview.room)}</dt>
                  <dd className="wrap-anywhere">{selected.rooms}</dd>
                  <dt className="text-muted-foreground">{t(($) => $.overview.capacity)}</dt>
                  <dd className="tabular-nums">
                    {t(($) => $.overview.capacityValue, selected.capacity)}
                  </dd>
                </dl>
                <div className="flex flex-col gap-4">
                  <h3 className="text-[0.8125rem] leading-normal font-medium text-muted-foreground">
                    {t(($) => $.overview.members)}
                  </h3>
                  {participantNotice}
                  {participants === null ? (
                    <p className="text-sm">{t(($) => $.overview.participantsUnread)}</p>
                  ) : participants.length === 0 ? (
                    <p className="text-sm">{t(($) => $.overview.noParticipants)}</p>
                  ) : (
                    <ItemGroup className="gap-3">
                      {participants.map((row) => (
                        <Item key={row.id} role="listitem" className="gap-2 border-0 p-0">
                          <ItemMedia className="group-has-data-[slot=item-description]/item:translate-y-0 group-has-data-[slot=item-description]/item:self-center">
                            <Avatar size="sm" className="size-6 border border-border">
                              <AvatarFallback>{row.initials}</AvatarFallback>
                            </Avatar>
                          </ItemMedia>
                          <ItemContent className="gap-0">
                            <ItemTitle className="font-normal">{row.name}</ItemTitle>
                            <ItemDescription className="line-clamp-none text-xs leading-normal wrap-anywhere">
                              {row.source}
                            </ItemDescription>
                          </ItemContent>
                        </Item>
                      ))}
                    </ItemGroup>
                  )}
                  <Button
                    variant="link"
                    size="sm"
                    className="min-h-6 justify-start self-start border-0 p-0 font-normal text-muted-foreground"
                    onPress={onAllParticipants}
                  >
                    {t(($) => $.overview.allParticipants)}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
          {selected && (
            <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 [.border-t]:pt-2.5">
              <Button
                className="rounded-lg dark:bg-background"
                variant="outline"
                size="sm"
                onPress={onSession}
              >
                {t(($) => $.overview.openSession)}
              </Button>
              <Button
                className="rounded-lg"
                size="sm"
                isDisabled={!canAttend}
                onPress={onAttendance}
              >
                {t(($) => $.overview.openAttendance)}
              </Button>
            </CardFooter>
          )}
        </Card>
      </div>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>
            <h2>{t(($) => $.overview.tasksTitle)}</h2>
          </CardTitle>
          <CardDescription>{t(($) => $.overview.tasksDescription)}</CardDescription>
        </CardHeader>
        <CardContent>
          {taskNotice}
          {tasks === null ? (
            <p className="text-sm text-muted-foreground">{t(($) => $.overview.tasksUnread)}</p>
          ) : tasks.length === 0 ? (
            <Empty>
              <EmptyDescription>
                {taskEmptyMessage ?? t(($) => $.overview.tasksEmpty)}
              </EmptyDescription>
            </Empty>
          ) : (
            <ItemGroup className="divide-y gap-0">
              {tasks.map((task) => (
                <Item
                  key={task.id}
                  role="listitem"
                  className="flex-wrap rounded-none border-0 px-0"
                >
                  <ItemContent>
                    <ItemTitle className="wrap-anywhere">{task.title}</ItemTitle>
                    <ItemDescription className="line-clamp-none wrap-anywhere">
                      {task.context}
                      {task.due && <> · {task.due}</>}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions className="flex-wrap">
                    <Badge variant="outline">{task.status}</Badge>
                    <Button variant="outline" size="sm" onPress={task.onAction}>
                      {task.actionLabel}
                    </Button>
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
        {taskPagination && <CardFooter>{taskPagination}</CardFooter>}
      </Card>
    </div>
  );
}
