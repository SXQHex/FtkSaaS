import { useDisplayDateTimeFormat, useDisplayTimeZone } from "../../lib/display-time-zone";
import { invalidateLeadPages, leadsKeys } from "./leads-query";
import { useLeadFollowupOutcomes } from "./use-lead-followup-outcomes";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { hasCenterPermission, hasWorkspaceManagementScope } from "../workspace/workspace";
import { useCallback, useEffect, useState } from "react";
import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { ManagementSelectorPublicApplicationReviewV1 } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { capturePrivateReadback } from "../../lib/cache-invalidation";

import { readPeoplePage } from "../people/people";
import { MemberFollowupCards, type MemberFollowupCohort } from "@/components/member-followup-cards";
import { FollowupEditor, type MemberFollowupTarget } from "@/components/followup-editor";
import { readOverviewWork } from "../overview/overview-work";
import { LeadsPagination, LeadsView, type LeadTab } from "@/components/leads-view";
import { LeadFollowups, type LeadFollowupRow } from "@/components/lead-followups";
import type { LeadAccess } from "./lead-draft";
import { LeadEditor, type LeadTarget } from "./lead-editor";
import { ApplicationEditor } from "./application-editor";
import { LeadApplicationsView } from "@/components/lead-lists";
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
  const displayDateTime = useDisplayDateTimeFormat();
  const accountTimezone = useDisplayTimeZone();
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
    [pickingFollowup, setPickingFollowup] = useState(false),
    [target, setTarget] = useState<LeadTarget | null | undefined>(),
    [application, setApplication] = useState<string>(),
    [memberFollowup, setMemberFollowup] = useState<MemberFollowupTarget>(),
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
  const followupTimezone = accountTimezone ?? timezone;
  const manages = hasWorkspaceManagementScope(workspace.data, scope.centerId);
  const ownPersonId = workspace.data?.selected?.self_context?.person_id;
  const canWorkLeads = hasCenterPermission(workspace.data, scope.centerId, "crm.daily");
  const leadAccess: LeadAccess = {
    manages,
    claimant: manages ? undefined : ownPersonId,
    canWork: (assignedTo) =>
      manages || (canWorkLeads && (!assignedTo || assignedTo === ownPersonId)),
    canCreatePerson: hasCenterPermission(workspace.data, scope.centerId, "person.manage"),
    canConvert: hasCenterPermission(workspace.data, scope.centerId, "person.activate"),
  };
  const canReview = !workspace.isError && hasWorkspaceManagementScope(current, scope.centerId);
  const onLocked = useCallback((value: boolean) => setLocked(value), []);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    if (locked || search.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setCursors([undefined]);
      setIndex(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, query, locked]);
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
              page.items
                .filter((row) => row.state === "open" && leadAccess.canWork(row.assigned_to))
                .map((row) => [row.id, row] as const),
            ),
          ).values(),
        ];
  const followupCursor = tab === "tasks" ? followupCursors[followupIndex] : undefined;
  const followups = useQuery({
    queryKey: [...leadsKeys.followups(scope), owner, followupCursor],
    queryFn: (context) => readLeadFollowups(scope, followupCursor, filters.assignedTo, context),
    enabled: Boolean(current),
    retry: false,
  });
  const followupOutcomes = useLeadFollowupOutcomes(
    scope,
    current && !followups.isError ? followups.data?.items : undefined,
    Boolean(current) && tab === "tasks",
  );
  const data = leads.isError && !preservePending ? undefined : leads.data;
  const advanced = (data?.pipelineAvailable ?? cursors[index]?.pipeline) !== false;
  const memberCardsEnabled = Boolean(current && data?.pipelineAvailable);
  const showMemberCards = memberCardsEnabled && tab === "tasks";
  const personWork = useInfiniteQuery({
    queryKey: leadsKeys.personFollowups(scope),
    initialPageParam: undefined as string | undefined,
    queryFn: (context) =>
      readOverviewWork(scope, context.pageParam, 200, context, context.signal, "crm_followup"),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: showMemberCards && canReview,
    retry: false,
  });
  const cohortOptions = (kind: MemberFollowupCohort) =>
    infiniteQueryOptions({
      queryKey: [...leadsKeys.sourceFollowups(scope), kind],
      initialPageParam: undefined as string | undefined,
      queryFn: (context) => readSourceFollowups(scope, kind, context.pageParam, context),
      getNextPageParam: (page) => page.next_cursor ?? undefined,
      enabled: showMemberCards,
      retry: false,
    });
  const renewal = useInfiniteQuery(cohortOptions("renewal_due"));
  const inactive = useInfiniteQuery(cohortOptions("inactive_student"));
  const followupMembers = useInfiniteQuery({
    queryKey: [...leadsKeys.personFollowups(scope), "member-picker"],
    initialPageParam: undefined as string | undefined,
    queryFn: (context) =>
      readPeoplePage(scope, "", context.pageParam, "active", false, context.signal, context),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: memberCardsEnabled && canReview && pickingFollowup,
    retry: false,
  });
  const selectableMembers =
    !memberCardsEnabled || followupMembers.isError
      ? []
      : [
          ...new Map(
            followupMembers.data?.pages.flatMap((page) =>
              page.items
                .filter((row) =>
                  row.relationships.some(
                    (relationship) =>
                      relationship.center_id === scope.centerId &&
                      relationship.kind === "student" &&
                      relationship.state === "active",
                  ),
                )
                .map((row) => [row.id, row] as const),
            ),
          ).values(),
        ];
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
      leads.error ??
      assignees.error ??
      followups.error ??
      personWork.error ??
      renewal.error ??
      inactive.error ??
      applications.error ??
      workSummary.error;
    if (
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
      (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
    )
      void router.invalidate();
  }, [
    leads.error,
    assignees.error,
    followups.error,
    personWork.error,
    renewal.error,
    inactive.error,
    applications.error,
    workSummary.error,
    router,
  ]);
  const work = current && !workSummary.isError ? workSummary.data : undefined;
  const activeTab = !advanced && tab === "board" ? "list" : tab;

  const receivedDate = displayDateTime({
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  });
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
  const dueDay = displayDateTime({
    day: "numeric",
    month: "short",
    timeZone: timezone,
    year: "numeric",
  });
  const dueWeekday = displayDateTime({ weekday: "short", timeZone: timezone });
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
    // The board and list can use generic labels if the initial followup read fails.
    if (tab !== "apps" && (tab === "tasks" || !followups.isLoadingError)) {
      await queries.fetchQuery({
        queryKey: [...leadsKeys.followups(scope), owner, undefined],
        queryFn: (context) => readLeadFollowups(scope, undefined, filters.assignedTo, context),
        staleTime: 0,
        retry: false,
      });
      if (showMemberCards && canReview) await personWork.refetch({ throwOnError: true });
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
  const openFollowupLabels = new Map(
    current && followups.isSuccess
      ? followups.data.items
          .filter((activity) => !activity.completed_at && activity.note)
          .map((activity) => [`${activity.lead_id}:${Date.parse(activity.due_at)}`, activity.note])
      : [],
  );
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
      nextAction: dueAt
        ? (openFollowupLabels.get(`${row.id}:${dueAt.getTime()}`) ??
          t(($) => $.leads.activityKinds.followup))
        : null,
      due,
      overdue,
      tags: row.pipeline?.tags.map((tag) => tag.name) ?? [],
      movable: row.state === "open" && leadAccess.canWork(row.assigned_to),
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
  function duePresentation(dueAt: string) {
    const difference =
      (Date.parse(followupDays.format(new Date(dueAt))) - followupToday) / 86_400_000;
    const group =
      difference < 0 ? "late" : difference === 0 ? "today" : difference <= 6 ? "week" : "later";
    const label = shortFollowupDate(dueAt);
    return {
      dueAt,
      group: group as LeadFollowupRow["group"],
      due:
        group === "late"
          ? t(($) => $.leads.overdueDate, { date: label })
          : group === "today"
            ? t(($) => $.leads.todayDate, { date: label })
            : label,
    };
  }
  const personTasks = new Map(
    showMemberCards && !personWork.isError
      ? personWork.data?.pages.flatMap((page) =>
          page.items.flatMap((task) => {
            if (
              task.kind !== "crm_followup" ||
              !task.due_at ||
              task.target.operation !== "management_state_get_v1" ||
              task.target.selector.operation !== "crm_activity_save_v1"
            )
              return [];
            const personId = task.target.selector.key.person_id;
            // The exact selector identifies the subject to be read by the editor.
            return personId ? [[task.id, { task, personId, dueAt: task.due_at }] as const] : [];
          }),
        )
      : [],
  );
  const plannedByPerson = new Map<string, string>();
  for (const row of personTasks.values()) {
    const previous = plannedByPerson.get(row.personId);
    if (!previous || Date.parse(row.dueAt) < Date.parse(previous))
      plannedByPerson.set(row.personId, row.dueAt);
  }
  const followupRows: LeadFollowupRow[] =
    timezone && followups.data
      ? [
          ...followups.data.items.map((row) => {
            const candidate = t(($) => $.leads.candidate);
            const stage = rows.find((lead) => lead.id === row.lead_id)?.stageName;
            return {
              id: row.activity_id,
              name: row.display_name,
              kind: t(($) => $.leads.activityKinds.followup),
              subject: stage ? `${candidate} · ${stage}` : candidate,
              note: row.note,
              owner: row.assigned_name,
              completedAt: row.completed_at,
              readOnly: !leadAccess.canWork(row.assigned_to),
              outcome: followupOutcomes[row.activity_id],
              completedLabel: row.completed_at ? shortFollowupDate(row.completed_at) : null,
              ...duePresentation(row.due_at),
            };
          }),
          ...(!owner || owner === "unassigned"
            ? [...personTasks.values()].map(({ task, dueAt }) => ({
                id: task.id,
                name: task.person_name ?? t(($) => $.leads.unknownPerson),
                kind: t(($) => $.leads.activityKinds.followup),
                subject: t(($) => $.leads.member),
                note: task.title,
                owner: null,
                completedAt: null,
                completedLabel: null,
                ...duePresentation(dueAt),
              }))
            : []),
        ]
      : [];
  const openPerson = (personId: string) => {
    if (!locked)
      void navigate({
        to: "/o/$orgId/c/$centerId/people/$personId",
        params: { orgId: scope.orgId, centerId: scope.centerId, personId },
      });
  };
  function memberCohort(kind: MemberFollowupCohort, query: typeof renewal) {
    return {
      rows: Array.from(
        new Map(
          query.data?.pages.flatMap((page) =>
            page.items.map((item) => {
              const planned = plannedByPerson.get(item.person_id);
              const day = dueDay.format(new Date(item.due_at));
              return [
                item.person_id,
                {
                  id: item.person_id,
                  name: item.name ?? t(($) => $.leads.unknownPerson),
                  detail: t(
                    ($) =>
                      kind === "renewal_due"
                        ? $.leads.memberPackageEnds
                        : $.leads.memberInactivityDue,
                    { date: day },
                  ),
                  planned: planned
                    ? t(($) => $.leads.followupPlanned, { date: shortFollowupDate(planned) })
                    : undefined,
                },
              ] as const;
            }),
          ),
        ).values(),
      ),
      pending: query.isFetching || query.isPending,
      error: query.isError,
      onRetry: () => void query.refetch(),
      onMore: query.hasNextPage ? () => void query.fetchNextPage() : undefined,
    };
  }
  function openFollowup(id: string, action?: LeadTarget["activityAction"]) {
    if (locked || followups.isFetching || followups.isError) return;
    const member = personTasks.get(id);
    if (member) {
      const name = member.task.person_name ?? t(($) => $.leads.unknownPerson);
      if (action) setMemberFollowup({ activityId: id, personId: member.personId, name, action });
      else openPerson(member.personId);
      return;
    }
    const row = followups.data?.items.find((row) => row.activity_id === id);
    if (!row) return;
    setTarget({
      id: row.lead_id,
      personId: row.person_id,
      name: row.display_name,
      ...(action ? { activityId: row.activity_id, mode: "activity", activityAction: action } : {}),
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
          if (locked || value === tab) return;
          if (value === "tasks") {
            void queries.invalidateQueries({
              queryKey: [...leadsKeys.followups(scope), owner, followupCursors[followupIndex]],
              exact: true,
            });
          }
          setTab(value);
        }}
        search={search}
        onSearch={activeTab === "board" || activeTab === "list" ? setSearch : undefined}
        owner={owner}
        owners={owners}
        onOwner={
          assignees.isError || tab === "apps"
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
            <LeadsPagination
              label={t(($) => $.leads.recordPagination)}
              busy={locked || assignees.isFetching}
              onNext={() => void assignees.fetchNextPage()}
            />
          ) : undefined
        }
        disabled={locked || !current}
        onSelect={(id) => select(id)}
        onStage={advanced ? (id, stage) => select(id, "stage", stage) : undefined}
        offersAdd={!workspace.data || canWorkLeads}
        onAdd={!leads.isError && current && canWorkLeads ? () => setTarget(null) : undefined}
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
            <LeadsPagination
              label={t(($) => $.leads.pagination)}
              hasPrevious={index > 0}
              hasNext={Boolean(data?.next_cursor)}
              busy={locked || leads.isFetching}
              nextBlocked={leads.isError}
              onPrevious={() => setIndex((value) => value - 1)}
              onNext={() => {
                const next = data?.next_cursor;
                if (next && data) {
                  setCursors([
                    ...cursors.slice(0, index + 1),
                    { token: next, pipeline: data.pipelineAvailable },
                  ]);
                  setIndex(index + 1);
                }
              }}
            />
          ) : undefined
        }
        onAddFollowup={
          current && timezone && !leads.isError && canWorkLeads
            ? () => setPickingFollowup(true)
            : undefined
        }
        tasks={
          <div className="flex flex-col gap-3 pt-3">
            {followups.isError || !current ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>
                  {t(($) => $.leads.readFailed)}
                  {current && (
                    <Button
                      variant="outline-subtle"
                      isDisabled={locked}
                      onPress={() => void followups.refetch()}
                    >
                      {t(($) => $.people.refresh)}
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            ) : followups.data && timezone ? (
              <LeadFollowups
                rows={followupRows}
                disabled={locked || followups.isFetching}
                onPerson={openFollowup}
                onActivity={openFollowup}
              >
                {showMemberCards && (
                  <>
                    {personWork.isError && (
                      <Alert variant="destructive" role="alert">
                        <AlertDescription>
                          {t(($) => $.leads.followupReadFailed)}
                          <Button
                            variant="outline-subtle"
                            isDisabled={locked}
                            onPress={() => void personWork.refetch()}
                          >
                            {t(($) => $.people.refresh)}
                          </Button>
                        </AlertDescription>
                      </Alert>
                    )}
                    {personWork.hasNextPage && (
                      <LeadsPagination
                        label={t(($) => $.leads.followupPagination)}
                        busy={locked || personWork.isFetching}
                        onNext={() => void personWork.fetchNextPage()}
                      />
                    )}
                    <MemberFollowupCards
                      cohorts={{
                        renewal_due: memberCohort("renewal_due", renewal),
                        inactive_student: memberCohort("inactive_student", inactive),
                      }}
                      canAdd={
                        !locked &&
                        canReview &&
                        personWork.isSuccess &&
                        !personWork.isFetching &&
                        !personWork.hasNextPage
                      }
                      onPerson={openPerson}
                      onAdd={(row, kind) => {
                        if (!locked)
                          setMemberFollowup({
                            personId: row.id,
                            name: row.name,
                            action: "add",
                            note: t(($) => $.leads.memberFollowupNote[kind]),
                          });
                      }}
                    />
                  </>
                )}
              </LeadFollowups>
            ) : (
              <p>{t(($) => $.leads.loading)}</p>
            )}
            {(followupIndex > 0 || followups.data?.next_cursor) && (
              <LeadsPagination
                label={t(($) => $.leads.followupPagination)}
                hasPrevious={followupIndex > 0}
                hasNext={Boolean(followups.data?.next_cursor)}
                busy={locked || followups.isFetching}
                nextBlocked={followups.isError}
                onPrevious={() => setFollowupIndex((value) => value - 1)}
                onNext={() => {
                  const next = followups.data?.next_cursor;
                  if (next) {
                    setFollowupCursors([...followupCursors.slice(0, followupIndex + 1), next]);
                    setFollowupIndex(followupIndex + 1);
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
                    submitted: row.values.received_at
                      ? receivedDate.format(new Date(row.values.received_at))
                      : "—",
                    consent: intake?.consents.filter(({ accepted }) => accepted).length ?? null,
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
              <LeadsPagination
                label={t(($) => $.leads.applicationPagination)}
                hasPrevious={appIndex > 0}
                hasNext={Boolean(applications.data?.next_cursor)}
                busy={locked || applications.isFetching}
                nextBlocked={applications.isError}
                onPrevious={() => setAppIndex((value) => value - 1)}
                onNext={() => {
                  const cursor = applications.data?.next_cursor;
                  if (cursor) {
                    setAppCursors([...appCursors.slice(0, appIndex + 1), cursor]);
                    setAppIndex(appIndex + 1);
                  }
                }}
              />
            )}
          </div>
        }
      />
      {pickingFollowup && current && timezone && (
        <FollowupEditor
          scope={scope}
          timezone={followupTimezone ?? timezone}
          target={{
            action: "add",
            directory: {
              candidates: {
                rows: selectableFollowupCandidates.map((row) => ({
                  id: row.id,
                  personId: row.person_id,
                  name: row.display_name ?? t(($) => $.leads.unknownPerson),
                  due: row.due_followup,
                  owner: row.assigned_name ?? null,
                })),
                pending: followupCandidates.isFetching || !followupCandidates.isFetchedAfterMount,
                failed: followupCandidates.isError,
                onRetry: () => void followupCandidates.refetch(),
                onMore: followupCandidates.hasNextPage
                  ? () => void followupCandidates.fetchNextPage()
                  : undefined,
              },
              members:
                memberCardsEnabled && canReview
                  ? {
                      rows: selectableMembers.map((row) => ({
                        id: row.id,
                        name: row.display_name,
                      })),
                      pending: followupMembers.isFetching,
                      failed: followupMembers.isError,
                      onRetry: () => void followupMembers.refetch(),
                      onMore: followupMembers.hasNextPage
                        ? () => void followupMembers.fetchNextPage()
                        : undefined,
                    }
                  : undefined,
            },
          }}
          onClose={() => setPickingFollowup(false)}
          onSaved={refresh}
          onLockChange={onLocked}
        />
      )}
      {memberFollowup && timezone && ((memberCardsEnabled && canReview) || locked) && (
        <FollowupEditor
          key={memberFollowup.activityId ?? memberFollowup.personId}
          scope={scope}
          target={memberFollowup}
          timezone={followupTimezone ?? timezone}
          onClose={() => setMemberFollowup(undefined)}
          onSaved={refresh}
          onLockChange={onLocked}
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
          access={leadAccess}
          assigneeName={(personId) =>
            data?.items.find((row) => row.assigned_to === personId)?.assigned_name ??
            owners.find((row) => row.id === personId)?.name
          }
          assignmentWritable={
            canReview && assignees.isSuccess && !assignees.isFetching && !assignees.isError
          }
          timezone={followupTimezone ?? timezone}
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
          timeZone={timezone}
          onClose={() => setApplication(undefined)}
          onSaved={refresh}
          onLockChange={onLocked}
        />
      )}
    </>
  );
}
