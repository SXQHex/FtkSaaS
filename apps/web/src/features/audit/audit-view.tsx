import { useEffect, useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon } from "lucide-react";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@ftksaas/ui/components/input-group";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Toggle } from "@ftksaas/ui/components/toggle";
import { Progress } from "@ftksaas/ui/components/progress";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { resultTone } from "./audit-labels";
import type { AuditResult } from "./audit-log";
import type { OperationFilter } from "./audit-read";

export interface AuditFilter {
  query: string;
  module: string;
  result: AuditResult | "";
  period: "1" | "7" | "30" | "all";
}
export interface AuditRow {
  id: string;
  date: string;
  dateTime: string;
  actor: string;
  action: string;
  subject: string;
  result: AuditResult;
}
export interface AuditOperationRow {
  id: string;
  title: string;
  context: string;
  detail?: ReactNode;
  state: string;
  stateTone: "success" | "destructive-outline" | "secondary" | "outline";
  note?: string;
  action?: ReactNode;
  progress?: { count: number; total?: number; label: string; ratio?: string };
}
const selectClass =
  "max-w-full [&_select]:rounded-md [&_select]:pl-3 [&_select]:border-(--control-outline-border)";

export function AuditView({
  tab,
  headerAction,
  onTab,
  filter,
  onFilter,
  modules,
  results,
  emptyText,
  rows,
  operations,
  summary,
  operationFilter,
  onOperationFilter,
  operationQuery,
  onOperationQuery,
  attentionCount,
  count,
  notice,
  focusOperation,
  refresh,
  pagination,
  onOpen,
  locked = false,
  filtersAvailable = false,
  loading = false,
}: {
  tab: "records" | "operations";
  headerAction?: ReactNode;
  onTab: (value: "records" | "operations") => void;
  filter: AuditFilter;
  onFilter: (value: AuditFilter) => void;
  modules: { id: string; label: string }[];
  results: { id: AuditResult; label: string }[];
  emptyText: string;
  rows: AuditRow[] | null;
  operations: AuditOperationRow[] | null;
  summary: Record<"attention" | "running" | "retry" | "completed", string | null>;
  operationFilter?: OperationFilter;
  onOperationFilter: (value: OperationFilter | undefined) => void;
  operationQuery: string;
  onOperationQuery: (value: string) => void;
  attentionCount?: string;
  count?: string;
  notice?: ReactNode;
  focusOperation?: string;
  refresh?: ReactNode;
  pagination?: ReactNode;
  onOpen: (id: string) => void;
  locked?: boolean;
  filtersAvailable?: boolean;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const operationId = useId();
  useEffect(() => {
    if (tab !== "operations" || !focusOperation) return;
    const row = document.getElementById(`${operationId}${focusOperation}`);
    row?.scrollIntoView({ block: "center" });
    row?.focus({ preventScroll: true });
  }, [tab, focusOperation, operationId]);
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm leading-normal [&_[data-slot=card]]:rounded-[0.75rem] [&_[data-slot=card]]:shadow-[0_1px_2px_rgb(0_0_0/4%)] [&_[data-slot=tabs-trigger][data-selected]]:shadow-[0_1px_2px_rgb(0_0_0/8%)]!">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => $.audit.title)}
          </h1>
          <p className="mt-1 leading-normal text-muted-foreground">
            {t(($) => $.audit.description)}
          </p>
        </div>
        <div className="flex items-center gap-2">{headerAction}</div>
      </header>
      <Tabs
        className="min-w-0 gap-4"
        selectedKey={tab}
        onSelectionChange={(key) => {
          if (!locked && (key === "records" || key === "operations")) onTab(key);
        }}
      >
        <TabsList
          variant="segmented"
          aria-label={t(($) => $.audit.tabsLabel)}
          className="max-w-full rounded-md"
        >
          <TabsTrigger id="records" isDisabled={locked}>
            {t(($) => $.audit.records)}
          </TabsTrigger>
          <TabsTrigger id="operations" isDisabled={locked}>
            {t(($) => $.audit.operations)}
            {attentionCount !== undefined && (
              <Badge variant="counter" className="ml-0.5 font-medium">
                {attentionCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>
        <TabsContent id="records">
          <Card className="min-w-0 gap-0 pt-0">
            <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <InputGroup variant="outline" className="h-8 w-full rounded-md min-[761px]:w-56">
                <InputGroupAddon>
                  <SearchIcon className="relative top-0.5 left-px" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={t(($) => $.audit.searchLabel)}
                  placeholder={t(($) => $.audit.searchPlaceholder)}
                  value={filter.query}
                  maxLength={200}
                  disabled={locked || !filtersAvailable}
                  onChange={(event) => onFilter({ ...filter, query: event.target.value })}
                />
              </InputGroup>
              <NativeSelect
                aria-label={t(($) => $.audit.module)}
                value={filter.module}
                disabled={locked || !filtersAvailable}
                onChange={(event) => onFilter({ ...filter, module: event.target.value })}
                className={`w-40 ${selectClass}`}
              >
                <NativeSelectOption value="">{t(($) => $.audit.allModules)}</NativeSelectOption>
                {modules.map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {row.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label={t(($) => $.audit.result)}
                value={filter.result}
                disabled={locked || !filtersAvailable}
                onChange={(event) => {
                  const result = results.find(({ id }) => id === event.target.value)?.id ?? "";
                  onFilter({ ...filter, result });
                }}
                className={`w-36 ${selectClass}`}
              >
                <NativeSelectOption value="">{t(($) => $.audit.allResults)}</NativeSelectOption>
                {results.map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {row.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <ToggleGroup
                aria-label={t(($) => $.audit.period)}
                variant="segmented"
                size="segmented"
                spacing={0.5}
                className="rounded-md"
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[filter.period]}
                isDisabled={locked || !filtersAvailable}
                onSelectionChange={(keys) => {
                  const value = [...keys][0];
                  if (value === "1" || value === "7" || value === "30" || value === "all")
                    onFilter({ ...filter, period: value });
                }}
              >
                {(["1", "7", "30", "all"] as const).map((key) => (
                  <ToggleGroupItem
                    key={key}
                    id={key}
                    className="rounded-sm data-selected:shadow-[0_1px_2px_rgb(0_0_0/8%)]"
                  >
                    {t(($) => $.audit.periods[key])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </CardHeader>
            <CardContent className="min-w-0 pt-3.5 pb-4 *:data-[slot=table-container]:-mx-(--card-spacing) *:data-[slot=table-container]:w-auto *:data-[slot=table-container]:px-(--card-spacing)">
              {notice}
              {loading ? (
                <div role="status" className="grid gap-3 py-3">
                  <span>{t(($) => $.audit.loading)}</span>
                  <Skeleton className="h-11 w-full" />
                </div>
              ) : (
                rows !== null && (
                  <Table
                    aria-label={t(($) => $.audit.records)}
                    scrollRegionLabel={t(($) => $.audit.records)}
                    className="min-w-[34rem] leading-normal [&_td]:whitespace-normal [&_th]:leading-normal"
                  >
                    <TableHeader>
                      <TableHead isRowHeader className="sticky inset-s-0 z-20 bg-card">
                        {t(($) => $.audit.time)}
                      </TableHead>
                      <TableHead>{t(($) => $.audit.actor)}</TableHead>
                      <TableHead>{t(($) => $.audit.action)}</TableHead>
                      <TableHead>{t(($) => $.audit.subject)}</TableHead>
                      <TableHead className="last:pr-3 last:text-left">
                        {t(($) => $.audit.result)}
                      </TableHead>
                    </TableHeader>
                    <TableBody
                      renderEmptyState={() => (
                        <Empty>
                          <EmptyDescription>{emptyText}</EmptyDescription>
                        </Empty>
                      )}
                    >
                      {rows.map((row) => (
                        <TableRow
                          key={row.id}
                          id={row.id}
                          textValue={`${row.date} ${row.actor} ${row.action}`}
                          onAction={locked ? undefined : () => onOpen(row.id)}
                          className="cursor-pointer"
                        >
                          <TableCell className="sticky inset-s-0 z-10 bg-card whitespace-nowrap! tabular-nums text-muted-foreground">
                            <time dateTime={row.dateTime}>{row.date}</time>
                          </TableCell>
                          <TableCell>{row.actor}</TableCell>
                          <TableCell focusMode="child">
                            <Button
                              variant="link"
                              className="h-auto min-h-5 border-0 px-0 py-0 text-left font-normal whitespace-normal text-foreground"
                              onPress={() => onOpen(row.id)}
                              isDisabled={locked}
                            >
                              {row.action}
                            </Button>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{row.subject}</TableCell>
                          <TableCell className="last:pr-3 last:text-left">
                            <Badge variant={resultTone[row.result]}>
                              {t(($) => $.audit.results[row.result])}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )
              )}
            </CardContent>
            <CardFooter className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-2.5!">
              <p role="status" className="text-[0.8125rem] text-muted-foreground">
                {count ?? t(($) => $.audit.nativeRecords)}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {refresh}
                {pagination}
              </div>
            </CardFooter>
          </Card>
        </TabsContent>
        <TabsContent id="operations">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
              {(["attention", "running", "retry", "completed"] as const).map((key) => (
                <Card
                  key={key}
                  className="relative grid min-w-0 gap-0.5 px-4 py-3 has-data-selected:border-primary has-data-selected:ring-1 has-data-selected:ring-primary"
                >
                  <CardDescription className="text-xs leading-normal">
                    {t(($) => $.audit.metrics[key])}
                  </CardDescription>
                  <b className="text-[1.375rem]/[1.3] font-semibold wrap-anywhere tabular-nums">
                    {summary[key] ?? "—"}
                  </b>
                  <p className="text-xs leading-normal font-medium text-muted-foreground">
                    {t(($) => $.audit.metricHints[key])}
                  </p>
                  {key !== "completed" && (
                    <Toggle
                      aria-label={t(($) => $.audit.filterOperations, {
                        name: t(($) => $.audit.metrics[key]),
                      })}
                      className="absolute inset-0 h-auto rounded-[inherit] hover:bg-foreground/4 focus-visible:ring-inset aria-pressed:bg-transparent data-selected:bg-transparent"
                      isSelected={operationFilter === key}
                      isDisabled={locked || !filtersAvailable}
                      onChange={(selected) => onOperationFilter(selected ? key : undefined)}
                    />
                  )}
                </Card>
              ))}
            </div>
            <Card className="min-w-0 gap-3.5">
              <CardHeader className="gap-0.5">
                <CardTitle className="text-base leading-[1.4] tracking-[-0.01em]">
                  <h2>{t(($) => $.audit.operations)}</h2>
                </CardTitle>
                <CardDescription className="leading-normal">
                  {t(($) => $.audit.operationsDescription)}
                </CardDescription>
                {operationFilter && (
                  <CardAction>
                    <Button
                      variant="outline-subtle"
                      size="sm"
                      className="rounded-md"
                      isDisabled={locked}
                      onPress={() => onOperationFilter(undefined)}
                    >
                      {t(($) => $.audit.showAllOperations)}
                    </Button>
                  </CardAction>
                )}
                <InputGroup
                  variant="outline"
                  className="col-span-full mt-2.5 h-8 w-full rounded-md min-[761px]:w-56"
                >
                  <InputGroupAddon>
                    <SearchIcon className="relative top-0.5 left-px" />
                  </InputGroupAddon>
                  <InputGroupInput
                    aria-label={t(($) => $.audit.searchOperations)}
                    placeholder={t(($) => $.audit.searchPlaceholder)}
                    value={operationQuery}
                    maxLength={200}
                    disabled={locked || !filtersAvailable}
                    onChange={(event) => onOperationQuery(event.target.value)}
                  />
                </InputGroup>
              </CardHeader>
              <CardContent>
                {notice}
                {loading ? (
                  <div role="status" className="grid gap-3 py-3">
                    <span>{t(($) => $.audit.loading)}</span>
                    <Skeleton className="h-11 w-full" />
                  </div>
                ) : operations?.length === 0 ? (
                  <Empty>
                    <EmptyDescription>
                      {operationQuery.trim()
                        ? t(($) => $.audit.emptySearchedOperations)
                        : operationFilter
                          ? t(($) => $.audit.emptyFilteredOperations)
                          : t(($) => $.audit.emptyOperations)}
                    </EmptyDescription>
                  </Empty>
                ) : (
                  operations && (
                    <ItemGroup className="gap-0 has-data-[size=sm]:gap-0">
                      {operations.map((row) => (
                        <Item
                          key={row.id}
                          id={`${operationId}${row.id}`}
                          tabIndex={row.id === focusOperation ? -1 : undefined}
                          role="listitem"
                          className="flex-col items-start gap-x-3 gap-y-2 rounded-none border-0 border-t border-border px-0 py-3 first:border-t-0 min-[601px]:flex-row min-[601px]:flex-nowrap min-[601px]:items-center"
                        >
                          <ItemContent className="w-full min-w-0 gap-0">
                            <ItemTitle className="leading-normal wrap-anywhere">
                              {row.title}
                            </ItemTitle>
                            <ItemDescription size="sm" className="wrap-anywhere">
                              {row.context}
                              {row.note ? ` · ${row.note}` : ""}
                            </ItemDescription>
                            {row.detail && (
                              <ItemDescription size="sm" className="mt-1.5 tabular-nums">
                                {row.detail}
                              </ItemDescription>
                            )}
                            {row.progress && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                {row.progress.total !== undefined && (
                                  <Progress
                                    className="w-40 shrink-0 [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-track]]:h-1"
                                    aria-label={t(($) => $.audit.progress)}
                                    value={row.progress.count}
                                    maxValue={row.progress.total}
                                    valueLabel={row.progress.label}
                                  />
                                )}
                                <span className="leading-normal text-muted-foreground tabular-nums">
                                  {row.progress.ratio ? (
                                    <>
                                      <span aria-hidden="true">{row.progress.ratio}</span>
                                      <span className="sr-only">{row.progress.label}</span>
                                    </>
                                  ) : (
                                    row.progress.label
                                  )}
                                </span>
                              </div>
                            )}
                          </ItemContent>
                          <ItemActions className="flex-wrap min-[601px]:justify-end">
                            <Badge variant={row.stateTone}>{row.state}</Badge>
                            {row.action}
                          </ItemActions>
                        </Item>
                      ))}
                    </ItemGroup>
                  )
                )}
              </CardContent>
              {(refresh || pagination) && (
                <CardFooter className="flex-wrap justify-end gap-2 pt-2.5!">
                  {refresh}
                  {pagination}
                </CardFooter>
              )}
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
