import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { cn } from "@ftksaas/ui/lib/utils";
import { Card, CardContent } from "@ftksaas/ui/components/card";
import { Badge } from "@ftksaas/ui/components/badge";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
export interface MemberClassRow {
  id: string;
  startsAt: string;
  booked: boolean;
  available: boolean;
  time: string;
  duration: string;
  title: string;
  metadata: string;
  state: string;
  priorityBooking?: boolean;
  hint?: string;
  action?: { label: string; muted?: boolean; disabled?: boolean; onPress: () => void };
}
export function MemberClassesView({
  range,
  days,
  selectedDay,
  onDay,
  onWeek,
  rows,
  notes,
  policy,
  notice,
  refreshControl,
  loading,
  locked = false,
}: {
  range: string;
  days: {
    id: string;
    weekday: string;
    day: string;
    label: string;
    hasClasses: boolean;
    today: boolean;
  }[];
  selectedDay: string;
  onDay: (day: string) => void;
  onWeek: (direction: -1 | 0 | 1) => void;
  rows: MemberClassRow[] | null;
  notes?: ReactNode;
  policy: ReactNode;
  notice?: ReactNode;
  refreshControl?: ReactNode;
  loading: boolean;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="@container mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 pt-6 pb-4">
      <header>
        <h1 className="text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">
          {t(($) => $.memberClasses.title)}
        </h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">
          {t(($) => $.memberClasses.description)}
        </p>
      </header>
      {notes}
      {notice}
      <div className="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="border-border px-3 shadow-xs"
            isDisabled={locked}
            onPress={() => onWeek(0)}
          >
            {t(($) => $.memberClasses.thisWeek)}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-9 border-border shadow-xs"
            aria-label={t(($) => $.memberClasses.previousWeek)}
            isDisabled={locked}
            onPress={() => onWeek(-1)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-9 border-border shadow-xs"
            aria-label={t(($) => $.memberClasses.nextWeek)}
            isDisabled={locked}
            onPress={() => onWeek(1)}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
        <strong className="text-sm tabular-nums">{range}</strong>
      </div>
      <ToggleGroup
        isDisabled={locked}
        aria-label={t(($) => $.memberClasses.chooseDay)}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={new Set([selectedDay])}
        onSelectionChange={(keys) => {
          const value = [...keys][0];
          if (typeof value === "string") onDay(value);
        }}
        className="-mt-1 grid w-full grid-cols-7 gap-1.5"
        variant="outline"
      >
        {days.map((day) => (
          <ToggleGroupItem
            key={day.id}
            id={day.id}
            aria-label={day.label}
            className="min-h-14 min-w-0 flex-col gap-0 rounded-lg border-border px-0.5 py-1.5 data-selected:bg-primary data-selected:text-primary-foreground"
            aria-current={day.today ? "date" : undefined}
          >
            <span className="text-[0.6875rem] opacity-70">{day.weekday}</span>
            <span
              className={cn(
                "text-base leading-tight font-semibold tabular-nums",
                day.today && "underline underline-offset-[3px]",
              )}
            >
              {day.day}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 size-1.25 rounded-full",
                day.hasClasses && "bg-current opacity-50",
              )}
            />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Card className="min-w-0 gap-0 py-0">
        <CardContent className="px-0">
          {loading ? (
            <div aria-busy="true" className="p-5">
              <p role="status" className="sr-only">
                {t(($) => $.memberClasses.loading)}
              </p>
              <Skeleton className="h-16 w-full" />
            </div>
          ) : rows === null ? (
            <p className="p-5 text-sm text-muted-foreground">{t(($) => $.memberClasses.unread)}</p>
          ) : rows.length === 0 ? (
            <Empty className="items-start rounded-none px-5 py-4 text-left">
              <EmptyDescription>{t(($) => $.memberClasses.empty)}</EmptyDescription>
            </Empty>
          ) : (
            <ItemGroup className="gap-0">
              {rows.map((row) => (
                <Item
                  role="listitem"
                  key={row.id}
                  className={cn(
                    "grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 rounded-none border-0 border-b border-border px-5 py-4 last:border-b-0 @4xl:grid-cols-[4rem_minmax(0,1fr)_auto]",
                    row.booked && "bg-muted",
                  )}
                >
                  <div className="text-sm tabular-nums">
                    <time className="text-base leading-tight font-semibold" dateTime={row.startsAt}>
                      {row.time}
                    </time>
                    <p className="mt-1 text-xs text-muted-foreground">{row.duration}</p>
                  </div>
                  <ItemContent className="min-w-0 gap-0.5">
                    <ItemTitle id={`member-class-${row.id}`} className="flex-wrap break-words">
                      {row.title}
                      {row.priorityBooking && (
                        <Badge variant="secondary">
                          {t(($) => $.memberClasses.modes.priority)}
                        </Badge>
                      )}
                    </ItemTitle>
                    <ItemDescription size="sm" className="line-clamp-none break-words">
                      {row.metadata}
                      {row.available && <> · {row.state}</>}
                    </ItemDescription>
                    {row.hint && <p className="text-xs text-muted-foreground">{row.hint}</p>}
                  </ItemContent>
                  <ItemActions className="col-start-2 flex-wrap gap-3 @4xl:col-start-3 @4xl:justify-end">
                    {!row.available && (
                      <Badge
                        variant={row.booked ? "default" : "outline"}
                        className="max-w-full whitespace-normal"
                      >
                        {row.state}
                      </Badge>
                    )}
                    {row.action && (
                      <Button
                        variant={row.action.muted ? "outline" : "default"}
                        className={cn("px-3", row.action.muted && "border-border shadow-xs")}
                        aria-describedby={`member-class-${row.id}`}
                        isDisabled={row.action.disabled}
                        onPress={row.action.onPress}
                      >
                        {row.action.label}
                      </Button>
                    )}
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
      </Card>
      <p className="-mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">{policy}</p>
      {refreshControl}
    </div>
  );
}
