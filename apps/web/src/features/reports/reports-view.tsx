import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { WeeklyChart, ReportBars, type ReportChartPoint } from "../../components/report-graphics";
import { UploadIcon } from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Field, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Progress } from "@ftksaas/ui/components/progress";
export type ReportTab = "summary" | "collections" | "instructors" | "files";
export type ReportRange = "30" | "90" | "custom";
export type ReportBreakdown = "member" | "instructor" | "package";
export interface ReportMetric {
  value: string;
  hint?: string;
}
export interface ReportRow {
  id: string;
  cells: ReactNode[];
  ratio?: number;
}
export interface ReportFileRow {
  id: string;
  name: string;
  detail: string;
  state: string;
  progress?: number;
  /** Başkasının dosyasında boş kalır; dosyayı yalnız isteyen kişi açar. */
  action?: "download" | "status" | "rows" | "retry";
  canRetry?: boolean;
  pending?: boolean;
}
export interface ReportPresentation {
  summary: ReportMetric[];
  collections: ReportMetric[];
  instructors: ReportMetric[];
  weeks: ReportChartPoint[];
  packages: ReportChartPoint[];
  funnel: { rate: string };
  funnelStages: { id: string; label: string; detail: string; value: number }[];
  funnelSources: { id: string; label: string; count: number; converted: number }[];
  packageSummary: string;
  funnelEmpty: string;
  lessons: ReportRow[];
  breakdowns: Record<ReportBreakdown, { description: string; rows: ReportRow[] }>;
  earnings: ReportRow[];
  exports: ReportFileRow[];
  imports: ReportFileRow[];
}
export function ReportTable({
  title,
  description,
  columns,
  rows,
  action,
  layout,
}: {
  title: string;
  description?: string;
  columns: string[];
  rows: ReportRow[] | undefined;
  action?: ReactNode;
  layout: ReportBreakdown | "lessons" | "earnings";
}) {
  const { t } = useTranslation(),
    id = useId();
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-0.5">
          <CardTitle>
            <h2 id={id}>{title}</h2>
          </CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {action}
      </CardHeader>
      <CardContent className="px-0 [&_[data-slot=table-container]]:px-5">
        <Table
          aria-labelledby={id}
          scrollRegionLabel={title}
          className="min-w-[34rem] leading-normal [&_th]:leading-normal [&_td]:whitespace-normal [&_tr:hover]:bg-transparent [&_th:last-child]:pr-3 [&_td:last-child]:pr-3"
        >
          <TableHeader>
            {columns.map((column, index) => (
              <TableHead
                key={column}
                isRowHeader={index === 0}
                className={alignment(layout, index)}
              >
                {column}
              </TableHead>
            ))}
          </TableHeader>
          <TableBody renderEmptyState={() => <p>{t(($) => $.reports.empty)}</p>}>
            {(rows ?? []).map((row) => (
              <TableRow key={row.id} id={row.id}>
                {row.cells.map((cell, index) => (
                  <TableCell key={index} className={alignment(layout, index)}>
                    {layout === "lessons" && index === 2 && row.ratio != null ? (
                      <span className="flex items-center gap-2">
                        <Progress
                          value={Math.min(100, row.ratio / 100)}
                          aria-label={columns[2]}
                          className="w-14 shrink-0 [&_[data-slot=progress-track]]:h-1 [&_[data-slot=progress-indicator]]:rounded-full"
                        />
                        {cell}
                      </span>
                    ) : (
                      cell
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
function alignment(layout: ReportBreakdown | "lessons" | "earnings", index: number) {
  if (index === 0) return "wrap-anywhere";
  if (layout === "member" && index < 3) return "text-muted-foreground tabular-nums";
  if (layout === "lessons" && index === 2) return "tabular-nums";
  return "text-right tabular-nums";
}
function Metrics({ labels, values }: { labels: string[]; values?: ReportMetric[] }) {
  return (
    <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
      {labels.map((label, i) => (
        <Card key={label} className="grid min-w-0 gap-0.5 px-4 py-3">
          <CardDescription className="text-xs leading-normal">{label}</CardDescription>
          <b className="text-[1.375rem]/[1.3] font-semibold wrap-anywhere tabular-nums">
            {values?.[i]?.value ?? "–"}
          </b>
          <p className="text-xs leading-normal text-muted-foreground">{values?.[i]?.hint}</p>
        </Card>
      ))}
    </div>
  );
}
export function ReportsView({
  tab,
  onTab,
  range,
  onRange,
  from,
  to,
  memberCollections,
  period,
  today,
  days,
  dateError,
  onDates,
  breakdown,
  onBreakdown,
  data,
  onExport,
  onPeople,
  onFile,
  locked = false,
  notice,
  after,
}: {
  tab: ReportTab;
  onTab: (tab: ReportTab) => void;
  range: ReportRange;
  onRange: (range: ReportRange) => void;
  from: string;
  to: string;
  memberCollections: boolean;
  period: string;
  today: string;
  days: number;
  dateError?: string;
  onDates: (from: string, to: string) => void;
  breakdown: ReportBreakdown;
  onBreakdown: (by: ReportBreakdown) => void;
  data?: Partial<Omit<ReportPresentation, "breakdowns">> & {
    breakdowns?: Partial<ReportPresentation["breakdowns"]>;
  };
  after?: Partial<Record<ReportTab, ReactNode>>;
  onExport: () => void;
  onPeople: () => void;
  onFile: (id: string, action: NonNullable<ReportFileRow["action"]>) => void;
  locked?: boolean;
  notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const column = (
    key: keyof (typeof import("../../locales/tr/common.json"))["reports"]["columns"],
  ) => t(($) => $.reports.columns[key]);
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm leading-normal [&_[data-slot=card]]:rounded-[0.75rem] [&_[data-slot=card-description]]:leading-normal [&_h2]:text-base [&_h2]:leading-[1.4] [&_h2]:tracking-[-0.01em]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => $.reports.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.reports.description, { period })}
          </p>
        </div>
        <div
          className={`flex max-w-full flex-wrap items-center gap-2 ${tab === "files" ? "invisible" : ""}`}
          aria-hidden={tab === "files"}
        >
          <ToggleGroup
            aria-label={t(($) => $.reports.period)}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[range]}
            onSelectionChange={(keys) => {
              const key = [...keys][0];
              if (!locked && ["30", "90", "custom"].includes(String(key)))
                onRange(key as ReportRange);
            }}
            isDisabled={locked}
            variant="segmented"
            size="segmented"
            spacing={0.5}
            className="max-w-full flex-wrap max-[350px]:[&>button]:px-2"
          >
            {(["30", "90", "custom"] as const).map((key) => (
              <ToggleGroupItem key={key} id={key}>
                {t(($) => $.reports.ranges[key])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button
            variant="outline-subtle"
            className="rounded-lg has-data-[icon=inline-start]:pl-4"
            isDisabled={locked || !!dateError}
            onPress={onExport}
          >
            <UploadIcon data-icon="inline-start" />
            {t(($) => $.reports.export)}
          </Button>
        </div>
      </header>
      {range === "custom" && (
        <Card className="pt-3.5">
          <CardContent>
            <FieldGroup className="flex flex-row flex-wrap items-end gap-3">
              <Field className="w-auto gap-1 [&_label]:leading-normal">
                <FieldLabel htmlFor="report-from">{t(($) => $.reports.from)}</FieldLabel>
                <Input
                  id="report-from"
                  type="date"
                  max={today}
                  aria-invalid={!!dateError}
                  aria-describedby="report-days"
                  className="h-9 rounded-lg border-(--control-outline-border) px-3"
                  value={from}
                  disabled={locked}
                  onChange={(e) => onDates(e.target.value, to)}
                />
              </Field>
              <Field className="w-auto gap-1 [&_label]:leading-normal">
                <FieldLabel htmlFor="report-to">{t(($) => $.reports.to)}</FieldLabel>
                <Input
                  id="report-to"
                  type="date"
                  max={today}
                  aria-invalid={!!dateError}
                  aria-describedby="report-days"
                  className="h-9 rounded-lg border-(--control-outline-border) px-3"
                  value={to}
                  disabled={locked}
                  onChange={(e) => onDates(from, e.target.value)}
                />
              </Field>
              <span
                id="report-days"
                role="status"
                className={
                  dateError
                    ? "text-[0.8125rem] leading-normal text-destructive"
                    : "text-[0.8125rem] leading-normal text-muted-foreground"
                }
              >
                {dateError ?? t(($) => $.reports.days, { count: days })}
              </span>
            </FieldGroup>
          </CardContent>
        </Card>
      )}
      {notice}
      <Tabs
        className="min-w-0 gap-4"
        selectedKey={tab}
        onSelectionChange={(key) => {
          if (!locked && ["summary", "collections", "instructors", "files"].includes(String(key)))
            onTab(key as ReportTab);
        }}
      >
        <TabsList
          aria-label={t(($) => $.reports.tabsLabel)}
          variant="segmented"
          className="max-w-full rounded-lg"
        >
          {(["summary", "collections", "instructors", "files"] as const).map((key) => (
            <TabsTrigger
              className="flex-initial! text-center leading-normal whitespace-normal max-[380px]:px-1! max-[350px]:text-xs"
              key={key}
              id={key}
              isDisabled={locked}
            >
              {t(($) => $.reports.tabs[key])}
              {key === "files" && data?.exports?.some((row) => row.pending) && (
                <span aria-hidden className="text-xs tabular-nums">
                  {data.exports.filter((row) => row.pending).length}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent id="summary" className="flex min-w-0 flex-col gap-4 leading-normal">
          <Metrics
            labels={[
              t(($) => $.reports.revenue),
              t(($) => $.reports.sold),
              t(($) => $.reports.occupancy),
              t(($) => $.reports.attendance),
            ]}
            values={data?.summary}
          />
          <div className="grid min-w-0 gap-4 min-[1181px]:grid-cols-[minmax(0,1fr)_22rem]">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>
                  <h2>{t(($) => $.reports.weekly)}</h2>
                </CardTitle>
                <CardDescription>{t(($) => $.reports.weeklyHint)}</CardDescription>
              </CardHeader>
              <CardContent>
                <WeeklyChart points={data?.weeks} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t(($) => $.reports.packageSales)}</h2>
                </CardTitle>
                <CardDescription>
                  {data?.packageSummary ?? t(($) => $.reports.unknown)}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {data?.packages?.length ? (
                  <ReportBars
                    items={data.packages.map((point) => ({
                      ...point,
                      detail: t(
                        ($) => (point.event ? $.reports.eventDetail : $.reports.salesDetail),
                        {
                          count: point.count ?? 0,
                          amount: point.display,
                        },
                      ),
                    }))}
                  />
                ) : (
                  <p className="text-muted-foreground">
                    {data?.packages ? t(($) => $.reports.empty) : "–"}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
          <ReportTable
            title={t(($) => $.reports.lessonOccupancy)}
            description={t(($) => $.reports.lessonHint)}
            columns={["lesson", "sessions", "occupancy", "attendance"].map((key) =>
              column(key as "lesson" | "sessions" | "occupancy" | "attendance"),
            )}
            layout="lessons"
            rows={data?.lessons}
          />
          {after?.summary}
        </TabsContent>
        <TabsContent id="collections" className="flex min-w-0 flex-col gap-4 leading-normal">
          <Metrics
            labels={[
              t(($) => $.reports.collected),
              t(($) => $.reports.debt),
              t(($) => $.reports.credit),
              t(($) => $.reports.collectionRate),
            ]}
            values={data?.collections}
          />
          <ReportTable
            title={t(($) => $.reports.breakdown)}
            description={data?.breakdowns?.[breakdown]?.description}
            action={
              <ToggleGroup
                aria-label={t(($) => $.reports.breakdown)}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[breakdown]}
                onSelectionChange={(keys) => {
                  const key = [...keys][0];
                  if (!locked && ["member", "instructor", "package"].includes(String(key)))
                    onBreakdown(key as ReportBreakdown);
                }}
                isDisabled={locked}
                variant="segmented"
                size="segmented"
                spacing={0.5}
                className="[&>button]:h-[1.625rem] [&>button]:px-2.5 [&>button]:text-[0.8125rem]"
              >
                {(["member", "instructor", "package"] as const).map((key) => (
                  <ToggleGroupItem key={key} id={key}>
                    {t(($) => $.reports.by[key])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            }
            columns={
              breakdown === "member"
                ? memberCollections
                  ? [column("member"), column("count"), column("collected")]
                  : [column("member"), column("rights"), column("lastPayment"), column("debt")]
                : breakdown === "instructor"
                  ? [
                      column("instructor"),
                      column("sessions"),
                      column("participation"),
                      column("revenueShare"),
                    ]
                  : [column("package"), column("count"), column("gross")]
            }
            layout={breakdown}
            rows={data?.breakdowns?.[breakdown]?.rows}
          />
          {after?.collections}
        </TabsContent>
        <TabsContent id="instructors" className="flex min-w-0 flex-col gap-4 leading-normal">
          <Metrics
            labels={[
              t(($) => $.reports.earnings),
              t(($) => $.reports.paid),
              t(($) => $.reports.remaining),
              t(($) => $.reports.averageEarning),
            ]}
            values={data?.instructors}
          />
          <ReportTable
            title={t(($) => $.reports.instructorEarnings)}
            description={t(($) => $.reports.instructorHint)}
            columns={[
              column("instructor"),
              column("closedSessions"),
              column("earning"),
              column("paid"),
              column("remaining"),
            ]}
            layout="earnings"
            rows={data?.earnings}
          />
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t(($) => $.reports.funnel)}</h2>
              </CardTitle>
              <CardDescription>{t(($) => $.reports.funnelHint)}</CardDescription>
            </CardHeader>
            <CardContent>
              {data?.funnel ? (
                <>
                  <ReportBars items={data.funnelStages ?? []} />
                  <p
                    role="region"
                    aria-label={t(($) => $.reports.crmFunnelSources)}
                    tabIndex={0}
                    className="mt-3 text-[0.8125rem] leading-normal text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {t(($) => $.reports.conversion, { rate: data.funnel.rate })}
                    {!!data.funnelSources?.length && (
                      <>
                        {" "}
                        {t(($) => $.reports.sources)}{" "}
                        {data.funnelSources.map((row, i) => (
                          <span
                            key={row.id}
                            title={t(($) => $.reports.convertedCount, { count: row.converted })}
                          >
                            {i ? ", " : ""}
                            {row.label} {row.count}
                          </span>
                        ))}
                        .
                      </>
                    )}
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">{data?.funnelEmpty ?? "–"}</p>
              )}
            </CardContent>
          </Card>
          {after?.instructors}
        </TabsContent>
        <TabsContent id="files" className="flex min-w-0 flex-col gap-4 leading-normal">
          {(["export", "import"] as const).map((kind) => (
            <Card key={kind}>
              <CardHeader className="flex flex-wrap items-start justify-between gap-3">
                <div className="grid gap-0.5">
                  <CardTitle>
                    <h2>
                      {kind === "export"
                        ? t(($) => $.reports.exports)
                        : t(($) => $.reports.imports)}
                    </h2>
                  </CardTitle>
                  <CardDescription>
                    {kind === "export"
                      ? t(($) => $.reports.exportsHint)
                      : t(($) => $.reports.importsHint)}
                  </CardDescription>
                </div>
                {kind === "import" && (
                  <Button variant="outline-subtle" size="sm" isDisabled={locked} onPress={onPeople}>
                    {t(($) => $.reports.goPeople)}
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {(kind === "export" ? data?.exports : data?.imports)?.length ? (
                  <ul className="divide-y">
                    {((kind === "export" ? data?.exports : data?.imports) ?? []).map((row) => (
                      <li
                        key={row.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <p className="break-words font-medium">{row.name}</p>
                          <p className="text-[0.8125rem] leading-normal break-words text-muted-foreground tabular-nums">
                            {row.detail}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={
                              row.action === "download"
                                ? "success"
                                : row.canRetry
                                  ? "destructive-outline"
                                  : "outline"
                            }
                          >
                            {row.action === "download" ? t(($) => $.reports.ready) : row.state}
                          </Badge>
                          {row.pending && row.progress !== undefined && (
                            <Progress
                              className="w-24"
                              aria-label={
                                kind === "export"
                                  ? t(($) => $.reports.exportProgress)
                                  : t(($) => $.reports.importProgress)
                              }
                              value={row.progress}
                            />
                          )}
                          {row.action && (
                            <Button
                              variant="ghost"
                              size="sm"
                              isDisabled={locked}
                              onPress={() => onFile(row.id, row.action!)}
                            >
                              {t(($) => $.reports.fileActions[row.action!])}
                            </Button>
                          )}
                          {row.canRetry && (
                            <Button
                              variant="outline-subtle"
                              size="sm"
                              isDisabled={locked}
                              onPress={() => onFile(row.id, "retry")}
                            >
                              {t(($) => $.reports.fileActions.retry)}
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">
                    {(kind === "export" ? data?.exports : data?.imports) !== undefined
                      ? t(($) => (kind === "export" ? $.reports.noExports : $.reports.noImports))
                      : "–"}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
          {after?.files}
        </TabsContent>
      </Tabs>
    </div>
  );
}
