import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, PlusIcon, SearchIcon } from "lucide-react";
import type { CrmLeadSummary, CrmPipelineStage, CrmPipelineSummary } from "@ftksaas/api-contracts";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { InputGroup, InputGroupInput, InputGroupAddon } from "@ftksaas/ui/components/input-group";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { cn } from "@ftksaas/ui/lib/utils";
import { formatDisplayNumber } from "@/lib/display-number";
import { personInitials } from "@/lib/person-initials";
import { ReadRetryButton } from "./read-retry-button";
import { SectionLoading } from "./section-loading";
import { LeadsBoard, type LeadRow } from "./leads-board";

const leadTabs = ["board", "tasks", "apps", "list"] as const;
export type LeadTab = (typeof leadTabs)[number];

export function LeadsPagination({
  label,
  hasPrevious = false,
  hasNext = true,
  busy,
  nextBlocked = false,
  onPrevious,
  onNext,
}: {
  label: string;
  hasPrevious?: boolean;
  hasNext?: boolean;
  busy: boolean;
  nextBlocked?: boolean;
  onPrevious?: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Pagination aria-label={label} className="m-0 w-auto">
      <PaginationContent>
        {hasPrevious && (
          <PaginationItem>
            <PaginationPrevious
              asButton
              text={false}
              size="icon-sm"
              aria-label={t(($) => $.people.previous)}
              isDisabled={busy}
              onPress={onPrevious}
            />
          </PaginationItem>
        )}
        {hasNext && (
          <PaginationItem>
            <PaginationNext
              asButton
              text={false}
              size="icon-sm"
              aria-label={t(($) => $.people.next)}
              isDisabled={busy || nextBlocked}
              onPress={onNext}
            />
          </PaginationItem>
        )}
      </PaginationContent>
    </Pagination>
  );
}

export function LeadsView({
  rows,
  stages,
  pipelineSummary,
  showLateCounts,
  summary,
  pendingCounts,
  tab,
  onTab,
  onSelect,
  onStage,
  onAdd,
  offersAdd = true,
  search,
  onSearch,
  owner,
  onOwner,
  owners,
  ownerActions,
  stageFilter,
  onStageFilter,
  filtersAvailable = false,
  advanced = true,
  disabled = false,
  state,
  replacing = false,
  onRetry,
  onCountsRetry,
  pagination,
  tasks,
  onAddFollowup,
  applications,
}: {
  rows: LeadRow[];
  stages: CrmPipelineStage[];
  pipelineSummary?: CrmPipelineSummary;
  showLateCounts: boolean;
  summary?: CrmLeadSummary;
  pendingCounts: Partial<Record<LeadTab, number>>;
  tab: LeadTab;
  onTab: (tab: LeadTab) => void;
  onSelect: (id: string) => void;
  onStage?: (id: string, stage: string) => void;
  onAdd?: () => void;
  /** False hides the button from someone who may not add, instead of disabling it. */
  offersAdd?: boolean;
  search: string;
  onSearch?: (value: string) => void;
  owner: string;
  onOwner?: (value: string) => void;
  owners: { id: string; name: string }[];
  ownerActions?: ReactNode;
  stageFilter: string;
  onStageFilter?: (value: string) => void;
  filtersAvailable?: boolean;
  advanced?: boolean;
  disabled?: boolean;
  state: "loading" | "ready" | "unread";
  /** Yeni sayfa veya süzgeç okunurken eski satırlar soluk kalır. */
  replacing?: boolean;
  onRetry?: () => void;
  onCountsRetry?: () => void;
  pagination?: ReactNode;
  tasks: ReactNode;
  onAddFollowup?: () => void;
  applications: ReactNode;
}) {
  const { t } = useTranslation();
  const countId = useId();
  const stats = [
    { key: "open", value: summary?.open_leads },
    { key: "today", value: summary?.followups_today },
    { key: "late", value: summary?.overdue_followups },
    { key: "converted", value: summary?.converted_last_30_days },
  ] as const;
  const stagesWithCounts = [
    {
      id: "all",
      label: t(($) => $.leads.all),
      value: pipelineSummary?.stages.reduce((total, stage) => total + stage.count, 0),
    },
    ...stages.map((stage) => ({
      id: stage.key,
      label: stage.name,
      value: pipelineSummary?.stages.find((count) => count.stage_key === stage.key)?.count,
    })),
  ];
  const conversion = summary?.total
    ? Math.round((summary.converted_last_30_days * 100) / summary.total)
    : null;
  const ownerFilter = (
    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
      <NativeSelect
        aria-label={t(($) => $.leads.owner)}
        name="lead-owner-filter"
        value={owner}
        size="md"
        disabled={disabled || !filtersAvailable || !onOwner}
        onChange={(event) => onOwner?.(event.currentTarget.value)}
        className="w-38 max-w-full [&_select]:rounded-lg [&_select]:border-(--control-outline-border)"
      >
        <NativeSelectOption value="">{t(($) => $.leads.allOwners)}</NativeSelectOption>
        <NativeSelectOption value="unassigned">{t(($) => $.leads.unassigned)}</NativeSelectOption>
        {owners.map((row) => (
          <NativeSelectOption key={row.id} value={row.id}>
            {row.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {ownerActions}
    </div>
  );
  // The unread text of the open tab carries the icon; otherwise the page heading does.
  const unread = state === "unread" && (tab === "board" || tab === "list");
  const leadsStatus =
    state === "loading" ? (
      <SectionLoading label={t(($) => $.leads.loading)} />
    ) : (
      <div className="flex items-center gap-1 pb-3 text-muted-foreground">
        <p>{t(($) => $.leads.unread)}</p>
        {onRetry && <ReadRetryButton onPress={onRetry} />}
      </div>
    );
  return (
    <div className="w-full min-w-0 max-w-304 text-sm leading-normal">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div
            className={cn(
              onRetry && !unread && "flex items-center gap-1 *:data-[slot=button]:-my-1.5",
            )}
          >
            <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance">
              {t(($) => $.leads.title)}
            </h1>
            {onRetry && !unread && <ReadRetryButton onPress={onRetry} />}
          </div>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.leads.description)}
          </p>
        </div>
        {offersAdd && (
          <Button
            className="has-data-[icon=inline-start]:pl-4"
            onPress={onAdd}
            isDisabled={disabled || !onAdd}
          >
            <PlusIcon data-icon="inline-start" />
            {t(($) => $.leads.add)}
          </Button>
        )}
      </header>
      <div className="mb-4 grid grid-cols-2 gap-3 min-[901px]:grid-cols-4">
        {stats.map(({ key, value }) => (
          <Card
            key={key}
            size="sm"
            className={cn("grid gap-0.5 px-4 py-3", key === "late" && !!value && "font-medium")}
          >
            <CardHeader className="px-0">
              <p className="text-xs leading-normal text-muted-foreground">
                {t(($) => $.leads.stats[key])}
              </p>
            </CardHeader>
            <CardContent className="contents">
              <data
                value={value ?? ""}
                className={cn(
                  "block text-[1.375rem] leading-[1.3] font-semibold tabular-nums",
                  key === "late" && !!value && "text-(--now)",
                )}
              >
                {value === undefined ? "—" : formatDisplayNumber(value)}
                {key === "converted" && summary && (
                  <span className="text-sm font-normal text-muted-foreground">
                    {" / "}
                    {formatDisplayNumber(summary.total)}
                  </span>
                )}
              </data>
              <p className="text-xs leading-normal text-muted-foreground">
                {key === "converted"
                  ? conversion === null
                    ? t(($) => $.leads.statsHints.converted)
                    : t(($) => $.leads.conversion, { value: formatDisplayNumber(conversion) })
                  : t(($) => $.leads.statsHints[key])}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      {stages.length > 0 && (
        <Card className="mb-4 gap-0 py-0">
          <CardContent className="px-0">
            <ToggleGroup
              aria-label={t(($) => $.leads.stage)}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={new Set([stageFilter])}
              isDisabled={disabled || !filtersAvailable || !onStageFilter}
              onSelectionChange={(keys) => {
                const filter = [...keys][0];
                if (typeof filter === "string") onStageFilter?.(filter);
              }}
              className="grid w-full grid-cols-2 items-stretch gap-0 min-[901px]:grid-cols-7 [&_[data-slot=toggle-group-item]:nth-child(2n)]:border-l min-[901px]:[&_[data-slot=toggle-group-item]:not(:nth-child(7n+1))]:border-l max-[900px]:[&_[data-slot=toggle-group-item]:nth-child(n+3)]:border-t min-[901px]:[&_[data-slot=toggle-group-item]:nth-child(n+8)]:border-t min-[901px]:[&_[data-slot=toggle-group-item]:nth-child(7n+1)]:border-l-0"
            >
              {stagesWithCounts.map(({ id, label, value }) => (
                <ToggleGroupItem
                  key={id}
                  id={id}
                  aria-describedby={value === undefined ? undefined : `${countId}-stage-${id}`}
                  className="grid h-auto min-w-0 justify-start gap-0.5 rounded-none border-border px-4 py-3 text-left data-selected:bg-accent"
                >
                  <span className="text-xs leading-normal font-normal text-muted-foreground">
                    {label}
                  </span>
                  <span
                    id={`${countId}-stage-${id}`}
                    className="text-xl leading-[1.3] font-semibold tabular-nums"
                    aria-hidden="true"
                  >
                    {value === undefined ? "—" : formatDisplayNumber(value)}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </CardContent>
        </Card>
      )}
      <Card className="min-w-0 gap-0 py-0">
        <Tabs
          selectedKey={tab}
          onSelectionChange={(key) => onTab(key as LeadTab)}
          isDisabled={disabled}
          className="min-w-0 gap-0"
        >
          <CardHeader
            className={cn(
              "min-w-0 border-b pt-4 pb-3!",
              onCountsRetry && "flex items-center gap-1",
            )}
          >
            <TabsList
              aria-label={t(($) => $.leads.sections)}
              variant="segmented"
              className="max-w-full justify-start overflow-x-auto rounded-lg"
            >
              {leadTabs.map((key) => {
                const count = pendingCounts[key];
                const descriptionId = `${countId}-${key}`;
                return (
                  <TabsTrigger
                    key={key}
                    id={key}
                    aria-describedby={count == null ? undefined : descriptionId}
                    isDisabled={!advanced && key === "board"}
                  >
                    {t(($) => $.leads.tabs[key])}
                    {count != null && (
                      <>
                        <Badge
                          variant="counter"
                          className="ms-0.5 font-medium tabular-nums"
                          aria-hidden="true"
                        >
                          {formatDisplayNumber(count)}
                        </Badge>
                        <span id={descriptionId} hidden>
                          {t(($) => $.leads.pendingTabCount, { value: formatDisplayNumber(count) })}
                        </span>
                      </>
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {onCountsRetry && <ReadRetryButton onPress={onCountsRetry} />}
          </CardHeader>
          <TabsContent id="board" className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
              <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                {t(($) => $.leads.boardHint)}
              </p>
              {ownerFilter}
            </div>
            {state !== "ready" ? (
              <div className="px-5">{leadsStatus}</div>
            ) : stages.length ? (
              <LeadsBoard
                rows={rows}
                stages={stages}
                stageCounts={pipelineSummary?.stages}
                showLateCounts={showLateCounts}
                disabled={disabled || replacing}
                replacing={replacing}
                onSelect={onSelect}
                onStage={onStage}
              />
            ) : (
              <Empty>
                <EmptyDescription>{t(($) => $.leads.noCatalog)}</EmptyDescription>
              </Empty>
            )}
            {pagination && <CardFooter className="justify-end gap-2">{pagination}</CardFooter>}
          </TabsContent>
          <TabsContent id="tasks" className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
              <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
                {pendingCounts.tasks === undefined
                  ? t(($) => $.leads.tabs.tasks)
                  : t(($) => $.leads.openFollowups, {
                      value: formatDisplayNumber(pendingCounts.tasks),
                    })}
              </p>
              {ownerFilter}
              {onAddFollowup && (
                <Button
                  variant="outline-subtle"
                  size="sm"
                  className="rounded-lg has-data-[icon=inline-start]:pl-3"
                  isDisabled={disabled}
                  onPress={onAddFollowup}
                >
                  <PlusIcon data-icon="inline-start" />
                  {t(($) => $.leads.addFollowup)}
                </Button>
              )}
            </div>
            <div className="px-5 pb-2">{tasks}</div>
          </TabsContent>
          <TabsContent id="apps" className="min-w-0 px-5 pb-2">
            {applications}
          </TabsContent>
          <TabsContent id="list" className="min-w-0">
            <search className="px-5 py-3" aria-label={t(($) => $.leads.search)}>
              <InputGroup className="w-full max-w-56 rounded-lg border-(--control-outline-border)">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={t(($) => $.leads.search)}
                  placeholder={t(($) => $.leads.search)}
                  name="lead-search"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={search}
                  disabled={disabled || !onSearch}
                  onChange={(event) => onSearch?.(event.currentTarget.value)}
                />
              </InputGroup>
            </search>
            {state !== "ready" && <div className="px-5">{leadsStatus}</div>}
            <div className={cn("px-5 pb-1", state !== "ready" && "hidden")}>
              <Table
                aria-label={t(($) => $.leads.sections)}
                scrollRegionLabel={t(($) => $.leads.tabs.list)}
                className={cn(
                  "min-w-184 leading-normal [&_th]:leading-normal [&_th:last-child]:pr-3 [&_th:last-child]:text-left [&_td:last-child]:pr-3 [&_td:last-child]:text-left",
                  replacing && "opacity-60",
                )}
              >
                <TableHeader>
                  {(["candidate", "source", "interest", "stage", "next"] as const).map((key) => (
                    <TableHead id={key} isRowHeader={key === "candidate"} key={key}>
                      {t(($) => $.leads[key])}
                    </TableHead>
                  ))}
                </TableHeader>
                <TableBody
                  renderEmptyState={() => (
                    <Empty className="p-8">
                      <EmptyDescription>{t(($) => $.leads.empty)}</EmptyDescription>
                    </Empty>
                  )}
                >
                  {rows.map((row) => (
                    <TableRow
                      id={row.id}
                      key={row.id}
                      textValue={row.name}
                      onAction={disabled || replacing ? undefined : () => onSelect(row.id)}
                    >
                      <TableCell>
                        <Button
                          variant="ghost"
                          className="min-h-6 justify-start gap-2.5 p-0 text-left font-normal hover:bg-transparent"
                          isDisabled={disabled || replacing}
                          onPress={() => onSelect(row.id)}
                        >
                          <Avatar size="sm" aria-hidden="true">
                            <AvatarFallback className="group-data-[size=sm]/avatar:text-[0.625rem]">
                              {personInitials(row.name)}
                            </AvatarFallback>
                          </Avatar>
                          {row.name}
                        </Button>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{row.source}</TableCell>
                      <TableCell>{row.interest}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.stageKind === "won"
                              ? "success"
                              : row.stageKind === "lost"
                                ? "secondary"
                                : row.stageKey === "new"
                                  ? "default"
                                  : "outline"
                          }
                        >
                          {row.stageKind === "won" && <CheckIcon aria-hidden="true" />}
                          {row.stageName ?? t(($) => $.leads.noStage)}
                        </Badge>
                        {row.lossReason && (
                          <p className="text-xs leading-normal text-muted-foreground">
                            {t(($) => $.leads.lossReasons[row.lossReason!])}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="leading-[1.3]">
                        {row.nextAction ?? <span className="text-muted-foreground">-</span>}
                        {row.due && (
                          <p
                            className={cn(
                              "text-xs leading-[1.3] text-muted-foreground",
                              row.overdue && "text-(--now)",
                            )}
                          >
                            {row.due}
                          </p>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 py-2.5 pt-2.5! text-[0.8125rem] leading-normal text-muted-foreground">
              <p className="tabular-nums">{t(($) => $.leads.pageHint, { loaded: rows.length })}</p>
              {pagination}
              <p>{t(($) => $.leads.listOpenHint)}</p>
            </CardFooter>
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
