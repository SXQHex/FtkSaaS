import { scheduleRangeQuery } from "../schedule/schedule-query";
import { studioWeek } from "./studio-week";
import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateEarningsViews } from "../earnings/earnings-query";
import {
  cacheVerifiedReadback,
  capturePrivateReadback,
  invalidateCachedFamilies,
} from "../../lib/cache-invalidation";
import { useTranslation } from "react-i18next";
import { useAccountProjection } from "../auth/use-account-projection";
import { invalidateWorkspace, useWorkspaceQuery } from "../workspace/workspace-query";
import { hasWorkspaceManagementScope, workspaceRoles } from "../workspace/workspace";
import { WorkspaceLayout, type WorkspaceSelection } from "../workspace/workspace-layout";
import { settledAccountTimeZone } from "../account/appearance";
import { useAccountAppearance } from "../account/use-account-appearance";
import {
  readSettingsSubscription,
  settingsSubscriptionQuery,
} from "../settings/settings-subscription";
import { StudioView, type StudioViewData } from "./studio-view";
import { StudioSheets, type StudioSheetSelection } from "./studio-sheets";
import { StudioInstructorEditor } from "./instructor-editor";
import type { InstructorEditState } from "./instructor-edit";
import { StudioAgreementEditor } from "./agreement-editor";
import { ClosureLifecycleDetails } from "./closure-lifecycle-details";
import { StudioClosureEditor } from "./closure-editor";
import { DisciplineEditor } from "../settings/discipline-editor";
import { readDisciplineCatalog } from "../settings/discipline-reader";
import { WorkCalendarEditor } from "../settings/work-calendar-editor";
import { studioPageSections, type StudioPageKey } from "./studio-section";
import { StudioResourceEditor } from "./resource-editor";
import { StudioAvailabilityReader } from "./availability-reader";
import {
  readStudioCenterAgreements,
  readStudioSnapshot,
  studioSnapshot,
  type StudioBase,
  type StudioSnapshot,
} from "./management-snapshot";
import { readStudioCenterClosures } from "./studio-reads";
import { refreshStudioRooms, studioRoomsQuery } from "./studio-rooms-query";
import { studioViewData } from "./studio-data";
import { scheduleCacheKeys } from "../schedule/schedule-cache";
import type { StudioScope } from "./studio";
import { readInstructorProposals, saveInstructorProposals } from "./instructor-enrollment";
import { NewInstructorPerson } from "./new-instructor-person";
import { InstructorEnrollmentSheet } from "./instructor-enrollment-sheet";
import type { JobRef } from "@ftksaas/api-contracts";
import type { AccountView } from "@ftksaas/api-contracts";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { getSupabaseClient } from "../../lib/supabase";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

const empty: StudioViewData = {
  instructors: [],
  rooms: [],
  roomLimit: null,
  classes: [],
  closures: [],
  agreements: [],
  disciplines: [],
  centerDisciplines: [],
  setup: [],
};

/** The code of a failure that takes the page away, not only one of its reads. */
function accessLossCode(cause: unknown) {
  const code =
    cause instanceof BackendError ? cause.code : cause instanceof Error ? cause.message : undefined;
  return ["FORBIDDEN", "AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED"].find(
    (known) => known === code,
  );
}

const studioPaths = {
  instructors: "/o/$orgId/c/$centerId/instructors",
  rooms: "/o/$orgId/c/$centerId/rooms",
} as const satisfies Record<StudioPageKey, string>;

export function StudioRoutePage({ page }: { page: StudioPageKey }) {
  const account = useAccountProjection();
  const { orgId, centerId } = useParams({ from: studioPaths[page] });
  return (
    <StudioPage
      page={page}
      key={`${account.id}:${orgId}:${centerId}`}
      account={account}
      orgId={orgId}
      centerId={centerId}
    />
  );
}

export function StudioPage({
  page,
  account,
  orgId,
  centerId,
}: {
  page: StudioPageKey;
  account: AccountView;
  orgId: string;
  centerId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const queries = useQueryClient();
  const localTimezone = settledAccountTimeZone(useAccountAppearance(account.id));
  const [organizationId, setOrganizationId] = useState(orgId);
  const [selectedCenterId, setCenterId] = useState<string | undefined>(centerId);
  const [locked, setLocked] = useState(false);
  const [pending, setPending] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const resolveScope = useCallback(
    (selection: WorkspaceSelection) => {
      if (!selection.organizationId || !selection.centerId || locked) return;
      if (selection.organizationId !== orgId || selection.centerId !== centerId)
        void navigate({
          to: studioPaths[page],
          params: { orgId: selection.organizationId, centerId: selection.centerId },
          replace: true,
        });
    },
    [orgId, centerId, locked, navigate, page],
  );
  async function signOut() {
    if (pending || locked) return;
    setPending(true);
    setSignOutError(false);
    const { error } = await getSupabaseClient().auth.signOut({ scope: "local" });
    if (error) {
      setPending(false);
      setSignOutError(true);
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
      pending={pending || locked}
      onSignOut={() => {
        void signOut();
      }}
      pageTitle={t(($) => $.studio.pages[page].title)}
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
          {signOutError && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.auth.readError)}</AlertDescription>
            </Alert>
          )}
          {selection.organizationId && selection.centerId ? (
            <StudioContent
              page={page}
              key={`${account.id}:${selection.organizationId}:${selection.centerId}`}
              scope={{
                accountId: account.id,
                orgId: selection.organizationId,
                centerId: selection.centerId,
              }}
              localTimezone={localTimezone}
              onLockChange={setLocked}
            />
          ) : (
            <div>
              <h1 className="text-2xl font-semibold">{t(($) => $.studio.pages[page].title)}</h1>
              <p className="mt-3 text-muted-foreground">{t(($) => $.studio.chooseScope)}</p>
            </div>
          )}
        </>
      )}
    </WorkspaceLayout>
  );
}

function StudioContent({
  page,
  scope,
  localTimezone,
  onLockChange,
}: {
  page: StudioPageKey;
  scope: StudioScope;
  localTimezone?: string;
  onLockChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate();
  const { section = studioPageSections[page][0] } = useSearch({ from: studioPaths[page] });
  const [workCalendarOpen, setWorkCalendarOpen] = useState(false);
  const [disciplineId, setDisciplineId] = useState<string>();
  const queries = useQueryClient();
  const [editor, setEditor] = useState<{
    selection: StudioSheetSelection;
    /** Absent only for a room opened while another list was unread. */
    snapshot?: StudioSnapshot;
    enrollment?: "invite" | "resume";
  }>();
  const proposalKey = [
    "studio-instructor-classes",
    scope.accountId,
    scope.orgId,
    scope.centerId,
  ].join(":");
  const [proposals, setProposals] = useState(() => readInstructorProposals(proposalKey));
  const [pendingInstructor, setPendingInstructor] = useState<
    { personId: string; job?: JobRef } | undefined
  >(proposals[0]);
  function updateProposal(personId: string, classIds?: string[]) {
    const next = proposals.filter((draft) => draft.personId !== personId);
    if (classIds) next.unshift({ personId, classIds });
    setProposals(next);
    saveInstructorProposals(proposalKey, next);
  }
  function selectEnrollmentPerson(personId: string, classIds?: string[]) {
    if (classIds) updateProposal(personId, classIds);
    setPendingInstructor((current) => (current?.personId === personId ? current : { personId }));
    setEditor((current) => current && { ...current, enrollment: classIds ? "invite" : "resume" });
  }
  const recordEnrollmentJob = useCallback((personId: string, job: JobRef) => {
    setPendingInstructor((current) =>
      current?.personId === personId ? { ...current, job } : current,
    );
  }, []);
  const [observedInstructors, setObservedInstructors] = useState<
    Record<string, InstructorEditState>
  >({});
  const [interactionLocked, setInteractionLocked] = useState(false);
  const observeInstructor = useCallback((state: InstructorEditState) => {
    setObservedInstructors((current) => ({ ...current, [state.person.id]: state }));
  }, []);
  const publishLock = useCallback(
    (value: boolean) => {
      setInteractionLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const accessLost = useCallback(
    (cause: unknown) => {
      const code = accessLossCode(cause);
      if (code === "FORBIDDEN") void invalidateWorkspace(queries, scope.accountId);
      else if (code) {
        queries.clear();
        void router.invalidate();
      } else return false;
      setWorkCalendarOpen(false);
      setDisciplineId(undefined);
      return true;
    },
    [queries, router, scope.accountId],
  );
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const canReadPlan =
    keepsReadContent(workspace) &&
    workspace.data?.selected?.id === scope.orgId &&
    workspaceRoles(workspace.data, scope.centerId).includes("owner");
  const studioKey = ["studio", scope.accountId, scope.orgId, scope.centerId] as const;
  const queryKey = [...studioKey, canReadPlan] as const;
  const query = useQuery({
    queryKey,
    // The snapshot repeats a temporary failure itself, so the reads inside it must not.
    queryFn: (readContext) =>
      readStudioSnapshot(
        scope,
        canReadPlan
          ? async () =>
              (await queries.fetchQuery({ ...settingsSubscriptionQuery(scope), retry: false }))
                .subscription
          : undefined,
        readContext,
        () => queries.query({ ...studioRoomsQuery(scope), retry: false }),
        queries.getQueryState(queryKey)?.fetchFailureCount === 0,
      ),
    ...temporaryReadRetry,
  });
  // A temporary failure keeps the verified lists; a refusal hides them.
  const base = keepsReadContent(query) ? query.data : undefined;
  // Another list's failure must not hide the rooms; a lost access must.
  const readRoomsAlone =
    section === "resources" && !base && query.isError && !accessLossCode(query.error);
  const roomsRead = useQuery({ ...studioRoomsQuery(scope), enabled: readRoomsAlone });
  const roomsAlone = readRoomsAlone && keepsReadContent(roomsRead) ? roomsRead.data : undefined;
  // An open panel holds the same data; one with an unsettled write stays recoverable.
  if (
    query.isError &&
    !base &&
    editor &&
    !interactionLocked &&
    !(roomsAlone && editor.selection.kind === "room")
  )
    setEditor(undefined);
  // A tab's own list is read when that tab opens.
  const closuresKey = [...studioKey, "closures"] as const;
  const closures = useQuery({
    queryKey: closuresKey,
    queryFn: (readContext) => readStudioCenterClosures(scope, readContext),
    enabled: section === "closures",
    ...temporaryReadRetry,
  });
  const agreementsKey = (source?: StudioBase) =>
    [
      ...studioKey,
      "agreements",
      source?.setup.plan,
      source?.setup.center.state === "known" ? source.setup.center.value.week : undefined,
      source?.instructors.map((item) => item.person.id),
    ] as const;
  const agreements = useQuery({
    queryKey: agreementsKey(base),
    queryFn: (readContext) => readStudioCenterAgreements(scope, base!, readContext),
    enabled: section === "agreements" && Boolean(base),
    ...temporaryReadRetry,
  });
  const roles =
    keepsReadContent(workspace) && workspace.data?.selected?.id === scope.orgId
      ? workspaceRoles(workspace.data, scope.centerId)
      : [];
  // The center's own list leaves out what it never opened; only these roles can read the rest.
  const canReadOrganization =
    workspace.data?.selected?.access_mode !== "bootstrap" &&
    (roles.includes("owner") || roles.includes("org_manager"));
  const organizationDisciplines = useQuery({
    queryKey: [...studioKey, "organization-disciplines"],
    queryFn: (readContext) => readDisciplineCatalog(scope, "organization", readContext),
    enabled: section === "resources" && canReadOrganization,
    ...temporaryReadRetry,
  });
  const sectionRead =
    section === "closures" ? closures : section === "agreements" ? agreements : query;
  const sectionError = sectionRead.error;
  async function refreshStudio() {
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateCachedFamilies(queries, [
      studioKey,
      ["schedule-sources", scope.accountId, scope.orgId, scope.centerId],
      scheduleCacheKeys.availability(scope),
    ]);
    assertCurrent();
    // Several native commands use this snapshot as their mandatory result.
    // Keep both the snapshot and its plan read on the strict account path.
    const data = await queries.fetchQuery({
      queryKey,
      queryFn: () =>
        readStudioSnapshot(
          scope,
          canReadPlan
            ? async () => (await readSettingsSubscription(scope)).subscription
            : undefined,
        ),
      staleTime: 0,
      retry: false,
    });
    // The open tab's list is part of the result its editors confirm.
    const strict = { staleTime: 0, retry: false } as const;
    return {
      data: studioSnapshot(
        data,
        section === "closures"
          ? await queries.fetchQuery({
              queryKey: closuresKey,
              queryFn: () => readStudioCenterClosures(scope),
              ...strict,
            })
          : undefined,
        section === "agreements"
          ? await queries.fetchQuery({
              queryKey: agreementsKey(data),
              queryFn: () => readStudioCenterAgreements(scope, data),
              ...strict,
            })
          : undefined,
      ),
    };
  }
  async function refreshRoom() {
    const assertCurrent = capturePrivateReadback(queries);
    const filters = { queryKey, exact: true };
    const source = queries.getQueryCache().find(filters);
    const rooms = await refreshStudioRooms(queries, scope);
    assertCurrent();
    if (!source || queries.getQueryCache().find(filters) !== source)
      throw new Error("STUDIO_UNAVAILABLE");
    if (!keepsReadContent(source.state)) return { rooms, classes: [], disciplines: [] };
    const current = source.state.data as StudioBase;
    const resources = { ...current.resources, rooms };
    const setup = { ...current.setup, activeRooms: rooms.filter((room) => room.active).length };
    await cacheVerifiedReadback(queries, queryKey, { ...current, resources, setup });
    await queries.invalidateQueries({ ...filters, refetchType: "none" });
    return resources;
  }
  useEffect(() => {
    const error = query.error ?? sectionError;
    if (
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
      (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
    )
      void router.invalidate();
  }, [query.error, sectionError, router]);
  const snapshot =
    base &&
    studioSnapshot(
      base,
      keepsReadContent(closures) ? closures.data : undefined,
      keepsReadContent(agreements) ? agreements.data : undefined,
    );
  const week =
    snapshot?.setup.center.state === "known" ? snapshot.setup.center.value.week : undefined;
  const schedule = useQuery({
    ...scheduleRangeQuery(scope, week),
    enabled: Boolean(week),
  });
  const weekly =
    week && keepsReadContent(schedule) && schedule.data
      ? studioWeek(week, schedule.data.entries)
      : undefined;
  const mapped = snapshot
    ? studioViewData(snapshot, t, localTimezone, observedInstructors, weekly)
    : empty;
  const keptFailures = [query, schedule].filter((read) => read.isError && keepsReadContent(read));
  const openedDisciplines = snapshot?.resources.disciplines ?? [];
  const centerDisciplines = [
    ...openedDisciplines,
    ...(
      (keepsReadContent(organizationDisciplines) && snapshot && organizationDisciplines.data) ||
      []
    ).filter((item) => !openedDisciplines.some((opened) => opened.id === item.id)),
  ].map((item) => ({
    id: item.id,
    name: item.name,
    organizationActive: item.state === "active",
    centerActive: item.presentation?.center ? item.presentation.center.state === "active" : null,
  }));
  const routes: readonly unknown[] = Object.values(router.routesById);
  const data = {
    ...mapped,
    rooms:
      roomsAlone?.map((room) => ({ ...room, classes: [], weeklySessions: null })) ?? mapped.rooms,
    centerDisciplines,
    closures: mapped.closures.filter(
      (item) => (item.personId !== null) === (page === "instructors"),
    ),
    weeklyPending: Boolean(week && schedule.isPending),
    weeklyRead: weekly !== undefined,
    setup: mapped.setup.map((item) => ({
      ...item,
      available:
        item.available !== false &&
        (!item.route ||
          routes.some(
            (route) =>
              !!route &&
              typeof route === "object" &&
              "fullPath" in route &&
              route.fullPath === item.route,
          )),
    })),
  };
  const center = snapshot?.setup.center.state === "known" ? snapshot.setup.center.value : undefined;
  // The editor reads and retries its own document, so an unread center must not hide it.
  const timezone =
    center?.timezone ??
    workspace.data?.centers.find((item) => item.id === scope.centerId)?.timezone;
  const path = `/o/${encodeURIComponent(scope.orgId)}/c/${encodeURIComponent(scope.centerId)}`;
  function resourceDescription(kind: "room" | "class", id?: string) {
    const count = (kind === "room" ? mapped.rooms : mapped.classes).find(
      (item) => item.id === id,
    )?.weeklySessions;
    if (kind === "class")
      return count == null
        ? t(($) => $.studio.programFieldsHint)
        : t(($) => $.studio.classWeeklySessions, { count });
    if (id) return count == null ? undefined : t(($) => $.studio.roomWeeklySessions, { count });
    return mapped.roomLimit === null
      ? undefined
      : t(($) => $.studio.roomUsageCount, {
          count: mapped.rooms.filter((room) => room.active).length,
          limit: mapped.roomLimit,
        });
  }
  return (
    <>
      <StudioView
        page={page}
        data={data}
        section={section}
        onSectionChange={(next) => {
          void navigate({
            to: studioPaths[page],
            params: { orgId: scope.orgId, centerId: scope.centerId },
            search: { section: next },
            replace: true,
          });
        }}
        interactionLocked={interactionLocked}
        state={base ? "ready" : query.isError ? "error" : "loading"}
        sectionState={
          keepsReadContent(sectionRead) ? "ready" : sectionRead.isError ? "error" : "loading"
        }
        canAdd={!query.isError}
        roomsAlone={roomsAlone !== undefined}
        onRefreshRetry={
          keptFailures.length
            ? () => {
                for (const read of keptFailures) void read.refetch();
              }
            : undefined
        }
        sectionStale={sectionRead !== query && sectionRead.isError}
        onSectionRetry={() => {
          void sectionRead.refetch();
        }}
        onWeeklyRetry={() => {
          void (week ? schedule : query).refetch();
        }}
        onWorkCalendar={
          page === "rooms" && snapshot && timezone && center?.workCalendar !== false
            ? () => setWorkCalendarOpen(true)
            : undefined
        }
        onDiscipline={roles.includes("center_manager") ? setDisciplineId : undefined}
        organizationHref={canReadOrganization ? `${path}/organization` : undefined}
        onDisciplineRetry={
          organizationDisciplines.isError
            ? () => {
                void organizationDisciplines.refetch();
              }
            : undefined
        }
        instructorsHref={`${path}/instructors`}
        settingsHref={`${path}/center-settings`}
        earningsHref={`${path}/earnings`}
        onRetry={() => {
          void query.refetch();
        }}
        noticeContent={
          page !== "rooms" &&
          pendingInstructor && (
            <Alert role="status">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                {t(($) => $.studio.resumeInstructorSetup)}
                <Button
                  variant="outline"
                  isDisabled={!snapshot}
                  onPress={() => {
                    if (snapshot)
                      setEditor({
                        selection: { kind: "instructor" },
                        snapshot,
                        enrollment: "resume",
                      });
                  }}
                >
                  {t(($) => $.studio.continueEnrollment)}
                </Button>
              </AlertDescription>
            </Alert>
          )
        }
        editorControl={{
          selection: editor?.selection,
          onChange: (selection) => {
            if (!selection) {
              setEditor(undefined);
              return;
            }
            if (snapshot || (roomsAlone && selection.kind === "room"))
              setEditor({ selection, snapshot });
          },
        }}
        availabilityContent={
          <StudioAvailabilityReader
            scope={scope}
            instructors={page === "rooms" ? [] : data.instructors}
            rooms={page === "instructors" ? [] : data.rooms}
            today={center?.today}
            timezone={center?.timezone}
            onLockChange={publishLock}
            onRefresh={async () => {
              await refreshStudio();
            }}
          />
        }
        renderEditor={(selection, onClose) => {
          if (!editor) return null;
          if (selection.kind === "room" || selection.kind === "class") {
            return (
              <StudioResourceEditor
                key={`${scope.accountId}:${scope.orgId}:${scope.centerId}:${selection.kind}:${selection.id ?? "new"}`}
                scope={scope}
                selection={{ kind: selection.kind, id: selection.id }}
                description={resourceDescription(selection.kind, selection.id)}
                resources={
                  editor.snapshot?.resources ?? {
                    rooms: roomsRead.data ?? [],
                    classes: [],
                    disciplines: [],
                  }
                }
                onLockChange={publishLock}
                onRefresh={async () => {
                  if (selection.kind === "room") return refreshRoom();
                  const result = await refreshStudio();
                  if (!result.data) throw new Error("STUDIO_UNAVAILABLE");
                  return result.data.resources;
                }}
                onClose={onClose}
              />
            );
          }
          const captured = editor.snapshot;
          if (!captured) return null;
          const capturedData = studioViewData(captured, t, localTimezone);
          if (selection.kind === "instructor" && !selection.id) {
            if (!pendingInstructor || !editor.enrollment)
              return (
                <NewInstructorPerson
                  scope={scope}
                  lessons={capturedData.classes
                    .filter((lesson) => lesson.active)
                    .map((lesson) => ({
                      ...lesson,
                      room:
                        lesson.room ??
                        (capturedData.rooms
                          .filter((room) => weekly?.rooms.get(room.id)?.has(lesson.id))
                          .map((room) => room.name)
                          .join(", ") ||
                          null),
                    }))}
                  onSelected={selectEnrollmentPerson}
                  onClose={onClose}
                  onLockChange={publishLock}
                />
              );
            return (
              <InstructorEnrollmentSheet
                key={`${scope.accountId}:${scope.orgId}:${scope.centerId}:${pendingInstructor.personId}`}
                scope={scope}
                personId={pendingInstructor.personId}
                initialJob={pendingInstructor.job}
                sendOnOpen={editor.enrollment === "invite"}
                classIds={
                  proposals.find((item) => item.personId === pendingInstructor.personId)?.classIds
                }
                onJob={(job) => {
                  updateProposal(pendingInstructor.personId);
                  recordEnrollmentJob(pendingInstructor.personId, job);
                }}
                onChooseAnother={() => setPendingInstructor(undefined)}
                onClose={onClose}
                onLockChange={publishLock}
                onReady={async (personId, isCurrent) => {
                  const result = await refreshStudio();
                  if (!result.data) throw new Error("STUDIO_UNAVAILABLE");
                  if (!isCurrent()) return false;
                  if (!proposals.some((draft) => draft.personId === personId))
                    setPendingInstructor(proposals[0]);
                  setEditor({
                    selection: { kind: "instructor", id: personId },
                    snapshot: result.data,
                  });
                  return true;
                }}
              />
            );
          }
          if (selection.kind === "instructor" && selection.id)
            return (
              <StudioInstructorEditor
                key={`${scope.accountId}:${scope.orgId}:${scope.centerId}:${selection.id}`}
                scope={scope}
                personId={selection.id}
                timezone={
                  captured.setup.center.state === "known"
                    ? captured.setup.center.value.timezone
                    : undefined
                }
                previewData={capturedData}
                weeklySessions={
                  mapped.instructors.find((item) => item.id === selection.id)?.weeklySessions
                }
                classIds={proposals.find((draft) => draft.personId === selection.id)?.classIds}
                onSaved={(personId) => {
                  updateProposal(personId);
                  setPendingInstructor((current) =>
                    current?.personId === personId
                      ? proposals.find((draft) => draft.personId !== personId)
                      : current,
                  );
                }}
                onObserved={observeInstructor}
                onLockChange={publishLock}
                onClose={onClose}
                onRefresh={async () => {
                  const result = await refreshStudio();
                  if (!result.data) throw new Error("STUDIO_UNAVAILABLE");
                  return result.data;
                }}
              />
            );
          if (selection.kind === "closure" && !selection.id)
            return (
              <StudioClosureEditor
                leave={selection.leave}
                scope={scope}
                data={{
                  ...capturedData,
                  rooms: capturedData.rooms.filter((room) => room.active),
                  instructors: capturedData.instructors.filter((person) =>
                    captured.instructors.some(
                      (item) =>
                        item.person.id === person.id &&
                        item.person.relationships.some(
                          (relation) =>
                            relation.center_id === scope.centerId && relation.state === "active",
                        ),
                    ),
                  ),
                }}
                onClose={onClose}
                onLockChange={publishLock}
                onRefresh={async () => (await refreshStudio()).data}
              />
            );
          if (selection.kind === "closure" && selection.id) {
            const record = captured.closures.find((item) => item.id === selection.id);
            if (record)
              return (
                <ClosureLifecycleDetails
                  key={`${scope.accountId}:${record.id}`}
                  scope={scope}
                  record={record}
                  data={capturedData}
                  canDecideLeave={
                    !workspace.isError &&
                    hasWorkspaceManagementScope(workspace.data, scope.centerId)
                  }
                  timezone={
                    captured.setup.center.state === "known"
                      ? captured.setup.center.value.timezone
                      : undefined
                  }
                  onClose={onClose}
                  onLockChange={publishLock}
                  onRefresh={async () => {
                    await refreshStudio();
                  }}
                />
              );
          }
          if (selection.kind === "agreement")
            return (
              <StudioAgreementEditor
                key={`${scope.accountId}:${scope.orgId}:${scope.centerId}:${selection.id ?? "new"}`}
                scope={scope}
                timezone={localTimezone}
                selectedId={selection.id}
                personId={
                  selection.id
                    ? captured.agreements.find((item) => item.id === selection.id)?.person_id
                    : selection.personId
                }
                data={capturedData}
                onClose={onClose}
                onLockChange={publishLock}
                onRefresh={async () => {
                  await invalidateEarningsViews(queries, scope);
                  await refreshStudio();
                }}
              />
            );
          return (
            <StudioSheets
              selection={{ kind: "closure", id: selection.id }}
              data={capturedData}
              onClose={onClose}
            />
          );
        }}
      />
      {disciplineId && (
        <DisciplineEditor
          key={disciplineId}
          scope={scope}
          level="center"
          id={disciplineId}
          scopeLabel={
            workspace.data?.centers.find((item) => item.id === scope.centerId)?.name ?? ""
          }
          onClose={() => {
            if (!interactionLocked) setDisciplineId(undefined);
          }}
          onRefresh={async () => {
            await queries.invalidateQueries({
              queryKey: ["settings-disciplines", scope.accountId, scope.orgId],
              refetchType: "none",
            });
            await refreshStudio();
          }}
          onLockChange={publishLock}
          onAccessLost={accessLost}
          canWrite={roles.includes("center_manager") && !query.isError}
        />
      )}
      {workCalendarOpen && timezone && (
        <WorkCalendarEditor
          scope={scope}
          timezone={timezone}
          onClose={() => {
            if (!interactionLocked) setWorkCalendarOpen(false);
          }}
          onLockChange={publishLock}
          onAccessLost={accessLost}
        />
      )}
    </>
  );
}
