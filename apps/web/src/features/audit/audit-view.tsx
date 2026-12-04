import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon } from "lucide-react";
import {
  Card,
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
export interface AuditFilter {
  query: string;
  module: string;
  result: string;
  period: "1" | "7" | "30" | "all";
}
export interface AuditRow {
  id: string;
  date: string;
  dateTime: string;
  actor: string;
  action: string;
  subject: string;
  result: string;
  resultTone?: "default" | "destructive" | "secondary" | "outline";
}
export interface AuditOperationRow {
  id: string;
  title: string;
  context: string;
  state: string;
  note?: string;
  definitiveResult?: string;
  action?: ReactNode;
  progress?: { count: number; total: number; label: string };
}
export function AuditView({
  tab,
  headerAction,
  onTab,
  filter,
  onFilter,
  modules,
  results,
  rows,
  operations,
  summary,
  attentionCount,
  count,
  notice,
  trackingFilters,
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
  results: { id: string; label: string }[];
  rows: AuditRow[] | null;
  operations: AuditOperationRow[] | null;
  summary: Record<"attention" | "running" | "retry" | "completed", string | null>;
  attentionCount?: string;
  count?: string;
  notice?: ReactNode;
  trackingFilters?: ReactNode;
  refresh: ReactNode;
  pagination?: ReactNode;
  onOpen: (id: string) => void;
  locked?: boolean;
  filtersAvailable?: boolean;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="@container flex min-w-0 flex-col gap-4 px-4 pt-5 pb-12 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-[1.25] font-semibold tracking-tight">
            {t(($) => $.audit.title)}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {t(($) => $.audit.description)}
          </p>
        </div>
        {headerAction}
      </header>
      <Tabs
        className="min-w-0 gap-4"
        selectedKey={tab}
        onSelectionChange={(key) => {
          if (!locked && (key === "records" || key === "operations")) onTab(key);
        }}
      >
        <TabsList variant="segmented" aria-label={t(($) => $.audit.tabsLabel)}>
          <TabsTrigger id="records" isDisabled={locked}>
            {t(($) => $.audit.records)}
          </TabsTrigger>
          <TabsTrigger id="operations" isDisabled={locked}>
            {t(($) => $.audit.operations)}
            {attentionCount !== undefined && <Badge variant="secondary">{attentionCount}</Badge>}
          </TabsTrigger>
        </TabsList>
        <TabsContent id="records">
          <Card className="min-w-0 gap-0 pt-0">
            <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <InputGroup className="h-8 w-full max-w-56 border-border">
                <InputGroupAddon>
                  <SearchIcon />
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
                className="w-40 max-w-full"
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
                onChange={(event) => onFilter({ ...filter, result: event.target.value })}
                className="w-36 max-w-full"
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
                  <ToggleGroupItem key={key} id={key}>
                    {t(($) => $.audit.periods[key])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </CardHeader>
            <CardContent className="min-w-0 pt-3 [&>[data-slot=table-container]]:max-h-[min(65dvh,36rem)]">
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
                    className="min-w-[34rem]"
                  >
                    <TableHeader className="sticky top-0 z-20 bg-card">
                      <TableHead isRowHeader className="sticky start-0 z-30 bg-card">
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
                          <EmptyDescription>{t(($) => $.audit.empty)}</EmptyDescription>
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
                          <TableCell className="sticky start-0 z-10 bg-card tabular-nums text-muted-foreground">
                            <time dateTime={row.dateTime}>{row.date}</time>
                          </TableCell>
                          <TableCell>{row.actor}</TableCell>
                          <TableCell focusMode="child">
                            <Button
                              variant="link"
                              className="h-auto min-h-6 px-0 py-0 text-left whitespace-normal"
                              onPress={() => onOpen(row.id)}
                              isDisabled={locked}
                            >
                              {row.action}
                            </Button>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{row.subject}</TableCell>
                          <TableCell className="last:pr-3 last:text-left">
                            <Badge variant={row.resultTone ?? "secondary"}>{row.result}</Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )
              )}
            </CardContent>
            <CardFooter className="flex flex-wrap items-center justify-between gap-3 !pt-2.5">
              <p role="status" className="text-xs text-muted-foreground">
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
            <div className="grid min-w-0 grid-cols-2 gap-3 @4xl:grid-cols-4">
              {(["attention", "running", "retry", "completed"] as const).map((key) => (
                <Card key={key} size="sm" className="min-w-0 py-3">
                  <CardHeader>
                    <CardDescription className="text-xs leading-[1.5]">
                      {t(($) => $.audit.metrics[key])}
                    </CardDescription>
                    <CardTitle className="text-[1.375rem]/[1.3] tabular-nums wrap-anywhere">
                      {summary[key] ?? "—"}
                    </CardTitle>
                    <CardDescription className="text-xs leading-[1.5]">
                      {t(($) => $.audit.metricHints[key])}
                    </CardDescription>
                  </CardHeader>
                </Card>
              ))}
            </div>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>
                  <h2>{t(($) => $.audit.operations)}</h2>
                </CardTitle>
                <CardDescription>{t(($) => $.audit.operationsDescription)}</CardDescription>
              </CardHeader>
              <CardContent>
                {trackingFilters}
                {notice}
                {loading ? (
                  <div role="status" className="grid gap-3 py-3">
                    <span>{t(($) => $.audit.loading)}</span>
                    <Skeleton className="h-11 w-full" />
                  </div>
                ) : operations?.length === 0 ? (
                  <Empty>
                    <EmptyDescription>{t(($) => $.audit.emptyOperations)}</EmptyDescription>
                  </Empty>
                ) : (
                  operations && (
                    <ItemGroup className="divide-y">
                      {operations.map((row) => (
                        <Item
                          key={row.id}
                          role="listitem"
                          className="flex-col items-start px-0 @sm:flex-row @sm:items-center"
                        >
                          <ItemContent className="w-full min-w-0">
                            <ItemTitle className="wrap-anywhere">{row.title}</ItemTitle>
                            <ItemDescription className="wrap-anywhere">
                              {row.context}
                              {row.note ? ` · ${row.note}` : ""}
                            </ItemDescription>
                            {row.definitiveResult && (
                              <p className="text-sm wrap-anywhere">{row.definitiveResult}</p>
                            )}
                            {row.progress && (
                              <Progress
                                className="max-w-44"
                                aria-label={t(($) => $.audit.progress)}
                                value={row.progress.count}
                                maxValue={row.progress.total}
                                valueLabel={row.progress.label}
                              />
                            )}
                          </ItemContent>
                          <ItemActions className="flex-wrap">
                            <Badge variant="secondary">{row.state}</Badge>
                            {row.action}
                          </ItemActions>
                        </Item>
                      ))}
                    </ItemGroup>
                  )
                )}
              </CardContent>
              <CardFooter className="flex-wrap justify-between gap-3 !pt-2.5">
                <p className="text-xs text-muted-foreground">{t(($) => $.audit.nativeTracking)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {refresh}
                  {pagination}
                </div>
              </CardFooter>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
