import { useTranslation } from "react-i18next";
import { PlusIcon, SearchIcon } from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@ftksaas/ui/components/input-group";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import type { EventState } from "@ftksaas/api-contracts";

export type EventFilter = "all" | EventState;
export interface EventRow {
  id: string;
  name: string;
  kind: string;
  day: string;
  time: string;
  venue: string;
  registrations: string;
  fee: string;
  state: EventState;
}
export function EventsView({
  rows,
  query,
  onQuery,
  filter,
  onFilter,
  summary,
  eventCount,
  onAdd,
  onOpen,
  summaryUnavailable,
  unresolvedPayments,
  onRetry,
  onPrevious,
  onNext,
  fetching,
  locked = false,
}: {
  rows: EventRow[] | null;
  query: string;
  onQuery: (value: string) => void;
  filter: EventFilter;
  onFilter: (value: EventFilter) => void;
  summary: {
    published: string | null;
    draft: string | null;
    registrations: string | null;
    unpaid: string | null;
    unpaidHint: string;
  };
  eventCount?: number;
  onAdd?: () => void;
  onOpen: (id: string) => void;
  summaryUnavailable: boolean;
  unresolvedPayments: number;
  onRetry?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  fetching: boolean;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full min-w-0 max-w-[76rem] flex-col gap-4 pt-5 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] pb-12 min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight text-balance font-semibold tracking-[-0.02em]">
            {t(($) => $.events.title)}
          </h1>
          <p className="mt-1 text-sm leading-[1.5] text-muted-foreground">
            {t(($) => $.events.description)}
          </p>
        </div>
        <Button
          className="has-data-[icon=inline-start]:pl-4"
          onPress={onAdd}
          isDisabled={locked || !onAdd}
        >
          <PlusIcon data-icon="inline-start" />
          {t(($) => $.events.add)}
        </Button>
      </header>
      <div className="grid grid-cols-2 gap-3 min-[901px]:grid-cols-4">
        {(["published", "draft", "registrations", "unpaid"] as const).map((key) => (
          <Card key={key} size="sm" className="min-w-0 rounded-[0.75rem] py-3">
            <CardHeader>
              <CardDescription className="text-xs leading-[1.5]">
                {t(($) => $.events.metrics[key])}
              </CardDescription>
              <CardTitle className="text-[1.375rem] leading-[1.3] tabular-nums wrap-anywhere">
                {summary[key] ?? "—"}
              </CardTitle>
              <CardDescription className="text-xs leading-[1.5] font-medium">
                {key === "unpaid" ? summary.unpaidHint : t(($) => $.events.metricHints[key])}
              </CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
      {summaryUnavailable && (
        <Alert>
          <AlertDescription>{t(($) => $.events.summaryUnavailable)}</AlertDescription>
        </Alert>
      )}
      {unresolvedPayments > 0 && (
        <Alert>
          <AlertDescription>
            {t(($) => $.events.unresolvedPayments, { count: unresolvedPayments })}
          </AlertDescription>
        </Alert>
      )}
      {onRetry && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{t(($) => $.events.sourceError)}</span>
            <Button
              variant="outline-subtle"
              size="sm"
              isDisabled={locked || fetching}
              onPress={onRetry}
            >
              {t(($) => $.events.reload)}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Card className="min-w-0 gap-0 rounded-[0.75rem] pt-0">
        <CardContent className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-3">
          <InputGroup
            variant="outline-subtle"
            className="has-[>[data-align=inline-start]]:[&>input]:pl-2 min-[901px]:w-56"
          >
            <InputGroupAddon className="ps-2.5">
              <SearchIcon aria-hidden="true" className="translate-x-px translate-y-0.5" />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              className="h-full"
              name="event_query"
              aria-label={t(($) => $.events.search)}
              placeholder={t(($) => $.events.search)}
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              disabled={locked}
            />
          </InputGroup>
          <ToggleGroup
            selectionMode="single"
            disallowEmptySelection
            aria-label={t(($) => $.events.status)}
            variant="segmented"
            size="segmented"
            spacing={0.5}
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              const key = [...keys][0];
              if (["all", "published", "draft", "occurred", "cancelled"].includes(String(key)))
                onFilter(key as EventFilter);
            }}
            className="ms-auto max-w-full overflow-x-auto rounded-md"
          >
            {(["all", "published", "draft", "occurred", "cancelled"] as const).map((key) => (
              <ToggleGroupItem
                key={key}
                id={key}
                isDisabled={locked}
                className="shrink-0 rounded-sm whitespace-nowrap"
              >
                {t(($) => $.events.filters[key])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardContent>
        <CardContent className="min-w-0 pb-1 has-[>[data-slot=table-container]]:px-0 [&>[data-slot=table-container]]:px-(--card-spacing)">
          {rows === null ? (
            <p role="status" className="py-8 text-sm text-muted-foreground">
              {t(($) => $.events.unread)}
            </p>
          ) : (
            <Table
              aria-label={t(($) => $.events.title)}
              scrollRegionLabel={t(($) => $.events.title)}
              className="min-w-[34rem] leading-[1.5]"
            >
              <TableHeader className="[&_[data-slot=table-head]]:leading-[1.5]">
                <TableHead isRowHeader>{t(($) => $.events.columns.name)}</TableHead>
                <TableHead>{t(($) => $.events.columns.date)}</TableHead>
                <TableHead>{t(($) => $.events.columns.venue)}</TableHead>
                <TableHead className="text-right">
                  {t(($) => $.events.columns.registrations)}
                </TableHead>
                <TableHead>{t(($) => $.events.columns.fee)}</TableHead>
                <TableHead className="last:pr-3 last:text-left">
                  {t(($) => $.events.columns.state)}
                </TableHead>
              </TableHeader>
              <TableBody
                renderEmptyState={() => (
                  <Empty>
                    <EmptyDescription>{t(($) => $.events.empty)}</EmptyDescription>
                  </Empty>
                )}
              >
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    id={row.id}
                    onAction={() => {
                      if (!locked) onOpen(row.id);
                    }}
                    className="cursor-pointer hover:bg-muted/60"
                  >
                    <TableCell className="whitespace-normal">
                      <div className="grid min-w-0 leading-[1.3]">
                        <span>{row.name}</span>
                        <span className="overflow-hidden text-xs leading-[inherit] text-ellipsis text-muted-foreground">
                          {row.kind}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums whitespace-normal">
                      <p>{row.day}</p>
                      <p className="text-xs leading-[1.5] text-muted-foreground">{row.time}</p>
                    </TableCell>
                    <TableCell className="whitespace-normal">{row.venue}</TableCell>
                    <TableCell className="text-right tabular-nums whitespace-normal">
                      {row.registrations}
                    </TableCell>
                    <TableCell className="tabular-nums">{row.fee}</TableCell>
                    <TableCell className="last:pr-3 last:text-left">
                      <Badge
                        variant={
                          row.state === "draft"
                            ? "secondary"
                            : row.state === "occurred"
                              ? "success"
                              : "outline"
                        }
                      >
                        {row.state === "cancelled" ? (
                          <span className="text-destructive">
                            {t(($) => $.events.cancelledRow)}
                          </span>
                        ) : (
                          t(($) => $.events.filters[row.state])
                        )}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 rounded-b-[0.75rem] text-[0.8125rem] leading-[1.5] text-muted-foreground [.border-t]:pt-2.5">
          <span className="tabular-nums">
            {eventCount === undefined ? "—" : t(($) => $.events.listCount, { count: eventCount })}
          </span>
          {(onPrevious || onNext) && (
            <div className="flex flex-wrap gap-2">
              {onPrevious && (
                <Button variant="outline" isDisabled={locked || fetching} onPress={onPrevious}>
                  {t(($) => $.lessonRequests.previous)}
                </Button>
              )}
              {onNext && (
                <Button variant="outline" isDisabled={locked || fetching} onPress={onNext}>
                  {t(($) => $.lessonRequests.next)}
                </Button>
              )}
            </div>
          )}
          <p>{t(($) => $.events.practiceHint)}</p>
        </CardFooter>
      </Card>
    </div>
  );
}
