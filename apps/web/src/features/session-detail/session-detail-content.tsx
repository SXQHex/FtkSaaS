import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { OfferPanel } from "../earnings/offer-panel";
import { workspaceQuery } from "../workspace/workspace-query";
import { invalidateSessionDetailViews, sessionDetailKeys } from "./session-detail-query";
import { useCallback, useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  SessionCursorButtons,
  SessionDetailView,
  SessionParticipants,
} from "@/components/session-detail-view";
import { SessionWaitlistController } from "./session-waitlist-controller";
import { SessionAttendanceController } from "./session-attendance-controller";
import { SessionBookingEditor } from "./session-booking-editor";
import {
  readSessionParticipants,
  readSessionAttendance,
  readSessionHeader,
} from "./session-detail-read";
import { useScheduleClock } from "../schedule/schedule-time";
import { readScheduleSession } from "../schedule/schedule-read";
import { offersAction, workspaceRoles } from "../workspace/workspace";
import { readPeoplePage } from "../people/people";
import { CancelReservation } from "../member-profile/cancel-reservation";
import { readProfileDisciplines } from "../member-profile/profile-read";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { formatDisplayDay } from "../../lib/display-date-time";
import { ReadRetryButton } from "@/components/read-retry-button";
import type { ClientScope } from "../../lib/scoped-backend";
import type { Permission } from "@ftksaas/api-contracts";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";

function isSessionAccessLost(failure: unknown) {
  const code =
    failure instanceof BackendError
      ? failure.code
      : failure instanceof Error
        ? failure.message
        : undefined;
  return !!code && ["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED"].includes(code);
}

export function SessionDetailContent({
  scope,
  sessionId,
  initialTab,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  sessionId: string;
  initialTab?: "participants" | "attendance" | "waitlist";
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    navigate = useNavigate(),
    queries = useQueryClient();
  const clock = useScheduleClock();
  const [sourceRevoked, setSourceRevoked] = useState(false),
    [booking, setBooking] = useState(false),
    [offerLocked, setOfferLocked] = useState(false),
    [bookingLocked, setBookingLocked] = useState(false),
    [cancelLocked, setCancelLocked] = useState(false),
    [waitlistLocked, setWaitlistLocked] = useState(false),
    [attendanceLocked, setAttendanceLocked] = useState(false);
  const locked = offerLocked || bookingLocked || cancelLocked || attendanceLocked || waitlistLocked;
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [page, setPage] = useState(0),
    [tab, setTab] = useState(initialTab ?? "participants"),
    [refreshRevision, setRefreshRevision] = useState(0),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState<string>();
  const [person, setPerson] = useState<{ id: string; name: string }>(),
    [peopleCursors, setPeopleCursors] = useState<(string | undefined)[]>([undefined]),
    [peoplePage, setPeoplePage] = useState(0);
  const [cancel, setCancel] = useState<{ id: string; personId: string; name: string }>();
  const [verifiedSession, setVerifiedSession] =
    useState<Awaited<ReturnType<typeof readScheduleSession>>>();
  const prefix = sessionDetailKeys.session(scope, sessionId);
  const resetAccess = useCallback(() => {
    queries.removeQueries({
      queryKey: ["session-detail", scope.accountId, scope.orgId, scope.centerId],
    });
    void router.invalidate();
  }, [queries, router, scope.accountId, scope.orgId, scope.centerId]);
  const accessLost = useCallback(
    (failure: unknown) => {
      if (!isSessionAccessLost(failure)) return false;
      setSourceRevoked(true);
      resetAccess();
      return true;
    },
    [resetAccess],
  );
  async function guardedRead<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (failure) {
      accessLost(failure);
      throw failure;
    }
  }
  const workspace = useQuery(workspaceQuery(queries, scope.accountId, scope.orgId));
  const workspaceRevoked = isSessionAccessLost(workspace.error);
  const invalid = sourceRevoked || workspaceRevoked;
  useEffect(() => {
    if (workspaceRevoked) resetAccess();
  }, [workspaceRevoked, resetAccess]);
  const workspaceData = keepsReadContent(workspace) ? workspace.data : undefined;
  const center = workspaceData?.centers.find((row) => row.id === scope.centerId && row.accessible);
  // Staff without a planning permission take the room name from the session itself.
  const canReadRooms =
    offersAction(workspaceData, scope.centerId, "schedule.manage") ||
    offersAction(workspaceData, scope.centerId, "event.manage");
  const session = useQuery({
    queryKey: [...prefix, "session"],
    queryFn: (readContext) =>
      guardedRead(() =>
        readScheduleSession(scope, sessionId, true, readContext, {
          include_title: true,
          include_person_display_names: true,
        }),
      ),
    enabled: Boolean(center && !invalid),
    ...temporaryReadRetry,
  });
  // A temporary failure keeps the verified session on screen; a running command never trusts it.
  const readable = locked ? !session.isError : keepsReadContent(session);
  const liveNative = center && readable && !invalid ? session.data : undefined;
  // Keep the controller instance across a failed readback. Only its command
  // recovery can render while the source is unavailable.
  if (liveNative && liveNative !== verifiedSession) setVerifiedSession(liveNative);
  const native = liveNative ?? (locked || preservePending ? verifiedSession : undefined);
  const recoveryOnly = !liveNative;
  // The calendar carries the room names of a session the reader does not teach.
  const rooms = useQuery({
    queryKey: [...prefix, "rooms", liveNative?.version],
    queryFn: async (readContext) => {
      const row = await guardedRead(() =>
        readSessionHeader(scope, liveNative!, readContext, {
          include_session_summary: true,
          include_management_labels: true,
        }),
      );
      return row.session_summary?.room_labels ?? null;
    },
    enabled: Boolean(liveNative && !liveNative.room_labels && canReadRooms),
    ...temporaryReadRetry,
  });
  const disciplines = useQuery({
    queryKey: ["profile-disciplines", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (readContext) => guardedRead(() => readProfileDisciplines(scope, readContext)),
    enabled: Boolean(center && !invalid),
    ...temporaryReadRetry,
  });
  const reservations = useQuery({
    queryKey: sessionDetailKeys.participants(scope, sessionId, person?.id, cursors[page]),
    queryFn: (readContext) =>
      guardedRead(() =>
        readSessionParticipants(scope, sessionId, person?.id, cursors[page], readContext),
      ),
    enabled: Boolean(center && !invalid),
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  const attendance = useQuery({
    queryKey: [...prefix, "attendance"],
    queryFn: (readContext) =>
      guardedRead(() => readSessionAttendance(scope, sessionId, readContext, true)),
    enabled: Boolean(center && !invalid),
    ...temporaryReadRetry,
  });
  const people = useQuery({
    queryKey: [...prefix, "search", query, peopleCursors[peoplePage]],
    queryFn: (readContext) =>
      guardedRead(() =>
        readPeoplePage(
          scope,
          query!,
          peopleCursors[peoplePage],
          undefined,
          undefined,
          undefined,
          readContext,
        ),
      ),
    enabled: query !== undefined && Boolean(liveNative),
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function refresh() {
    // Native receipt/result reading happens in the command. Mark all cached
    // variants stale, but never refetch a potentially invalid continuation.
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateSessionDetailViews(queries, scope, sessionId);
    assertCurrent();
    const latest = await session.refetch({ throwOnError: true });
    if (!latest.data) throw new Error("SESSION_DETAIL_READBACK_UNAVAILABLE");
    const version = latest.data.version;
    assertCurrent();
    await queries.fetchQuery({
      queryKey: sessionDetailKeys.participants(scope, sessionId, person?.id),
      queryFn: () => guardedRead(() => readSessionParticipants(scope, sessionId, person?.id)),
      staleTime: 0,
      retry: false,
    });
    // Other non-paginated, visible projections still need their native reads.
    // Do not reread the waitlist or participant cursor families here.
    assertCurrent();
    await Promise.all([
      attendance.refetch(),
      ...(version === native?.version && rooms.isEnabled ? [rooms.refetch()] : []),
    ]);
    assertCurrent();
    setCursors([undefined]);
    setPage(0);
    setRefreshRevision((value) => value + 1);
  }
  const unavailable = invalid ? (
    <Alert variant="destructive">
      <AlertDescription>{t(($) => $.auth.readError)}</AlertDescription>
    </Alert>
  ) : session.isError || (!center && !preservePending && !workspace.isPending) ? (
    <div className="flex items-center gap-1">
      <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
        {t(($) => $.sessionDetail.unread)}
      </h1>
      <ReadRetryButton
        isDisabled={session.isFetching || workspace.isFetching}
        onPress={() => {
          if (workspace.isError || !center) void workspace.refetch();
          if (center) void session.refetch();
        }}
      />
    </div>
  ) : (
    <div className="flex flex-col gap-4">
      <p role="status">{t(($) => $.sessionDetail.loading)}</p>
      <Skeleton className="h-24" />
      <Skeleton className="h-80" />
    </div>
  );
  if (!native) return unavailable;
  const past = Date.parse(native.ends_at) <= clock;
  const canChangeSession = native.state === "planned" && Date.parse(native.starts_at) > clock;
  const unknown = t(($) => $.sessionDetail.unknown),
    currentAttendance =
      keepsReadContent(attendance) &&
      attendance.data?.session_version === native.version &&
      attendance.data.closure_state === native.attendance_state
        ? attendance.data
        : undefined;
  const startsAt = new Date(native.starts_at);
  const date = center
    ? [
        displayDateTime({
          dateStyle: "medium",
          timeZone: center.timezone,
        }).format(startsAt),
        displayDateTime({ weekday: "long", timeZone: center.timezone }).format(startsAt),
      ].join(", ")
    : unknown;
  const time = center
    ? displayDateTime({ timeStyle: "short", timeZone: center.timezone })
    : undefined;
  const title = native.title ?? t(($) => $.sessionDetail.title);
  const participantPage = keepsReadContent(reservations) ? reservations.data : undefined;
  const selectedRows = participantPage?.items ?? [];
  const participantCursor = participantPage?.next_cursor;
  const peopleCursor = people.isError ? undefined : people.data?.next_cursor;
  const participantCounts =
    !person &&
    page === 0 &&
    participantPage &&
    !reservations.isPlaceholderData &&
    !participantPage.next_cursor
      ? {
          active: selectedRows.filter(({ reservation }) => reservation.state === "active").length,
          cancelled: selectedRows.filter(({ reservation }) => reservation.state === "cancelled")
            .length,
        }
      : undefined;
  const blocked = locked || !center || session.isError;
  const changePerson = (next?: { id: string; name: string }) => {
    if (blocked) return;
    setCursors([undefined]);
    setPage(0);
    setPerson(next);
  };
  const instructorNames = new Map(native.person_labels?.map((row) => [row.person_id, row.name]));
  const teacherRows = [
    ...new Set(
      native.assignments.filter((row) => row.duty === "instructor").map((row) => row.person_id),
    ),
  ].map((id) => ({ id, name: instructorNames.get(id) ?? unknown }));
  const disciplineData = keepsReadContent(disciplines) ? disciplines.data : undefined;
  const roomLabels = native.room_labels ?? (keepsReadContent(rooms) ? rooms.data : undefined);
  const offers = (permission: Permission) =>
    offersAction(workspaceData, scope.centerId, permission);
  const canBook = offers("reservation.write");
  const roles = workspaceRoles(workspaceData, scope.centerId);
  return (
    <SessionWaitlistController
      scope={scope}
      session={native}
      title={title}
      visible={tab === "waitlist"}
      readOnly={past || !canBook}
      canReadOfferPolicy={roles.some(
        (role) => role === "owner" || role === "org_manager" || role === "center_manager",
      )}
      recoveryOnly={recoveryOnly}
      refreshRevision={refreshRevision}
      timezone={center?.timezone}
      ownPersonId={workspaceData?.selected?.self_context?.person_id}
      disabled={
        offerLocked ||
        booking ||
        Boolean(cancel) ||
        attendanceLocked ||
        recoveryOnly ||
        session.isError
      }
      onLockChange={setWaitlistLocked}
      onAccessLost={accessLost}
      onRefresh={refresh}
    >
      {(waitlistUi) => (
        <SessionAttendanceController
          scope={scope}
          canCorrectAttendance={roles.includes("center_manager")}
          allowStartAttendance={roles.includes("instructor") || offers("attendance.close")}
          allowCloseAttendance={roles.includes("instructor") || offers("attendance.close")}
          allowMarkAttendance={roles.includes("instructor") || offers("attendance.draft")}
          session={native}
          recoveryOnly={recoveryOnly}
          attendance={currentAttendance}
          loading={attendance.isPending}
          unread={attendance.isError}
          names={
            new Map(
              selectedRows.flatMap((row) =>
                row.person ? [[row.reservation.person_id, row.person.display_name] as const] : [],
              ),
            )
          }
          instructors={teacherRows}
          timezone={center?.timezone}
          disabled={
            offerLocked ||
            booking ||
            Boolean(cancel) ||
            waitlistLocked ||
            recoveryOnly ||
            session.isError ||
            attendance.isError
          }
          onLockChange={setAttendanceLocked}
          onAccessLost={accessLost}
          onRefresh={refresh}
          onRetry={() => {
            if (!attendance.isError) void session.refetch();
            void attendance.refetch();
          }}
        >
          {(attendanceUi) => (
            <SessionDetailView
              tab={tab}
              onTab={setTab}
              title={title}
              onRetry={session.isError ? () => void session.refetch() : undefined}
              badges={[
                t(($) => $.schedule.sessionStates[native.state]),
                t(($) => $.schedule.formats[native.format]),
                t(($) =>
                  native.attendance_state === "open"
                    ? $.sessionDetail.open
                    : $.sessionDetail.closed,
                ),
              ]}
              scheduleHref={`/o/${scope.orgId}/c/${scope.centerId}/schedule`}
              capacity={native.capacity}
              facts={[
                {
                  label: t(($) => $.studio.discipline),
                  value: disciplines.isPending
                    ? undefined
                    : (disciplineData?.find((row) => row.id === native.discipline_id)?.name ??
                      unknown),
                  onRetry: disciplines.isError ? () => void disciplines.refetch() : undefined,
                },
                { label: t(($) => $.sessionDetail.date), value: date },
                {
                  label: t(($) => $.sessionDetail.time),
                  value: time
                    ? `${time.format(startsAt)} - ${time.format(new Date(native.ends_at))}`
                    : unknown,
                },
                {
                  label: t(($) => $.sessionDetail.duration),
                  value: t(($) => $.sessionDetail.minutes, {
                    minutes: Math.round(
                      (Date.parse(native.ends_at) - Date.parse(native.starts_at)) / 60000,
                    ),
                  }),
                },
                {
                  label: t(($) => $.sessionDetail.room),
                  value: rooms.isLoading
                    ? undefined
                    : roomLabels
                      ? roomLabels.map((row) => row.name).join(" · ") || "–"
                      : unknown,
                  onRetry: rooms.isError ? () => void rooms.refetch() : undefined,
                },
              ]}
              instructors={teacherRows}
              offers={
                native.instructor_required !== undefined &&
                center &&
                (roles.includes("center_manager") ||
                  roles.includes("owner") ||
                  roles.includes("org_manager")) && (
                  <OfferPanel
                    key={sessionId}
                    scope={scope}
                    session={native}
                    timezone={center.timezone}
                    canManage={roles.includes("center_manager")}
                    disabled={blocked && !offerLocked}
                    assigned={teacherRows}
                    onLockChange={setOfferLocked}
                    onAccessLost={accessLost}
                    onRefresh={refresh}
                  />
                )
              }
              actions={{
                locked: blocked,
                start: attendanceUi.onStart,
                edit:
                  canChangeSession && offers("schedule.manage")
                    ? () => {
                        void navigate({
                          to: "/o/$orgId/c/$centerId/schedule",
                          params: { orgId: scope.orgId, centerId: scope.centerId },
                          search: { session: sessionId, action: "edit" },
                        });
                      }
                    : undefined,
                cancel:
                  canChangeSession && offers("center.manage")
                    ? () => {
                        void navigate({
                          to: "/o/$orgId/c/$centerId/schedule",
                          params: { orgId: scope.orgId, centerId: scope.centerId },
                          search: { session: sessionId, action: "cancel" },
                        });
                      }
                    : undefined,
                instructor:
                  canChangeSession && offers("schedule.manage")
                    ? () => {
                        void navigate({
                          to: "/o/$orgId/c/$centerId/schedule",
                          params: { orgId: scope.orgId, centerId: scope.centerId },
                          search: { session: sessionId, action: "instructor" },
                        });
                      }
                    : undefined,
              }}
              participantCount={participantCounts?.active}
              waitlistCount={waitlistUi.count}
              participants={
                <SessionParticipants
                  counts={participantCounts}
                  replacing={reservations.isPlaceholderData}
                  state={participantPage ? "ready" : reservations.isPending ? "loading" : "unread"}
                  onRetry={
                    reservations.isError
                      ? () => {
                          void reservations.refetch();
                        }
                      : undefined
                  }
                  rows={selectedRows.map((row) => {
                    const entry = currentAttendance?.entries.find(
                      (item) =>
                        item.reservation_id === row.reservation.id &&
                        item.person_id === row.reservation.person_id,
                    );
                    const name = row.person?.display_name ?? unknown;
                    return {
                      id: row.reservation.id,
                      name,
                      category: row.reservation.booking_category
                        ? t(($) => $.sessionDetail[row.reservation.booking_category!])
                        : t(($) => $.sessionDetail.noCategory),
                      rights: (() => {
                        const summary = row.reservation.source_summary;
                        if (!summary) return { label: unknown };
                        if (summary.status !== "available")
                          return {
                            label: t(($) => $.sessionDetail.sourceStatuses[summary.status]),
                          };
                        return {
                          label:
                            summary.kind === "timed" || summary.available_credits == null
                              ? summary.product_name
                              : t(($) => $.sessionDetail.productWithRemainingRights, {
                                  name: summary.product_name,
                                  available: summary.available_credits,
                                }),
                          detail: t(($) => $.sessionDetail.assignedSource, {
                            name: summary.product_name,
                            available:
                              summary.kind === "timed"
                                ? t(($) => $.sessionDetail.timedRight)
                                : t(($) => $.sessionDetail.credits, {
                                    available: summary.available_credits ?? unknown,
                                  }),
                            state: t(($) => $.sessionDetail.sourceSaleStates[summary.sale_state]),
                            start: formatDisplayDay(summary.start_date),
                            end: formatDisplayDay(summary.end_date),
                          }),
                        };
                      })(),
                      reservation:
                        row.reservation.state === "cancelled"
                          ? t(($) => $.sessionDetail.cancelled)
                          : t(($) => $.memberProfile.reservationStates[row.reservation.state]),
                      reservationState: row.reservation.state,
                      attendance:
                        row.reservation.state === "cancelled" && !entry
                          ? undefined
                          : !currentAttendance
                            ? attendance.isPending
                              ? undefined
                              : unknown
                            : !entry
                              ? t(($) => $.memberProfile.attendanceNoEntry)
                              : !currentAttendance.actual_started_at && entry.result === "unmarked"
                                ? t(($) => $.sessionDetail.attendanceNotStarted)
                                : native.attendance_state === "closed"
                                  ? t(($) => $.memberProfile.attendanceResults[entry.result])
                                  : t(($) => $.memberProfile.attendanceDraft, {
                                      result: t(
                                        ($) => $.memberProfile.attendanceResults[entry.result],
                                      ),
                                    }),
                      onCancel:
                        !past &&
                        canBook &&
                        !reservations.isPlaceholderData &&
                        row.reservation.state === "active" &&
                        !blocked &&
                        !booking &&
                        !cancel
                          ? () =>
                              setCancel({
                                id: row.reservation.id,
                                personId: row.reservation.person_id,
                                name,
                              })
                          : undefined,
                    };
                  })}
                  search={search}
                  onSearch={setSearch}
                  onQuery={() => {
                    if (blocked) return;
                    setQuery(search.trim());
                    setPeopleCursors([undefined]);
                    setPeoplePage(0);
                    changePerson();
                    if (query === search.trim()) void people.refetch();
                  }}
                  onAdd={
                    !past && canBook && native.state === "planned" && !blocked
                      ? () => setBooking(true)
                      : undefined
                  }
                  locked={blocked}
                  filteredPerson={person?.name}
                  onClear={() => changePerson()}
                  notice={
                    <>
                      {query !== undefined && (
                        <div className="flex flex-col gap-3">
                          <Field>
                            <div className="flex items-center gap-1">
                              <FieldLabel htmlFor="session-person-filter">
                                {t(($) => $.sessionDetail.peopleCandidates)}
                              </FieldLabel>
                              {people.isError && (
                                <ReadRetryButton
                                  isDisabled={people.isFetching}
                                  onPress={() => {
                                    void people.refetch();
                                  }}
                                />
                              )}
                            </div>
                            <NativeSelect
                              id="session-person-filter"
                              className="w-full"
                              value={person?.id ?? ""}
                              disabled={blocked || people.isFetching || people.isError}
                              onChange={(event) => {
                                const row = people.data?.items.find(
                                  (item) => item.id === event.target.value,
                                );
                                changePerson(
                                  row ? { id: row.id, name: row.display_name } : undefined,
                                );
                              }}
                            >
                              <NativeSelectOption value="">
                                {t(($) => $.sessionDetail.choosePerson)}
                              </NativeSelectOption>
                              {!people.isError &&
                                people.data?.items.map((row) => (
                                  <NativeSelectOption key={row.id} value={row.id}>
                                    {row.display_name}
                                  </NativeSelectOption>
                                ))}
                            </NativeSelect>
                          </Field>
                          <p className="text-xs text-muted-foreground">
                            {t(($) => $.sessionDetail.chooseSearchPerson)}
                          </p>
                          <SessionCursorButtons
                            disabled={blocked || people.isFetching}
                            previous={
                              peoplePage > 0
                                ? () => {
                                    changePerson();
                                    setPeoplePage((value) => value - 1);
                                  }
                                : undefined
                            }
                            next={
                              peopleCursor
                                ? () => {
                                    changePerson();
                                    setPeopleCursors((old) => [
                                      ...old.slice(0, peoplePage + 1),
                                      peopleCursor,
                                    ]);
                                    setPeoplePage((value) => value + 1);
                                  }
                                : undefined
                            }
                          />
                        </div>
                      )}
                    </>
                  }
                  pagination={
                    (page > 0 || participantCursor) && (
                      <SessionCursorButtons
                        disabled={blocked || reservations.isFetching}
                        previous={page > 0 ? () => setPage((value) => value - 1) : undefined}
                        next={
                          participantCursor
                            ? () => {
                                setCursors((old) => [...old.slice(0, page + 1), participantCursor]);
                                setPage((value) => value + 1);
                              }
                            : undefined
                        }
                      />
                    )
                  }
                />
              }
              attendance={attendanceUi.panel}
              waitlist={waitlistUi.panel}
              fallback={recoveryOnly ? unavailable : undefined}
              overlays={
                <>
                  {attendanceUi.overlays}
                  {waitlistUi.overlay}
                  {booking && (
                    <SessionBookingEditor
                      scope={scope}
                      session={native}
                      title={title}
                      timezone={center?.timezone}
                      recoveryOnly={recoveryOnly}
                      onClose={() => setBooking(false)}
                      onLockChange={setBookingLocked}
                      onAccessLost={accessLost}
                      onRefresh={refresh}
                    />
                  )}
                  {cancel && (
                    <CancelReservation
                      scope={scope}
                      personId={cancel.personId}
                      reservationId={cancel.id}
                      sessionId={sessionId}
                      label={cancel.name}
                      sourceAvailable={!recoveryOnly && !session.isError && !reservations.isError}
                      recoveryOnly={recoveryOnly}
                      onClose={() => setCancel(undefined)}
                      onLockChange={setCancelLocked}
                      onAccessLost={accessLost}
                      onRefresh={refresh}
                    />
                  )}
                </>
              }
            />
          )}
        </SessionAttendanceController>
      )}
    </SessionWaitlistController>
  );
}
