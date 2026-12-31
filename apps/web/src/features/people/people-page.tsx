import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { invalidateAccessDirectories } from "../access/access-query";
import { peopleKeys } from "./people-query";
import { cacheVerifiedReadback, invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAccountProjection } from "../auth/use-account-projection";
import { WorkspaceLayout, type WorkspaceSelection } from "../workspace/workspace-layout";
import { useAccountAppearance } from "../account/use-account-appearance";
import { getSupabaseClient } from "../../lib/supabase";
import { BackendError, keepsReadContent } from "../../lib/backend";
import { formatDisplayNumber } from "../../lib/display-number";
import { sharedStaleTime } from "../auth/account-query";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Card } from "@ftksaas/ui/components/card";
import { LinkButton } from "@ftksaas/ui/components/button";
import { PeopleView, type PeopleFilter } from "@/components/people-view";
import { usePeopleSummaryLayout } from "./use-people-summary-layout";
import { PersonEntry } from "./person-entry";
import { readMemberPage, type PeopleScope } from "./people";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import {
  hasCenterPermission,
  hasWorkspaceManagementScope,
  workspaceRoles,
} from "../workspace/workspace";
import {
  profileRightsKey,
  readProfileRights,
  readProfileCatalog,
  readProfileDisciplines,
} from "../member-profile/profile-read";
import { SaleEditor } from "../member-profile/sale-editor";
import { invalidateFinanceViews } from "../finance/finance-query";
import { invalidateProductSalesViews } from "../products/products-query";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { reachedPlanLimit, settingsSubscriptionQuery } from "../settings/settings-subscription";
import { routeErrorState } from "../states/route-state";
import { PlanLimitState } from "../states/plan-limit-state";
import { PlanLimitActions } from "../states/plan-limit-actions";
import type { AccountView, Permission, PersonSummary, PersonView } from "@ftksaas/api-contracts";

import { peopleRow, selectedPackageLabel } from "./people-summary";
import { readMergeDirectory } from "./merge-directory";

const noMembers: PersonSummary[] = [];

/** Repeats only the failed reads; absent while none has failed. */
function retryOf(
  ...reads: Pick<UseQueryResult<unknown, unknown>, "isError" | "isFetching" | "refetch">[]
) {
  const failed = reads.filter((read) => read.isError && !read.isFetching);
  if (!failed.length) return undefined;
  return () => {
    for (const read of failed) void read.refetch();
  };
}
export function PeopleRoutePage() {
  const account = useAccountProjection();
  const { orgId, centerId } = useParams({ from: "/o/$orgId/c/$centerId/people" });
  return (
    <PeoplePage
      key={`${account.id}:${orgId}:${centerId}`}
      account={account}
      orgId={orgId}
      centerId={centerId}
    />
  );
}
function PeoplePage({
  account,
  orgId,
  centerId,
}: {
  account: AccountView;
  orgId: string;
  centerId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const queries = useQueryClient();
  useAccountAppearance(account.id);
  const [organizationId, setOrganizationId] = useState(orgId);
  const [selectedCenterId, setCenterId] = useState<string | undefined>(centerId);
  const [locked, setLocked] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const resolveScope = useCallback(
    (selection: WorkspaceSelection) => {
      if (locked || !selection.organizationId || !selection.centerId) return;
      if (selection.organizationId !== orgId || selection.centerId !== centerId)
        void navigate({
          to: "/o/$orgId/c/$centerId/people",
          params: { orgId: selection.organizationId, centerId: selection.centerId },
          replace: true,
        });
    },
    [locked, orgId, centerId, navigate],
  );
  async function signOut() {
    if (locked || signingOut) return;
    setSigningOut(true);
    setSignOutFailed(false);
    const { error } = await getSupabaseClient().auth.signOut({ scope: "local" });
    if (error) {
      setSigningOut(false);
      setSignOutFailed(true);
      return;
    }
    queries.clear();
    await navigate({ to: "/login", replace: true });
    await router.invalidate();
  }
  return (
    <WorkspaceLayout
      accountId={account.id}
      name={account.display_name}
      pending={locked || signingOut}
      onSignOut={() => {
        void signOut();
      }}
      pageTitle={t(($) => $.people.title)}
      scopeControl={{
        organizationId,
        centerId: selectedCenterId,
        locked,
        onOrganization: (id) => {
          setOrganizationId(id);
          setCenterId(undefined);
        },
        onCenter: setCenterId,
        onResolved: resolveScope,
      }}
    >
      {(selection) => (
        <>
          {signOutFailed && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.auth.readError)}</AlertDescription>
            </Alert>
          )}
          {selection.organizationId && selection.centerId ? (
            <PeopleContent
              key={`${account.id}:${selection.organizationId}:${selection.centerId}`}
              scope={{
                accountId: account.id,
                orgId: selection.organizationId,
                centerId: selection.centerId,
              }}
              onLockChange={setLocked}
            />
          ) : (
            <div>
              <h1 className="text-2xl font-semibold">{t(($) => $.people.title)}</h1>
              <p className="mt-3 text-muted-foreground">{t(($) => $.studio.chooseScope)}</p>
            </div>
          )}
        </>
      )}
    </WorkspaceLayout>
  );
}
function PeopleContent({
  scope,
  onLockChange,
}: {
  scope: PeopleScope;
  onLockChange: (value: boolean) => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const router = useRouter();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const { orgId, centerId } = useParams({ from: "/o/$orgId/c/$centerId/people" });
  const { action } = useSearch({ from: "/o/$orgId/c/$centerId/people" });
  const inviteRequested =
    action === "invite" && scope.orgId === orgId && scope.centerId === centerId;
  const { t } = useTranslation();
  const showMemberSummary = usePeopleSummaryLayout();
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [search, setSearch] = useState("");
  const [queryText, setQueryText] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [allocation, setAllocation] = useState<{ id: string; name: string; timezone: string }>();
  const [locked, setLocked] = useState(false);
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryStarted, setEntryStarted] = useState(false);
  const [entryGeneration, setEntryGeneration] = useState(0);
  useEffect(() => {
    const nextQuery = search.trim();
    if (nextQuery === queryText) return;
    const timer = setTimeout(() => {
      setQueryText(nextQuery);
      setCursors([undefined]);
      setIndex(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, queryText]);
  const query = useQuery({
    queryKey: [
      "people",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      queryText,
      "with-member-rights-display",
      filter,
      cursors[index],
    ],
    queryFn: (context) =>
      readMemberPage(
        scope,
        queryText,
        cursors[index],
        filter === "all" ? undefined : filter,
        context.signal,
        context,
      ),
    // A filter, search or page change keeps the readable rows until its own arrive.
    placeholderData: (previous, last) =>
      last && keepsReadContent(last.state) ? previous : undefined,
  });
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    !workspace.isError && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const roles = center ? workspaceRoles(workspace.data, scope.centerId) : [];
  // A failed recheck keeps the last known permissions so an open command stays mounted.
  const can = (permission: Permission) =>
    hasCenterPermission(workspace.data, scope.centerId, permission);
  const manages = hasWorkspaceManagementScope(workspace.data, scope.centerId);
  const canCreatePerson = can("person.manage");
  const canReadCapacity = roles.includes("owner");
  const subscription = useQuery({
    ...settingsSubscriptionQuery(scope),
    enabled: canReadCapacity,
  });
  const subscriptionData =
    canReadCapacity && !subscription.isError ? subscription.data?.subscription : undefined;
  const activeLimit = subscriptionData?.limits.entries.find(
    (entry) => entry.key === "active_students",
  );
  const activeUsage = subscriptionData?.usage.entries.find(
    (entry) => entry.key === "active_students",
  );
  const typing = search.trim() !== queryText;
  const readable = keepsReadContent(query);
  const members = (readable && query.data?.items) || noMembers;
  const replacing = readable && (typing || query.isPlaceholderData);
  // An empty answer to the previous filter says nothing about the new one.
  const canRenderRows = readable && !(replacing && !members.length);
  const listUnread = query.isError && !query.isFetching && !typing;
  const selectedMember = members.find((member) => member.id === selectedId) ?? members[0];
  const selectedMemberId = selectedMember?.id ?? "";
  const rightsStatus = selectedMember?.member_summary?.rights.status;
  const selectedIsActive = selectedMember?.relationships.some(
    (relationship) =>
      relationship.center_id === scope.centerId &&
      relationship.kind === "student" &&
      relationship.state === "active",
  );
  const rights = useQuery({
    queryKey: profileRightsKey(scope, selectedMemberId),
    queryFn: (context) => readProfileRights(scope, selectedMemberId, undefined, context),
    enabled: Boolean(
      showMemberSummary &&
      center &&
      (rightsStatus ? rightsStatus === "available" : selectedIsActive),
    ),
  });
  const catalog = useQuery({
    queryKey: ["profile-catalog", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (context) => readProfileCatalog(scope, context),
    enabled: Boolean(center && can("product.read") && (allocation || showMemberSummary)),
    staleTime: sharedStaleTime,
  });
  const disciplines = useQuery({
    queryKey: ["profile-disciplines", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (context) => readProfileDisciplines(scope, context),
    enabled: Boolean(center && allocation),
  });
  const packageLabel =
    selectedMember &&
    keepsReadContent(rights) &&
    rights.data &&
    keepsReadContent(catalog) &&
    catalog.data
      ? selectedPackageLabel(selectedMember, rights.data, catalog.data, t)
      : undefined;
  const mergeCount = useQuery({
    queryKey: ["merge-directory", scope.accountId, scope.orgId, scope.centerId, "suggestion-count"],
    queryFn: async (context) =>
      (await readMergeDirectory(scope, "suggested", "", undefined, 1, context)).summary.filtered,
    enabled: manages,
  });
  useEffect(() => {
    for (const error of [
      query.error,
      workspace.error,
      mergeCount.error,
      subscription.error,
      rights.error,
      catalog.error,
    ]) {
      const code =
        error instanceof BackendError
          ? error.code
          : error instanceof Error
            ? error.message
            : undefined;
      if (code && ["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED"].includes(code)) {
        void router.invalidate();
        return;
      }
    }
  }, [
    query.error,
    workspace.error,
    mergeCount.error,
    subscription.error,
    rights.error,
    catalog.error,
    router,
  ]);
  const publishLock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const created = useCallback(
    async (person: PersonView) => {
      await invalidateAndReadFirstPage({
        queries,
        families: [peopleKeys.center(scope), peopleKeys.picker(scope)],
        firstPageKey: [
          "people",
          scope.accountId,
          scope.orgId,
          scope.centerId,
          queryText,
          "with-member-rights-display",
          filter,
          undefined,
        ],
        readFirstPage: () =>
          readMemberPage(scope, queryText, undefined, filter === "all" ? undefined : filter),
      });
      setCursors([undefined]);
      setIndex(0);
      setSelectedId(person.id);
    },
    [queries, scope, queryText, filter],
  );
  const rowTimeZone = displayTimeZone ?? center?.timezone;
  // Table rows keep their identity, so a filter tap dims them without drawing each one again.
  const rows = useMemo(
    () => members.map((person) => peopleRow(person, scope.centerId, t, rowTimeZone)),
    [members, scope.centerId, t, rowTimeZone],
  );
  const params = { orgId: scope.orgId, centerId: scope.centerId };
  const profileLocation = (personId: string) => ({
    to: "/o/$orgId/c/$centerId/people/$personId" as const,
    params: { ...params, personId },
  });
  const capacity =
    activeUsage && activeLimit && "value" in activeLimit
      ? t(($) => $.people.activeCapacity, {
          used: formatDisplayNumber(activeUsage.value),
          limit: formatDisplayNumber(activeLimit.value),
        })
      : undefined;
  const activeMemberLimit = reachedPlanLimit(subscriptionData, "active_students");
  const canChangePlan = !!subscriptionData?.billing?.upgrade_options?.length;
  const planActionScope =
    center && manages ? { ...params, canManagePlan: canReadCapacity } : undefined;
  const listError = query.isError ? routeErrorState(query.error) : undefined;
  const limitPage = locked ? undefined : listError?.planLimit;
  const limitPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (limitPage) limitPanel.current?.querySelector("h1")?.focus();
  }, [limitPage]);
  const recovery = roles.includes("center_manager")
    ? canChangePlan
      ? t(($) => $.states.planLimit.memberRecovery)
      : t(($) => $.states.planLimit.deactivateMembers)
    : undefined;
  const canAllocate = Boolean(
    selectedIsActive &&
    center &&
    rights.data &&
    !rights.isError &&
    catalog.data &&
    !catalog.isError,
  );
  if (limitPage) {
    return (
      <div ref={limitPanel} className="w-full max-w-304">
        <Card className="py-0">
          <PlanLimitState
            capacity={limitPage}
            headingLevel={1}
            traceId={listError?.traceId}
            actions={
              <PlanLimitActions
                limitKey={limitPage.key}
                scope={planActionScope}
                fallback={<LinkButton href="/account">{t(($) => $.states.home)}</LinkButton>}
              />
            }
          />
        </Card>
      </div>
    );
  }
  function accessLost(error: unknown) {
    if (
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED"].includes(error.code)) ||
      (error instanceof Error && error.message === "ACCOUNT_CHANGED")
    ) {
      void router.invalidate();
      return true;
    }
    return false;
  }
  return (
    <>
      <PeopleView
        rows={rows}
        state={canRenderRows ? "ready" : listUnread ? "error" : "loading"}
        refreshing={query.isFetching}
        replacing={replacing}
        search={search}
        filter={filter}
        onFilter={(value) => {
          if (locked) return;
          setFilter(value);
          setCursors([undefined]);
          setIndex(0);
        }}
        onSearch={(value) => {
          if (!locked) setSearch(value);
        }}
        showMemberSummary={showMemberSummary}
        selectedId={selectedMember?.id}
        packageLabel={packageLabel}
        onSelect={setSelectedId}
        onProfile={(personId) => {
          if (!locked) void navigate(profileLocation(personId));
        }}
        profileHref={(personId) => router.buildLocation(profileLocation(personId)).href}
        allocation={
          can("sale.write")
            ? {
                onAllocate:
                  canAllocate && selectedMember && center
                    ? () =>
                        setAllocation({
                          id: selectedMember.id,
                          name: selectedMember.display_name,
                          timezone: center.timezone,
                        })
                    : undefined,
              }
            : undefined
        }
        onPackageRetry={retryOf(rights, catalog)}
        activeSummary={capacity}
        onCapacityRetry={retryOf(subscription)}
        onMergeCountRetry={retryOf(mergeCount)}
        noticeContent={
          subscriptionData && activeMemberLimit ? (
            <Card className="py-0">
              <PlanLimitState
                capacity={activeMemberLimit}
                planName={t(($) => $.settings.subscriptionPlans[subscriptionData.plan])}
                recovery={recovery}
                actions={
                  <PlanLimitActions
                    limitKey={activeMemberLimit.key}
                    scope={planActionScope}
                    membersHref="#people-directory-search"
                  />
                }
              />
            </Card>
          ) : undefined
        }
        mergeCount={!mergeCount.isError ? mergeCount.data : undefined}
        hasPrevious={index > 0}
        hasNext={Boolean(query.data?.next_cursor)}
        onPrevious={() => {
          if (!locked) {
            setIndex((value) => Math.max(0, value - 1));
          }
        }}
        onNext={() => {
          if (!locked && query.data?.next_cursor) {
            setCursors((previous) => [...previous.slice(0, index + 1), query.data.next_cursor!]);
            setIndex((value) => value + 1);
          }
        }}
        onRetry={
          listUnread
            ? () => {
                void query.refetch();
              }
            : undefined
        }
        actions={{
          ...(can("invite.student")
            ? {
                invitations: router.buildLocation({ to: "/o/$orgId/c/$centerId/access", params })
                  .href,
              }
            : {}),
          ...(manages
            ? {
                merge: router.buildLocation({ to: "/o/$orgId/c/$centerId/people/merge", params })
                  .href,
                import: () => {
                  if (!locked)
                    void navigate({
                      to: "/o/$orgId/c/$centerId/reports",
                      params: { orgId: scope.orgId, centerId: scope.centerId },
                      search: { action: "import" },
                    });
                },
              }
            : {}),
        }}
        onInvite={
          canCreatePerson
            ? () => {
                setEntryGeneration((value) => value + 1);
                setEntryStarted(true);
                setEntryOpen(true);
              }
            : undefined
        }
        interactionLocked={locked}
      />
      {allocation && (
        <SaleEditor
          key={allocation.id}
          scope={scope}
          personId={allocation.id}
          personLabel={allocation.name}
          timezone={allocation.timezone}
          products={!catalog.isError ? (catalog.data ?? []) : []}
          productNames={{
            centers: !workspace.isError ? (workspace.data?.centers ?? []) : [],
            disciplines: !disciplines.isError ? (disciplines.data ?? []) : [],
          }}
          sourceAvailable={Boolean(center && !catalog.isError && catalog.data)}
          packageTerms={!hasWorkspaceManagementScope(workspace.data, centerId)}
          canCollect={can("finance.collect")}
          onLockChange={publishLock}
          onClose={() => setAllocation(undefined)}
          onAccessLost={accessLost}
          onRefresh={async (result, assertCurrent) => {
            await invalidateFinanceViews(queries, scope, allocation.id, result.currency);
            assertCurrent();
            await cacheVerifiedReadback(
              queries,
              profileRightsKey(scope, allocation.id),
              result.entitlements,
            );
            const productId = catalog.data?.find(
              (item) => item.version_id === result.entitlement.product_version_id,
            )?.id;
            await Promise.all([
              invalidateMemberReservationViews(queries, scope, allocation.id, {
                verifiedProfileRights: true,
              }),
              invalidateProductSalesViews(queries, scope, productId ? [productId] : undefined),
            ]);
            assertCurrent();
            await query.refetch({ throwOnError: true });
            assertCurrent();
          }}
        />
      )}
      {(entryStarted || (inviteRequested && canCreatePerson)) && (
        <PersonEntry
          key={inviteRequested ? "shortcut" : entryGeneration}
          scope={scope}
          open={entryOpen || inviteRequested}
          onClose={() => {
            setEntryOpen(false);
            if (inviteRequested)
              void navigate({ from: "/o/$orgId/c/$centerId/people", search: {}, replace: true });
          }}
          onLockChange={publishLock}
          onCreated={created}
          canInvite={can("invite.student")}
          canActivate={can("person.activate")}
          onInvitationReadback={() => invalidateAccessDirectories(queries, scope)}
          profileHref={(personId) => router.buildLocation(profileLocation(personId)).href}
        />
      )}
    </>
  );
}
