import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CardHeader, CardTitle } from "@ftksaas/ui/components/card";
import { Tabs, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Switch } from "@ftksaas/ui/components/switch";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import {
  AutomationAddButton,
  AutomationCardFooter,
  AutomationPageHeader,
  AutomationTableCard,
  AutomationTabsList,
  AutomationCardStatus,
  AutomationLastJobCell,
  AutomationRetryBanner,
  AutomationRowActions,
  AutomationTabTrigger,
  AutomationWhenCell,
  type AutomationJobTone as JobBadgeTone,
  AutomationJobStateCell,
} from "../../components/automation-parts";
import { StateView } from "../states/state-view";
import type { AutomationScreenState } from "./automation-query";
import {
  type AutomationActionCell,
  type AutomationJobTone,
  type AutomationLastJobCell as AutomationLastJobModel,
  type AutomationRowModel,
  type AutomationSegmentCell,
} from "./automation-presentation";
export type AutomationTab = "automations" | "segments" | "jobs";
/** Otomasyonlar sekmesi: useAutomationDirectory + useAutomationToggle çıktısının görünür kısmı. */
export interface AutomationTabModel {
  state: AutomationScreenState;
  rows: AutomationRowModel[] | null;
  displayEnabled: (id: string, readEnabled: boolean) => boolean;
  footer: { total: number; enabled: number } | null;
  /** Yalnız birden fazla native sayfa varken verilir. */
  pagination?: ReactNode;
  onRetryRead: () => void;
}
const jobTone: Record<AutomationJobTone, JobBadgeTone> = {
  ok: "ok",
  bad: "bad",
  soft: "soft",
  neutral: "partial",
};
function AutomationRowsState({
  state,
  onRetry,
}: {
  state: AutomationScreenState;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (state === "forbidden") return <StateView kind="forbidden" compact headingLevel={2} />;
  if (state === "plan-denied") return <StateView kind="planUnavailable" compact headingLevel={2} />;
  if (state === "error")
    return (
      <StateView
        kind="error"
        compact
        headingLevel={2}
        description={t(($) => $.automation.readError)}
        actions={
          <Button variant="outline" onPress={onRetry}>
            {t(($) => $.auth.retry)}
          </Button>
        }
      />
    );
  return <StateView kind="loading" compact headingLevel={2} />;
}
export interface SegmentRow {
  id: string;
  name: string;
  /** One soft badge per condition (target .badge.soft). */
  conditions: string[];
  /** XREQ-089 #10 list_summary; null count = not computed for this center, undefined = not sent. */
  summary?: { members: number | null; usedBy: { names: string[]; total: number } };
}
export interface AutomationJobRow {
  id: string;
  automationId: string;
  automation: string;
  when: string;
  initiator: string;
  state: string;
  tone: AutomationJobTone;
  result?: { label: string; id: string };
  targets: string;
  emailAccepted: string;
  delivery: string;
  canRetry: boolean;
}
/** XREQ-089 #13: one run (one manual start or one scheduled discovery round in a center). */
export interface AutomationRunRow {
  id: string;
  automation: string;
  when: string;
  initiator: string;
  state: string;
  tone: AutomationJobTone;
  retryable: boolean;
  targets: number;
  /** "kabul / iş" or "–" when the action sends no email. */
  emailAccepted: string;
  /** "teslim / kabul" or "–"; waiting marks accepted mail without delivery evidence yet. */
  delivery: { value: string; waiting: boolean };
}
export function AutomationView({
  tab,
  onTab,
  automations,
  counts,
  retryableJobs,
  addHidden = false,
  segments,
  jobs,
  reportsLink,
  onAdd,
  onEdit,
  onSegment,
  onToggle,
  onRunNow,
  onRetry,
  locked = false,
  notice,
  pagination,
  jobsPlaceholder,
  onDiscover,
  jobSummary,
  runs = null,
  runsPagination,
  runsPlaceholder,
  onRunDetail,
  runFilter,
  initialLoading = false,
}: {
  tab: AutomationTab;
  onTab: (value: AutomationTab) => void;
  automations: AutomationTabModel;
  /** Sekme sayaçları; null sayaç çizmez. */
  counts: Record<AutomationTab, number | null>;
  /** Kesin ve sıfırdan büyükse yeniden denenebilir iş uyarısı. */
  retryableJobs: number | null;
  addHidden?: boolean;
  segments: SegmentRow[] | null;
  jobs: AutomationJobRow[] | null;
  reportsLink?: ReactNode;
  onAdd?: () => void;
  onEdit: (id: string) => void;
  onSegment: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  /** "Şimdi çalıştır": opens the run preview dialog; omitted hides the row button. */
  onRunNow?: (id: string) => void;
  onRetry: (automationId: string, id: string) => void;
  locked?: boolean;
  notice?: ReactNode;
  pagination?: ReactNode;
  jobsPlaceholder?: ReactNode;
  onDiscover?: (id: string, mode: "matches" | "automations") => void;
  jobSummary?: ReactNode;
  /** XREQ-089 #13 discovery:runs rows; null while unread. */
  runs?: AutomationRunRow[] | null;
  runsPagination?: ReactNode;
  runsPlaceholder?: ReactNode;
  /** "Ayrıntı": narrows the job list below to this run's person lines (jobs run_id). */
  onRunDetail?: (id: string) => void;
  /** Active run filter notice with its clear button, shown above the job list. */
  runFilter?: ReactNode;
  /** First read of the directory or the scope retry summary is still running (OT-AP01). */
  initialLoading?: boolean;
}) {
  const { t } = useTranslation();
  const usedByText = (cell: { names: string[]; total: number }) =>
    cell.total > cell.names.length
      ? t(($) => $.automation.segmentUsedMore, {
          names: cell.names.join(", "),
          count: cell.total - cell.names.length,
        })
      : cell.names.join(", ");
  const segmentText = (cell: AutomationSegmentCell) => {
    if (cell.kind === "named") return cell.name;
    if (cell.kind === "none") return t(($) => $.automation.segmentCell.none);
    if (cell.kind === "loading") return t(($) => $.automation.segmentCell.loading);
    return t(($) => $.automation.segmentCell.unresolved);
  };
  const actionText = (cell: AutomationActionCell) => {
    if (cell.kind === "followup")
      return cell.assignee.kind === "named"
        ? t(($) => $.automation.actionCell.followupAssigned, {
            text: cell.text,
            assignee: cell.assignee.name,
          })
        : t(($) => $.automation.actionCell.followup, { text: cell.text });
    if (cell.kind === "inbox")
      return cell.title
        ? t(($) => $.automation.actionCell.inboxTitled, { title: cell.title })
        : t(($) => $.automation.actionCell.inbox);
    return cell.template.kind === "named"
      ? t(($) => $.automation.actionCell.emailTemplate, { template: cell.template.name })
      : t(($) => $.automation.actionCell.email);
  };
  const lastJobCell = (cell: AutomationLastJobModel) => {
    if (cell.kind === "run")
      return {
        time: cell.at,
        status: {
          label: t(($) => $.automation.runStates[cell.state]),
          tone: jobTone[cell.tone],
        },
        emptyLabel: t(($) => $.automation.neverRun),
      };
    if (cell.kind !== "job")
      return {
        emptyLabel:
          cell.kind === "never" ? t(($) => $.automation.neverRun) : t(($) => $.automation.unknown),
      };
    const { state } = cell;
    return {
      time: cell.at ?? undefined,
      status: { label: t(($) => $.automation.jobStates[state]), tone: jobTone[cell.tone] },
      emptyLabel: t(($) => $.automation.neverRun),
    };
  };
  const empty = (
    <Empty>
      <EmptyDescription>{t(($) => $.automation.empty)}</EmptyDescription>
    </Empty>
  );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AutomationPageHeader
        title={t(($) => $.automation.title)}
        description={t(($) => $.automation.description)}
        actions={
          tab !== "jobs" &&
          !addHidden && (
            <AutomationAddButton
              label={
                tab === "segments" ? t(($) => $.automation.addSegment) : t(($) => $.automation.add)
              }
              isDisabled={locked || !onAdd}
              onPress={onAdd}
            />
          )
        }
      />
      {initialLoading ? (
        // OT-AP01: the banner, tab pills and table arrive together, so nothing already drawn
        // shifts when the directory and the scope retry summary are read.
        <StateView kind="loading" compact headingLevel={2} />
      ) : (
        <>
          {retryableJobs !== null && (
            <AutomationRetryBanner
              action={{
                label: t(($) => $.automation.goToJobs),
                isDisabled: locked,
                onPress: () => onTab("jobs"),
              }}
            >
              {t(($) => $.automation.retryBanner, { count: retryableJobs })}
            </AutomationRetryBanner>
          )}
          {notice}
          <Tabs
            selectedKey={tab}
            onSelectionChange={(key) => {
              if (!locked && ["automations", "segments", "jobs"].includes(String(key)))
                onTab(key as AutomationTab);
            }}
          >
            <AutomationTabsList aria-label={t(($) => $.automation.tabsLabel)}>
              {(["automations", "segments", "jobs"] as const).map((key) => (
                <AutomationTabTrigger
                  key={key}
                  id={key}
                  label={t(($) => $.automation.tabs[key])}
                  count={counts[key] ?? undefined}
                  isDisabled={locked}
                />
              ))}
            </AutomationTabsList>
            <TabsContent id="automations">
              <AutomationTableCard
                header={
                  <CardHeader className="sr-only">
                    <CardTitle>{t(($) => $.automation.tabs.automations)}</CardTitle>
                  </CardHeader>
                }
                footer={
                  <AutomationCardFooter>
                    {automations.footer && (
                      <AutomationCardStatus>
                        {t(($) => $.automation.footerCount, automations.footer)}
                      </AutomationCardStatus>
                    )}
                    <AutomationCardStatus>
                      {t(($) => $.automation.manualRunHint)}
                    </AutomationCardStatus>
                    {automations.pagination}
                  </AutomationCardFooter>
                }
              >
                {automations.rows === null ? (
                  <AutomationRowsState
                    state={automations.state}
                    onRetry={automations.onRetryRead}
                  />
                ) : (
                  <Table
                    aria-label={t(($) => $.automation.tabs.automations)}
                    scrollRegionLabel={t(($) => $.automation.tabs.automations)}
                    className="min-w-176"
                  >
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.automation.columns.automation)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.when)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.action)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.lastJob)}</TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.operation)}
                      </TableHead>
                      <TableHead className="last:pr-3 last:text-left">
                        {t(($) => $.automation.columns.enabled)}
                      </TableHead>
                    </TableHeader>
                    <TableBody renderEmptyState={() => empty}>
                      {automations.rows.map((row) => (
                        <TableRow key={row.id} id={row.id}>
                          <TableCell>
                            <span className="font-medium">{row.name}</span>
                          </TableCell>
                          <TableCell>
                            <AutomationWhenCell
                              segment={segmentText(row.segment)}
                              trigger={
                                row.trigger.offsetDays === null
                                  ? t(($) => $.automation.triggers[row.trigger.kind])
                                  : t(($) => $.automation.triggerDays, {
                                      trigger: t(($) => $.automation.triggers[row.trigger.kind]),
                                      count: row.trigger.offsetDays,
                                    })
                              }
                            />
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            {actionText(row.action)}
                          </TableCell>
                          <TableCell>
                            <AutomationLastJobCell {...lastJobCell(row.lastJob)} />
                          </TableCell>
                          {/* Two enabled buttons: when the grid's roving tab stop lands on this cell,
                            its free area must stay 24px tall (WCAG 2.5.8, axe target-size). */}
                          <TableCell className="pb-6">
                            <AutomationRowActions
                              edit={{
                                label: t(($) => $.automation.edit),
                                isDisabled: locked,
                                onPress: () => onEdit(row.id),
                              }}
                              run={
                                onRunNow
                                  ? {
                                      label: t(($) => $.automation.runNow),
                                      isDisabled: locked,
                                      onPress: () => onRunNow(row.id),
                                    }
                                  : undefined
                              }
                            />
                          </TableCell>
                          <TableCell className="last:pr-3 last:text-left">
                            <Switch
                              aria-label={t(($) => $.automation.toggleFor, { name: row.name })}
                              size="lg"
                              isSelected={automations.displayEnabled(row.id, row.enabled)}
                              // OT-AP02: read-only (not disabled) while a write runs, so keyboard
                              // focus stays on the switch the user just pressed.
                              isReadOnly={locked}
                              onChange={(value) => onToggle(row.id, value)}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </AutomationTableCard>
            </TabsContent>
            <TabsContent id="segments">
              <AutomationTableCard
                header={
                  <CardHeader className="sr-only">
                    <CardTitle>{t(($) => $.automation.tabs.segments)}</CardTitle>
                  </CardHeader>
                }
                footer={
                  <AutomationCardFooter>
                    <AutomationCardStatus>
                      {t(($) => $.automation.segmentHint)}
                    </AutomationCardStatus>
                    {pagination}
                  </AutomationCardFooter>
                }
              >
                {segments === null ? (
                  <StateView kind="loading" compact headingLevel={2} />
                ) : (
                  <Table
                    aria-label={t(($) => $.automation.tabs.segments)}
                    scrollRegionLabel={t(($) => $.automation.tabs.segments)}
                    className="min-w-176"
                  >
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.automation.columns.segment)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.conditions)}</TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.members)}
                      </TableHead>
                      <TableHead>{t(($) => $.automation.columns.usedBy)}</TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.operation)}
                      </TableHead>
                    </TableHeader>
                    <TableBody renderEmptyState={() => empty}>
                      {segments.map((row) => (
                        <TableRow key={row.id} id={row.id}>
                          <TableCell>
                            <span className="font-medium">{row.name}</span>
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            <span className="flex flex-wrap gap-1">
                              {row.conditions.map((condition, index) => (
                                <Badge key={index} variant="secondary">
                                  {condition}
                                </Badge>
                              ))}
                            </span>
                          </TableCell>
                          {/* XREQ-089 #10: list_summary gives the live count and the first using
                            automations; the full lists stay one press away. Without it both are
                            read on demand. */}
                          <TableCell className="text-right tabular-nums">
                            {row.summary && row.summary.members !== null ? (
                              onDiscover ? (
                                <Button
                                  variant="link"
                                  size="sm"
                                  className="h-auto px-0 tabular-nums"
                                  isDisabled={locked}
                                  aria-label={t(($) => $.automation.segmentMembersShow, {
                                    count: row.summary.members,
                                  })}
                                  onPress={() => onDiscover(row.id, "matches")}
                                >
                                  {row.summary.members}
                                </Button>
                              ) : (
                                row.summary.members
                              )
                            ) : onDiscover ? (
                              <Button
                                variant="link"
                                size="sm"
                                className="h-auto px-0"
                                isDisabled={locked}
                                onPress={() => onDiscover(row.id, "matches")}
                              >
                                {t(($) => $.automation.discovery.matches)}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">
                                {t(($) => $.automation.unknown)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            {row.summary?.usedBy.total === 0 ? (
                              <span className="text-muted-foreground">
                                {t(($) => $.automation.segmentUnused)}
                              </span>
                            ) : row.summary ? (
                              onDiscover ? (
                                <Button
                                  variant="link"
                                  size="sm"
                                  className="h-auto px-0 text-left whitespace-normal"
                                  isDisabled={locked}
                                  aria-label={t(($) => $.automation.segmentUsageShow, {
                                    names: usedByText(row.summary.usedBy),
                                  })}
                                  onPress={() => onDiscover(row.id, "automations")}
                                >
                                  {usedByText(row.summary.usedBy)}
                                </Button>
                              ) : (
                                usedByText(row.summary.usedBy)
                              )
                            ) : onDiscover ? (
                              <Button
                                variant="link"
                                size="sm"
                                className="h-auto px-0"
                                isDisabled={locked}
                                onPress={() => onDiscover(row.id, "automations")}
                              >
                                {t(($) => $.automation.discovery.automations)}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">
                                {t(($) => $.automation.unknown)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              isDisabled={locked}
                              onPress={() => onSegment(row.id)}
                            >
                              {t(($) => $.automation.edit)}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </AutomationTableCard>
            </TabsContent>
            <TabsContent id="jobs" className="flex flex-col gap-4">
              {onRunDetail && (
                <AutomationTableCard
                  header={
                    <CardHeader className="sr-only">
                      <CardTitle>{t(($) => $.automation.runsTitle)}</CardTitle>
                    </CardHeader>
                  }
                  footer={
                    <AutomationCardFooter>
                      <AutomationCardStatus>{t(($) => $.automation.runHint)}</AutomationCardStatus>
                      {runsPagination}
                    </AutomationCardFooter>
                  }
                >
                  {runs === null ? (
                    (runsPlaceholder ?? <StateView kind="loading" compact headingLevel={2} />)
                  ) : (
                    <Table
                      aria-label={t(($) => $.automation.runsTitle)}
                      scrollRegionLabel={t(($) => $.automation.runsTitle)}
                      className="min-w-200"
                    >
                      <TableHeader>
                        <TableHead isRowHeader>{t(($) => $.automation.columns.time)}</TableHead>
                        <TableHead>{t(($) => $.automation.columns.automation)}</TableHead>
                        <TableHead>{t(($) => $.automation.columns.initiator)}</TableHead>
                        <TableHead>{t(($) => $.automation.columns.jobState)}</TableHead>
                        <TableHead className="text-right">
                          {t(($) => $.automation.columns.targets)}
                        </TableHead>
                        <TableHead className="text-right">
                          {t(($) => $.automation.columns.emailAccepted)}
                        </TableHead>
                        <TableHead className="text-right">
                          {t(($) => $.automation.columns.delivery)}
                        </TableHead>
                        <TableHead className="text-right">
                          {t(($) => $.automation.columns.operation)}
                        </TableHead>
                      </TableHeader>
                      <TableBody
                        renderEmptyState={() => (
                          <Empty>
                            <EmptyDescription>{t(($) => $.automation.noRuns)}</EmptyDescription>
                          </Empty>
                        )}
                      >
                        {runs.map((row) => (
                          <TableRow key={row.id} id={row.id}>
                            <TableCell className="tabular-nums">{row.when}</TableCell>
                            <TableCell>{row.automation}</TableCell>
                            <TableCell>{row.initiator}</TableCell>
                            <TableCell>
                              <AutomationJobStateCell
                                status={{ label: row.state, tone: jobTone[row.tone] }}
                                retryable={
                                  row.retryable ? t(($) => $.automation.retryable) : undefined
                                }
                              />
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{row.targets}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {row.emailAccepted}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {row.delivery.value}
                              {row.delivery.waiting && (
                                <span className="block text-xs text-muted-foreground">
                                  {t(($) => $.automation.email.deliveryWaiting)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                isDisabled={locked}
                                aria-label={t(($) => $.automation.runDetailLabel, {
                                  name: row.automation,
                                  when: row.when,
                                })}
                                onPress={() => onRunDetail(row.id)}
                              >
                                {t(($) => $.automation.runDetail)}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </AutomationTableCard>
              )}
              {runFilter}
              {jobSummary}
              <AutomationTableCard
                header={
                  <CardHeader className="sr-only">
                    <CardTitle>{t(($) => $.automation.tabs.jobs)}</CardTitle>
                  </CardHeader>
                }
                footer={
                  <AutomationCardFooter>
                    <AutomationCardStatus>{t(($) => $.automation.jobHint)}</AutomationCardStatus>
                    {reportsLink}
                    {pagination}
                  </AutomationCardFooter>
                }
              >
                {jobs === null ? (
                  (jobsPlaceholder ?? <StateView kind="loading" compact headingLevel={2} />)
                ) : (
                  <Table
                    aria-label={t(($) => $.automation.tabs.jobs)}
                    scrollRegionLabel={t(($) => $.automation.tabs.jobs)}
                    className="min-w-200"
                  >
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.automation.columns.time)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.automation)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.initiator)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.jobState)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.result)}</TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.targets)}
                      </TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.emailAccepted)}
                      </TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.delivery)}
                      </TableHead>
                      <TableHead className="text-right">
                        {t(($) => $.automation.columns.operation)}
                      </TableHead>
                    </TableHeader>
                    <TableBody renderEmptyState={() => empty}>
                      {jobs.map((row) => (
                        <TableRow key={row.id} id={row.id}>
                          <TableCell className="tabular-nums">{row.when}</TableCell>
                          <TableCell>{row.automation}</TableCell>
                          <TableCell>{row.initiator}</TableCell>
                          <TableCell>
                            <AutomationJobStateCell
                              status={{ label: row.state, tone: jobTone[row.tone] }}
                              retryable={
                                row.canRetry ? t(($) => $.automation.retryable) : undefined
                              }
                            />
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            {row.result ? (
                              <div className="min-w-40">
                                <p>{row.result.label}</p>
                                <p className="font-mono text-xs break-all text-muted-foreground">
                                  {row.result.id}
                                </p>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">–</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{row.targets}</TableCell>
                          <TableCell className="text-right">{row.emailAccepted}</TableCell>
                          <TableCell className="text-right">{row.delivery}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              isDisabled={locked || !row.canRetry}
                              onPress={() => onRetry(row.automationId, row.id)}
                            >
                              {t(($) => $.automation.retry)}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </AutomationTableCard>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
