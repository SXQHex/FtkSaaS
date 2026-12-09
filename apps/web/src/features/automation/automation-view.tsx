import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PlusIcon } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsContent } from "@ftksaas/ui/components/tabs";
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
  AutomationCardFooter,
  AutomationCardStatus,
  AutomationLastJobCell,
  AutomationRetryBanner,
  AutomationRowActions,
  AutomationTabTrigger,
  AutomationWhenCell,
  type AutomationJobTone as JobBadgeTone,
} from "../../components/automation-parts";
import { StateView } from "../states/state-view";
import type { AutomationScreenState } from "./automation-query";
import {
  automationUnsupported,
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
  conditions: string;
  members: string;
  usedBy: string;
}
export interface AutomationJobRow {
  id: string;
  automationId: string;
  automation: string;
  when: string;
  initiator: string;
  state: string;
  result?: { label: string; id: string };
  targets: string;
  emailAccepted: string;
  delivery: string;
  canRetry: boolean;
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
  onRetry,
  locked = false,
  notice,
  pagination,
  jobsPlaceholder,
  onDiscover,
  jobSummary,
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
  onRetry: (automationId: string, id: string) => void;
  locked?: boolean;
  notice?: ReactNode;
  pagination?: ReactNode;
  jobsPlaceholder?: ReactNode;
  onDiscover?: (id: string, mode: "matches" | "automations") => void;
  jobSummary?: ReactNode;
}) {
  const { t } = useTranslation();
  const segmentText = (cell: AutomationSegmentCell) => {
    if (cell.kind === "named") return cell.name;
    if (cell.kind === "none") return t(($) => $.automation.segmentCell.none);
    if (cell.kind === "loading") return t(($) => $.automation.segmentCell.loading);
    return t(($) => $.automation.segmentCell.unresolved);
  };
  const actionText = (cell: AutomationActionCell) => {
    if (cell.kind === "followup")
      return t(($) => $.automation.actionCell.followup, { text: cell.text });
    const kind = cell.kind;
    return t(($) => $.automation.actionCell[kind]);
  };
  const lastJobCell = (cell: AutomationLastJobModel) => {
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
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t(($) => $.automation.title)}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {t(($) => $.automation.description)}
          </p>
        </div>
        {tab !== "jobs" && !addHidden && (
          <Button isDisabled={locked || !onAdd} onPress={onAdd}>
            <PlusIcon data-icon="inline-start" aria-hidden="true" />
            {tab === "segments" ? t(($) => $.automation.addSegment) : t(($) => $.automation.add)}
          </Button>
        )}
      </header>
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
        <TabsList
          variant="segmented"
          aria-label={t(($) => $.automation.tabsLabel)}
          className="max-w-full overflow-x-auto"
        >
          {(["automations", "segments", "jobs"] as const).map((key) => (
            <AutomationTabTrigger
              key={key}
              id={key}
              label={t(($) => $.automation.tabs[key])}
              count={counts[key] ?? undefined}
              isDisabled={locked}
            />
          ))}
        </TabsList>
        <TabsContent id="automations">
          <Card>
            <CardContent>
              {automations.rows === null ? (
                <AutomationRowsState state={automations.state} onRetry={automations.onRetryRead} />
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
                        <TableCell>
                          <AutomationRowActions
                            edit={{
                              label: t(($) => $.automation.edit),
                              isDisabled: locked,
                              onPress: () => onEdit(row.id),
                            }}
                            run={{
                              label: t(($) => $.automation.runNow),
                              unavailable: !automationUnsupported.runNow.supported,
                              hint: t(($) => $.automation.nativeLimit),
                              onPress: () => {},
                            }}
                          />
                        </TableCell>
                        <TableCell className="last:pr-3 last:text-left">
                          <Switch
                            aria-label={t(($) => $.automation.toggleFor, { name: row.name })}
                            isSelected={automations.displayEnabled(row.id, row.enabled)}
                            isDisabled={locked}
                            onChange={(value) => onToggle(row.id, value)}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
            <AutomationCardFooter>
              {automations.footer && (
                <AutomationCardStatus>
                  {t(($) => $.automation.footerCount, automations.footer)}
                </AutomationCardStatus>
              )}
              <AutomationCardStatus>{t(($) => $.automation.manualRunHint)}</AutomationCardStatus>
              {automations.pagination}
            </AutomationCardFooter>
          </Card>
        </TabsContent>
        <TabsContent id="segments">
          <Card>
            <CardHeader className="sr-only">
              <CardTitle>
                <h2>{t(($) => $.automation.tabs.segments)}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {segments === null ? (
                <p>{t(($) => $.automation.loading)}</p>
              ) : (
                <div
                  role="region"
                  aria-label={t(($) => $.automation.tabs.segments)}
                  tabIndex={0}
                  className="overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Table
                    aria-label={t(($) => $.automation.tabs.segments)}
                    className="min-w-[38rem]"
                  >
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.automation.columns.segment)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.conditions)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.members)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.usedBy)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.operation)}</TableHead>
                    </TableHeader>
                    <TableBody renderEmptyState={() => empty}>
                      {segments.map((row) => (
                        <TableRow key={row.id} id={row.id}>
                          <TableCell>{row.name}</TableCell>
                          <TableCell>{row.conditions}</TableCell>
                          <TableCell>
                            {onDiscover ? (
                              <Button
                                variant="ghost"
                                isDisabled={locked}
                                onPress={() => onDiscover(row.id, "matches")}
                              >
                                {t(($) => $.automation.discovery.matches)}
                              </Button>
                            ) : (
                              row.members
                            )}
                          </TableCell>
                          <TableCell>
                            {onDiscover ? (
                              <Button
                                variant="ghost"
                                isDisabled={locked}
                                onPress={() => onDiscover(row.id, "automations")}
                              >
                                {t(($) => $.automation.discovery.automations)}
                              </Button>
                            ) : (
                              row.usedBy
                            )}
                          </TableCell>
                          <TableCell>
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
                </div>
              )}
            </CardContent>
            <CardFooter>
              <p className="text-sm text-muted-foreground">{t(($) => $.automation.segmentHint)}</p>
              {pagination}
            </CardFooter>
          </Card>
        </TabsContent>
        <TabsContent id="jobs">
          {jobSummary}
          <Card>
            <CardHeader className="sr-only">
              <CardTitle>
                <h2>{t(($) => $.automation.tabs.jobs)}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {jobs === null ? (
                (jobsPlaceholder ?? <p>{t(($) => $.automation.loading)}</p>)
              ) : (
                <div
                  role="region"
                  aria-label={t(($) => $.automation.tabs.jobs)}
                  tabIndex={0}
                  className="overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Table aria-label={t(($) => $.automation.tabs.jobs)} className="min-w-[50rem]">
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.automation.columns.time)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.automation)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.initiator)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.jobState)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.result)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.targets)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.emailAccepted)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.delivery)}</TableHead>
                      <TableHead>{t(($) => $.automation.columns.operation)}</TableHead>
                    </TableHeader>
                    <TableBody renderEmptyState={() => empty}>
                      {jobs.map((row) => (
                        <TableRow key={row.id} id={row.id}>
                          <TableCell>{row.when}</TableCell>
                          <TableCell>{row.automation}</TableCell>
                          <TableCell>{row.initiator}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{row.state}</Badge>
                          </TableCell>
                          <TableCell>
                            {row.result ? (
                              <div className="min-w-40">
                                <p>{row.result.label}</p>
                                <p className="break-all font-mono text-xs text-muted-foreground">
                                  {row.result.id}
                                </p>
                              </div>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell>{row.targets}</TableCell>
                          <TableCell>{row.emailAccepted}</TableCell>
                          <TableCell>{row.delivery}</TableCell>
                          <TableCell>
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
                </div>
              )}
            </CardContent>
            <CardFooter className="flex-wrap items-start gap-3">
              <p className="text-sm text-muted-foreground">{t(($) => $.automation.jobHint)}</p>
              {reportsLink}
              {pagination}
            </CardFooter>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
