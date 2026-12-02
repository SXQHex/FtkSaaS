import { invalidateLeadPages } from "./leads-query";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { hasWorkspaceManagementScope } from "../workspace/workspace";
import { useCallback, useEffect, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { ManagementSelectorPublicApplicationReviewV1 } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { capturePrivateReadback } from "../../lib/cache-invalidation";

import { readOverviewWork } from "../overview/overview-work";
import { LeadsView, type LeadTab } from "@/components/leads-view";
import { LeadFollowups, type LeadFollowupRow } from "@/components/lead-followups";
import { LeadFollowupCandidatePicker } from "@/components/lead-followup-picker";
import type { LeadActivityAction } from "./lead-draft";
import { LeadEditor, type LeadTarget } from "./lead-editor";
import { ApplicationEditor } from "./application-editor";
import { PersonFollowupDialog } from "./person-followup-dialog";
import {
  LeadFollowupPicker,
  type LeadFollowupKind,
  LeadActivitiesView,
  LeadApplicationsView,
} from "@/components/lead-lists";
import {
  readLeadsPage,
  readApplicationsPage,
  readLeadAssignees,
  readLeadFollowups,
  readSourceFollowups,
} from "./leads-read";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
const applicationStates = {
  open: ["pending"],
  completed: ["reviewed", "closed"],
} satisfies Record<
  string,
  NonNullable<ManagementSelectorPublicApplicationReviewV1["key"]["states"]>
>;
export function LeadsContent({
  scope,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
}) {
  const { t } = useTranslation(),
    router = useRouter(),
    navigate = useNavigate(),
    queries = useQueryClient();
  const [tab, setTab] = useState<LeadTab>("board"),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [cursors, setCursors] = useState<({ token: string; pipeline: boolean } | undefined)[]>([
      undefined,
    ]),
    [index, setIndex] = useState(0),
    [appCursors, setAppCursors] = useState<(string | undefined)[]>([undefined]),
    [appIndex, setAppIndex] = useState(0),
    [appFilter, setAppFilter] = useState<keyof typeof applicationStates>("open"),
    [followupCursors, setFollowupCursors] = useState<(string | undefined)[]>([undefined]),
    [followupIndex, setFollowupIndex] = useState(0),
    [followupKind, setFollowupKind] = useState<LeadFollowupKind>("manual"),
    [pickingFollowup, setPickingFollowup] = useState(false),
    [target, setTarget] = useState<LeadTarget | null | undefined>(),
    [application, setApplication] = useState<string>(),
    [personFollowup, setPersonFollowup] = useState<{
      id: string;
      personId: string;
      name: string;
    }>(),
    [locked, setLocked] = useState(false),
    [owner, setOwner] = useState(""),
    [stageFilter, setStageFilter] = useState("all");
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const current =
    (!workspace.isError || preservePending) &&
    workspace.data?.selected?.id === scope.orgId &&
    workspace.data.centers.some((row) => row.id === scope.centerId && row.accessible)
      ? workspace.data
      : undefined;
  const timezone = current?.centers.find((row) => row.id === scope.centerId)?.timezone;
  const canReview = !workspace.isError && hasWorkspaceManagementScope(current, scope.centerId);
  const onLocked = useCallback((value: boolean) => setLocked(value), []);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    if (locked) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setCursors([undefined]);
      setIndex(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, locked]);
  const assignees = useInfiniteQuery({
    queryKey: ["lead-assignees", scope.accountId, scope.orgId, scope.centerId],
    initialPageParam: undefined as string | undefined,
    queryFn: (context) => readLeadAssignees(scope, context.pageParam, context),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: Boolean(current),
    retry: false,
  });
  const owners =
    !assignees.isError && current
      ? (assignees.data?.pages.flatMap((page) => page.items) ?? [])
      : [];
  const filters = {
    ...(stageFilter !== "all" ? { stage: stageFilter } : {}),
    ...(owner ? { assignedTo: owner === "unassigned" ? null : owner } : {}),
  };
  const leads = useQuery({
    queryKey: [
      "leads",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      query,
      filters,
      cursors[index],
    ],
    queryFn: (context) =>
      readLeadsPage(
        scope,
        query,
        cursors[index]?.token,
        filters,
        cursors[index]?.pipeline,
        context,
      ),
    enabled: Boolean(current),
    retry: false,
  });
  const followupCandidates = useInfiniteQuery({
    queryKey: ["leads", scope.accountId, scope.orgId, scope.centerId, "followup-candidates"],
    initialPageParam: undefined as { cursor: string; pipeline: boolean } | undefined,
    queryFn: (context) =>
      readLeadsPage(scope, "", context.pageParam?.cursor, {}, context.pageParam?.pipeline, context),
    getNextPageParam: (page) =>
      page.next_cursor ? { cursor: page.next_cursor, pipeline: page.pipelineAvailable } : undefined,
    enabled: Boolean(current) && pickingFollowup,
    refetchOnMount: "always",
    retry: false,
  });
  const selectableFollowupCandidates =
    !current || followupCandidates.isError
      ? []
      : [
          ...new Map(
            followupCandidates.data?.pages.flatMap((page) =>
              page.items.filter((row) => row.state === "open").map((row) => [row.id, row] as const),
            ),
          ).values(),
        ];
  const followups = useQuery({
    queryKey: [
      "lead-followups",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      owner,
      followupCursors[followupIndex],
    ],
    queryFn: (context) =>
      readLeadFollowups(scope, followupCursors[followupIndex], filters.assignedTo, context),
    enabled: Boolean(current) && tab === "tasks" && followupKind === "manual",
    retry: false,
  });
  const sourceFollowups = useQuery({
    queryKey: [
      "lead-source-followups",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      followupKind,
      followupCursors[followupIndex],
    ],
    queryFn: (context) => {
      if (followupKind === "manual") throw Error("FOLLOWUP_KIND_UNAVAILABLE");
      return readSourceFollowups(scope, followupKind, followupCursors[followupIndex], context);
    },
    enabled: Boolean(current) && tab === "tasks" && followupKind !== "manual",
    retry: false,
  });
  const tasks = followupKind === "manual" ? followups : sourceFollowups;
  const applications = useQuery({
    queryKey: [
      "lead-applications",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      appFilter,
      appCursors[appIndex],
    ],
    queryFn: (context) =>
      readApplicationsPage(
        scope,
        appCursors[appIndex],
        undefined,
        applicationStates[appFilter],
        context,
      ),
    enabled: Boolean(current) && tab === "apps",
    retry: false,
  });
  const workSummary = useQuery({
    queryKey: ["lead-work-summary", scope.accountId, scope.orgId, scope.centerId],
    queryFn: async (context) => (await readOverviewWork(scope, undefined, 1, context)).summary,
    enabled: Boolean(current),
    refetchOnMount: "always",
    retry: false,
  });
  useEffect(() => {
    const error =
      leads.error ?? assignees.error ?? tasks.error ?? applications.error ?? workSummary.error;
    if (
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
      (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
    )
      void router.invalidate();
  }, [leads.error, assignees.error, tasks.error, applications.error, workSummary.error, router]);
  const work =
    current && !workSummary.isError && !workSummary.isFetching ? workSummary.data : undefined;
  const data = leads.isError && !preservePending ? undefined : leads.data;
  const advanced = (data?.pipelineAvailable ?? cursors[index]?.pipeline) !== false;
  const activeTab = !advanced && tab === "board" ? "list" : tab;

  const date = (instant: string) =>
    new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(instant));
  const leadDay =
    timezone && data
      ? new Intl.DateTimeFormat("sv-SE", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          timeZone: timezone,
        })
      : undefined;
  const currentDay = leadDay && data ? leadDay.format(new Date(data.as_of)) : undefined;
  const dueDay = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
  });
  const dueWeekday = new Intl.DateTimeFormat("tr-TR", { weekday: "short", timeZone: timezone });
  const sourceName = (source: string) =>
    source === "manual"
      ? t(($) => $.leads.sources.manual)
      : source === "phone"
        ? t(($) => $.leads.sources.phone)
        : source === "whatsapp"
          ? t(($) => $.leads.sources.whatsapp)
          : source;
  async function refresh() {
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateLeadPages(queries, scope);
    assertCurrent();
    await queries.fetchQuery({
      queryKey: ["leads", scope.accountId, scope.orgId, scope.centerId, query, filters, undefined],
      queryFn: () => readLeadsPage(scope, query, undefined, filters),
      staleTime: 0,
      retry: false,
    });
    assertCurrent();
    if (tab === "tasks") {
      if (followupKind === "manual") {
        await queries.fetchQuery({
          queryKey: [
            "lead-followups",
            scope.accountId,
            scope.orgId,
            scope.centerId,
            owner,
            undefined,
          ],
          queryFn: () => readLeadFollowups(scope, undefined, filters.assignedTo),
          staleTime: 0,
          retry: false,
        });
      } else {
        await queries.fetchQuery({
          queryKey: [
            "lead-source-followups",
            scope.accountId,
            scope.orgId,
            scope.centerId,
            followupKind,
            undefined,
          ],
          queryFn: () => readSourceFollowups(scope, followupKind, undefined),
          staleTime: 0,
          retry: false,
        });
      }
    }
    if (tab === "apps" && !applications.isError) {
      await queries.fetchQuery({
        queryKey: [
          "lead-applications",
          scope.accountId,
          scope.orgId,
          scope.centerId,
          appFilter,
          undefined,
        ],
        queryFn: () =>
          readApplicationsPage(scope, undefined, undefined, applicationStates[appFilter]),
        staleTime: 0,
        retry: false,
      });
    }
    assertCurrent();
    const summary = await workSummary.refetch();
    if (
      summary.error &&
      !(
        summary.error instanceof BackendError &&
        ["FORBIDDEN", "PLAN_FEATURE_UNAVAILABLE"].includes(summary.error.code)
      )
    )
      throw summary.error;
    assertCurrent();
    setCursors([undefined]);
    setIndex(0);
    setFollowupCursors([undefined]);
    setFollowupIndex(0);
    setAppCursors([undefined]);
    setAppIndex(0);
  }
  const rows = (data?.items ?? []).map((row) => {
    const dueAt = row.due_followup ? new Date(row.due_followup) : null;
    const day = dueAt && leadDay && row.state === "open" ? leadDay.format(dueAt) : null;
    const overdue = Boolean(day && currentDay && day < currentDay);
    const shortDate = dueAt ? `${dueWeekday.format(dueAt)} ${dueDay.format(dueAt)}` : null;
    const due =
      shortDate && overdue
        ? t(($) => $.leads.overdueDate, { date: shortDate })
        : shortDate && day && day === currentDay
          ? t(($) => $.leads.todayDate, { date: shortDate })
          : shortDate;
    return {
      id: row.id,
      name: row.display_name ?? t(($) => $.leads.unknownPerson),
      source: sourceName(row.source),
      interest: row.interest,
      stageKey: row.pipeline?.stage.key ?? null,
      stageName: row.pipeline?.stage.name ?? null,
      stageKind: row.pipeline?.stage.kind ?? null,
      lossReason: row.pipeline?.loss_reason ?? null,
      assignedName: row.assigned_to ? (row.assigned_name ?? t(($) => $.leads.unknownPerson)) : null,
      nextAction: row.due_followup ? t(($) => $.leads.activityKinds.followup) : null,
      due,
      overdue,
      tags: row.pipeline?.tags.map((tag) => tag.name) ?? [],
      movable: row.state === "open",
    };
  });
  const followupDays = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone });
  const followupToday = followups.data?.as_of
    ? Date.parse(followupDays.format(new Date(followups.data.as_of)))
    : 0;
  const shortFollowupDate = (instant: string) => {
    const value = new Date(instant);
    return `${dueWeekday.format(value)} ${dueDay.format(value)}`;
  };
  const followupRows: LeadFollowupRow[] =
    timezone && followups.data
      ? followups.data.items.map((row) => {
          const difference =
            (Date.parse(followupDays.format(new Date(row.due_at))) - followupToday) / 86_400_000;
          const group =
            difference < 0
              ? "late"
              : difference === 0
                ? "today"
                : difference <= 6
                  ? "week"
                  : "later";
          const label = shortFollowupDate(row.due_at);
          const candidate = t(($) => $.leads.candidate);
          // The followup projection has no stage field. Use a stage only when it
          // is present in the currently authorized candidate directory.
          const stage = rows.find((lead) => lead.id === row.lead_id)?.stageName;
          return {
            id: row.activity_id,
            name: row.display_name,
            kind: t(($) => $.leads.activityKinds.followup),
            subject: stage ? `${candidate} · ${stage}` : candidate,
            note: row.note,
            due:
              group === "late"
                ? t(($) => $.leads.overdueDate, { date: label })
                : group === "today"
                  ? t(($) => $.leads.todayDate, { date: label })
                  : label,
            owner: row.assigned_name,
            group,
            completedAt: row.completed_at,
            completedLabel: row.completed_at ? shortFollowupDate(row.completed_at) : null,
          };
        })
      : [];
  function openFollowup(id: string, activity: boolean, action?: LeadActivityAction) {
    if (locked || followups.isFetching || followups.isError) return;
    const row = followups.data?.items.find((row) => row.activity_id === id);
    if (!row) return;
    setTarget({
      id: row.lead_id,
      personId: row.person_id,
      name: row.display_name,
      ...(activity
        ? { activityId: row.activity_id, mode: "activity", activityAction: action }
        : {}),
    });
  }
  function select(id: string, mode?: "stage", stage?: string) {
    if (locked || leads.isError) return;
    const row = data?.items.find((row) => row.id === id);
    if (!row) return;
    setTarget({
      id: row.id,
      personId: row.person_id,
      name: rows.find((item) => item.id === row.id)?.name ?? t(($) => $.leads.candidate),
      mode,
      stage,
    });
  }
  return (
    <>
      <LeadsView
        rows={rows}
        stages={data?.pipeline_catalog?.stages ?? []}
        pipelineSummary={data?.pipeline_summary}
        showLateCounts={index === 0 && data?.next_cursor === null}
        summary={data?.summary}
        tab={activeTab}
        pendingCounts={{
          tasks: work?.crm_followup,
          apps: canReview ? work?.application_review : undefined,
        }}
        advanced={advanced}
        onTab={(value) => {
          if (!locked) setTab(value);
        }}
        search={search}
        onSearch={activeTab === "board" || activeTab === "list" ? setSearch : undefined}
        owner={tab === "tasks" && followupKind !== "manual" ? "" : owner}
        owners={owners}
        onOwner={
          assignees.isError || tab === "apps" || (tab === "tasks" && followupKind !== "manual")
            ? undefined
            : (value) => {
                if (!locked) {
                  setOwner(value);
                  setFollowupCursors([undefined]);
                  setFollowupIndex(0);
                  setCursors([undefined]);
                  setIndex(0);
                }
              }
        }
        stageFilter={stageFilter}
        onStageFilter={(value) => {
          if (!locked) {
            setStageFilter(value);
            setCursors([undefined]);
            setIndex(0);
          }
        }}
        filtersAvailable={!!data?.pipeline_catalog}
        ownerActions={
          assignees.isError ? (
            <Button
              variant="outline"
              isDisabled={locked || assignees.isFetching}
              onPress={() => void assignees.refetch()}
            >
              {t(($) => $.auth.retry)}
            </Button>
          ) : assignees.hasNextPage ? (
            <Button
              variant="outline"
              isDisabled={locked || assignees.isFetching}
              onPress={() => void assignees.fetchNextPage()}
            >
              {t(($) => $.people.next)}
            </Button>
          ) : undefined
        }
        disabled={locked || !current}
        onSelect={(id) => select(id)}
        onStage={advanced ? (id, stage) => select(id, "stage", stage) : undefined}
        onAdd={!leads.isError && current ? () => setTarget(null) : undefined}
        notice={
          <>
            {leads.isPending && <p role="status">{t(($) => $.leads.loading)}</p>}
            {(leads.isError || !current) && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(($) => $.leads.readFailed)}{" "}
                  <Button
                    variant="outline"
                    isDisabled={locked}
                    onPress={() => void leads.refetch()}
                  >
                    {t(($) => $.auth.retry)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </>
        }
        pagination={
          index > 0 || data?.next_cursor ? (
            <div className="flex flex-wrap gap-2">
              {index > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={locked || leads.isFetching}
                  onPress={() => setIndex((value) => value - 1)}
                >
                  {t(($) => $.people.previous)}
                </Button>
              )}
              {data?.next_cursor && (
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={locked || leads.isFetching || leads.isError}
                  onPress={() => {
                    const next = data?.next_cursor;
                    if (next && data) {
                      setCursors([
                        ...cursors.slice(0, index + 1),
                        { token: next, pipeline: data.pipelineAvailable },
                      ]);
                      setIndex(index + 1);
                    }
                  }}
                >
                  {t(($) => $.people.next)}
                </Button>
              )}
            </div>
          ) : undefined
        }
        onAddFollowup={
          current && timezone && !leads.isError ? () => setPickingFollowup(true) : undefined
        }
        tasks={
          <div className="flex flex-col gap-3 pt-3">
            {(followupKind === "renewal_due" || followupKind === "inactive_student") && (
              <p className="text-sm text-muted-foreground">
                {t(($) => $.leads.followupSourceHint)}
              </p>
            )}
            {tasks.isError || !current ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>
                  {t(($) => $.leads.readFailed)}
                  {current && (
                    <Button
                      variant="outline"
                      isDisabled={locked}
                      onPress={() => void tasks.refetch()}
                    >
                      {t(($) => $.people.refresh)}
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            ) : followupKind === "manual" && followups.data && timezone ? (
              <LeadFollowups
                rows={followupRows}
                disabled={locked || followups.isFetching}
                onPerson={(id) => openFollowup(id, false)}
                onActivity={(id, action) => openFollowup(id, true, action)}
              />
            ) : tasks.data ? (
              <LeadActivitiesView
                showOutcome={false}
                showHint={false}
                disabled={locked || tasks.isFetching}
                rows={(sourceFollowups.data?.items ?? []).map((row) => ({
                  id: row.id,
                  name: row.name ?? t(($) => $.leads.unknownPerson),
                  kind: t(($) => $.leads.followupKinds[followupKind]),
                  note: null,
                  due: date(row.due_at),
                  outcome: null,
                  owner: row.assigned_to
                    ? (row.assignedName ?? t(($) => $.leads.unknownPerson))
                    : null,
                }))}
                onOpen={(id) => {
                  if (locked || tasks.isFetching) return;
                  const row = sourceFollowups.data?.items.find((row) => row.id === id);
                  if (!row) return;
                  if (followupKind === "automation_followup") {
                    const name = row.name ?? t(($) => $.leads.unknownPerson);
                    if (row.lead_id)
                      setTarget({
                        id: row.lead_id,
                        personId: row.person_id,
                        name,
                        activityId: row.id,
                        mode: "activity",
                      });
                    else setPersonFollowup({ id: row.id, personId: row.person_id, name });
                  } else
                    void navigate({
                      to: "/o/$orgId/c/$centerId/people/$personId",
                      params: {
                        orgId: scope.orgId,
                        centerId: scope.centerId,
                        personId: row.person_id,
                      },
                    });
                }}
              />
            ) : (
              <p>{t(($) => $.leads.loading)}</p>
            )}
            {(followupIndex > 0 || tasks.data?.next_cursor) && (
              <div className="flex flex-wrap gap-2">
                {followupIndex > 0 && (
                  <Button
                    variant="outline"
                    isDisabled={locked || tasks.isFetching}
                    onPress={() => setFollowupIndex((value) => value - 1)}
                  >
                    {t(($) => $.people.previous)}
                  </Button>
                )}
                {tasks.data?.next_cursor && (
                  <Button
                    variant="outline"
                    isDisabled={locked || tasks.isFetching || tasks.isError}
                    onPress={() => {
                      const next = tasks.data?.next_cursor;
                      if (next) {
                        setFollowupCursors([...followupCursors.slice(0, followupIndex + 1), next]);
                        setFollowupIndex(followupIndex + 1);
                      }
                    }}
                  >
                    {t(($) => $.people.next)}
                  </Button>
                )}
              </div>
            )}
            {advanced && (
              <LeadFollowupPicker
                value={followupKind}
                disabled={locked}
                onChange={(value) => {
                  if (!locked) {
                    setFollowupKind(value);
                    setFollowupCursors([undefined]);
                    setFollowupIndex(0);
                  }
                }}
              />
            )}
          </div>
        }
        applications={
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-3">
              <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
                {appFilter === "open" && work
                  ? t(($) => $.leads.openApplications, {
                      value: work.application_review.toLocaleString("tr-TR"),
                    })
                  : t(($) => $.leads.applicationFilters[appFilter])}
              </p>
              <ToggleGroup
                aria-label={t(($) => $.leads.applicationFilterLabel)}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={new Set([appFilter])}
                isDisabled={locked}
                onSelectionChange={(keys) => {
                  const filter = [...keys][0];
                  if (filter === "open" || filter === "completed") {
                    setAppFilter(filter);
                    setAppCursors([undefined]);
                    setAppIndex(0);
                  }
                }}
                variant="segmented"
                size="segmented"
                spacing={0.5}
                className="ml-auto"
              >
                <ToggleGroupItem id="open">
                  {t(($) => $.leads.applicationFilters.open)}
                </ToggleGroupItem>
                <ToggleGroupItem id="completed">
                  {t(($) => $.leads.applicationFilters.completed)}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            {applications.isPending ? (
              <p role="status">{t(($) => $.leads.loading)}</p>
            ) : applications.isError ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(($) => $.leads.applicationReadFailed)}{" "}
                  <Button
                    variant="outline"
                    isDisabled={locked}
                    onPress={() => void applications.refetch()}
                  >
                    {t(($) => $.auth.retry)}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : (
              <LeadApplicationsView
                rows={(applications.data?.items ?? []).map((row) => {
                  const intake = row.values.contact_intake ?? row.values.intake;
                  return {
                    id: row.id,
                    name: intake?.display_name ?? row.values.contact ?? t(($) => $.leads.applicant),
                    contact: intake?.email || intake?.phone || null,
                    interest: intake?.interest ?? "—",
                    submitted: row.values.received_at ? date(row.values.received_at) : "—",
                    consent: intake?.consents.length ?? null,
                    suggestions: row.values.phone_matches?.length ?? null,
                    state: row.state,
                  };
                })}
                onOpen={(id) => {
                  if (!locked) setApplication(id);
                }}
                disabled={locked}
              />
            )}
            {(appIndex > 0 || applications.data?.next_cursor) && (
              <div className="flex flex-wrap gap-2">
                {appIndex > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    isDisabled={locked || applications.isFetching}
                    onPress={() => setAppIndex((value) => value - 1)}
                  >
                    {t(($) => $.people.previous)}
                  </Button>
                )}
                {applications.data?.next_cursor && (
                  <Button
                    variant="outline"
                    size="sm"
                    isDisabled={locked || applications.isFetching || applications.isError}
                    onPress={() => {
                      const cursor = applications.data?.next_cursor;
                      if (cursor) {
                        setAppCursors([...appCursors.slice(0, appIndex + 1), cursor]);
                        setAppIndex(appIndex + 1);
                      }
                    }}
                  >
                    {t(($) => $.people.next)}
                  </Button>
                )}
              </div>
            )}
          </div>
        }
      />
      {pickingFollowup && current && timezone && (
        <LeadFollowupCandidatePicker
          candidates={selectableFollowupCandidates.map((row) => ({
            id: row.id,
            name: row.display_name ?? t(($) => $.leads.unknownPerson),
          }))}
          pending={followupCandidates.isFetching || !followupCandidates.isFetchedAfterMount}
          failed={followupCandidates.isError}
          onClose={() => setPickingFollowup(false)}
          onRetry={() => void followupCandidates.refetch()}
          onMore={
            followupCandidates.hasNextPage
              ? () => void followupCandidates.fetchNextPage()
              : undefined
          }
          onSelect={(id) => {
            const row = selectableFollowupCandidates.find((row) => row.id === id);
            if (!row || locked || followupCandidates.isFetching) return;
            setPickingFollowup(false);
            setTarget({
              id: row.id,
              personId: row.person_id,
              name: row.display_name ?? t(($) => $.leads.unknownPerson),
              mode: "activity",
              activityAction: "add",
            });
          }}
        />
      )}
      {personFollowup && current && timezone && (
        <PersonFollowupDialog
          key={personFollowup.id}
          scope={scope}
          followup={personFollowup}
          formatDate={date}
          onClose={() => setPersonFollowup(undefined)}
        />
      )}
      {target !== undefined && timezone && (
        <LeadEditor
          key={target?.id ?? "new"}
          scope={scope}
          target={target}
          catalog={data?.pipeline_catalog}
          advanced={advanced}
          owners={owners}
          assignmentWritable={
            canReview && assignees.isSuccess && !assignees.isFetching && !assignees.isError
          }
          timezone={timezone}
          onClose={() => setTarget(undefined)}
          onSaved={refresh}
          onLockChange={onLocked}
        />
      )}
      {application && (
        <ApplicationEditor
          key={application}
          scope={scope}
          id={application}
          canReview={canReview}
          onClose={() => setApplication(undefined)}
          onSaved={refresh}
          onLockChange={onLocked}
        />
      )}
    </>
  );
}
