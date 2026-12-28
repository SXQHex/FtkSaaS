import { useDisplayDateTimeFormat, useDisplayTimeZone } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import { useRouter, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import type { EventView, Permission } from "@ftksaas/api-contracts";
import { offersAction, workspaceRoles } from "../workspace/workspace";
import { getTemporal } from "../../lib/temporal";
import { formatMinorAmount } from "../../lib/money";

import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { EventDetailView, type EventDetailAction } from "@/components/event-detail-view";
import {
  EventAttendanceView,
  type EventAttendanceAction,
} from "@/components/event-attendance-view";
import { EventActionController, type EventActionSelection } from "./event-action-controller";
import { EventEditor } from "./event-editor";
import { studioRoomQuery } from "../studio/studio-rooms-query";
import { studioPages } from "../studio/studio";
import { readEventProducts } from "./events-read";
import { EventRegistrationController } from "./event-registration-controller";
import {
  eventDetailQuery,
  eventDutyNameQuery,
  invalidateEventViews,
  type EventWriteEffects,
} from "./event-query";

export function EventDetailContent({
  scope,
  eventId,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  eventId: string;
  onLockChange: (value: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const accountTimezone = useDisplayTimeZone();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const detailRoute = "/o/$orgId/c/$centerId/events_/$eventId";
  const tab = useSearch({ from: detailRoute, select: (search) => search.tab }) ?? "participants";
  const [locked, setLocked] = useState(false),
    [edit, setEdit] = useState(false),
    [registration, setRegistration] = useState<{ event: EventView; id?: string }>(),
    [action, setAction] = useState<{ before: EventView; selection: EventActionSelection }>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    (!workspace.isError || preservePending) && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const offers = (permission: Permission) =>
    offersAction(workspace.data, scope.centerId, permission);
  const canPrepare = offers("event.manage"),
    canDecide = offers("event.close"),
    canReadRooms = canPrepare || offers("schedule.manage");
  const source = useQuery({
    ...eventDetailQuery(scope, eventId),
    enabled: !!center,
    refetchOnMount: "always",
  });
  const event =
    center && !workspace.isError && !source.isError && source.isFetchedAfterMount
      ? source.data
      : undefined;
  const eventUnavailable = !event;
  const venueRoomName = event?.venue_active_room_name;
  const roomId =
    event?.venue.kind === "internal" && venueRoomName === undefined && canReadRooms
      ? (event.venue.room_id ?? undefined)
      : undefined;
  const room = useQuery({
    ...studioRoomQuery(queries, scope, roomId),
    enabled: !!roomId,
  });
  const duties = event?.duties;
  const dutyIds = useMemo(
    () => [
      ...new Set(
        duties?.flatMap((duty) => (duty.person_display_name === undefined ? [duty.person_id] : [])),
      ),
    ],
    [duties],
  );
  const dutyNames = useQueries({
    queries: dutyIds.map((id) => eventDutyNameQuery(scope, id)),
    combine: (results) => ({
      names: Object.fromEntries(
        dutyIds.map((id, index) => [
          id,
          results[index]?.isError ? undefined : results[index]?.data,
        ]),
      ),
      errors: results.flatMap(({ error }) => (error ? [error] : [])),
    }),
  });

  const startsAt = event?.interval.starts_at;
  const endsAt = event?.interval.ends_at;
  const timezone = accountTimezone ?? event?.timezone;
  const actualStartedAt = event?.actual_started_at;
  const practice = !event?.terms_pending && event?.terms.package_usage === "eligibility_only";
  const products = useQuery({
    queryKey: ["event-allowed-products", scope.accountId, scope.orgId, scope.centerId],
    enabled:
      practice &&
      offers("product.read") &&
      Boolean(event?.terms.allowed_product_version_ids.length),
    retry: false,
    queryFn: ({ client, signal }) =>
      studioPages(async (cursor) => {
        const page = await readEventProducts(scope, cursor, { client, signal });
        return { ...page, next_cursor: page.next_cursor ?? null };
      }),
  });
  const times = useMemo(() => {
    if (!startsAt || !endsAt || !timezone) return undefined;
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    const options = { timeZone: timezone } as const;
    const local = new Intl.DateTimeFormat("sv-SE", {
      ...options,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const weekday = displayDateTime({ ...options, weekday: "short" }).format(start);
    const dayMonth = displayDateTime({
      ...options,
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(start);
    const planned = local.format(start).replace(" ", "T");
    const ends = local.format(end).replace(" ", "T");
    return {
      planned,
      ends,
      date: `${weekday} ${dayMonth}`,
      clock: `${displayDateTime({ ...options, timeStyle: "short" }).format(start)} - ${displayDateTime({ ...options, timeStyle: "short" }).format(end)}`,
      dayMonth,
      startsTodayOrEarlier: planned.slice(0, 10) <= local.format(now).slice(0, 10),
    };
  }, [startsAt, endsAt, timezone, now, displayDateTime]);
  const actualTime = useQuery({
    queryKey: [
      "event-actual-start-time",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      eventId,
      timezone,
      actualStartedAt,
    ],
    enabled: !!actualStartedAt && !!timezone,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const T = await getTemporal();
      signal.throwIfAborted();
      return T.Instant.from(actualStartedAt!)
        .toZonedDateTimeISO(timezone!)
        .toPlainDateTime()
        .toString({ smallestUnit: "minute" });
    },
  });
  const presentationError = actualTime.isError;
  const actual = actualStartedAt ? actualTime.data : "";
  const accessLost = useCallback(
    (cause: unknown) => {
      if (
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(cause.code)) ||
        (cause instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(cause.message))
      ) {
        queries.removeQueries({ queryKey: ["event-detail", scope.accountId] });
        queries.removeQueries({ queryKey: ["event-duty-persons", scope.accountId] });
        void router.invalidate();
        return true;
      }
      return false;
    },
    [queries, router, scope.accountId],
  );
  useEffect(() => {
    for (const cause of [
      workspace.error,
      source.error,
      room.error,
      products.error,
      ...dutyNames.errors,
    ])
      if (cause) accessLost(cause);
  }, [workspace.error, source.error, room.error, products.error, dutyNames.errors, accessLost]);
  const setPending = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  async function refresh(afterWrite: EventWriteEffects) {
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateEventViews(queries, scope, eventId, afterWrite);
    assertCurrent();
    if (!afterWrite.detailVerified) await source.refetch({ throwOnError: true });
    assertCurrent();
  }
  function choose(selection: EventActionSelection) {
    if (event && !locked) setAction({ before: structuredClone(event), selection });
  }
  function detailAction(value: EventDetailAction, id?: string) {
    if (!event || locked) return;
    if (value === "edit") setEdit(true);
    else if (value === "register" || value === "payment")
      setRegistration({ event: structuredClone(event), ...(id ? { id } : {}) });
    else if (value === "publish" || value === "complete") choose({ action: value });
    else if (value === "cancel") choose({ action: value, reason: "" });
    else if (value === "cancel_registration" && id) choose({ action: value, id, reason: "" });
    else if (value === "verify_duty" && id) choose({ action: value, id, reason: "" });
  }
  function attendanceAction(
    value: EventAttendanceAction,
    values?: { actual: string; reason: string },
  ) {
    if (!times || actual === undefined) return;
    if (value === "record_start" || value === "correct_start" || value === "clear_start")
      choose({
        action: value,
        actual: values?.actual ?? actual,
        offset: "",
        reason: values?.reason ?? "",
      });
    else if (value === "close_attendance") choose({ action: value });
    else
      choose({
        action: "correct_attendance",
        id: "",
        result: "unmarked",
        reason: "",
        recordIneligible: false,
      });
  }
  const unknown = t(($) => $.events.unknown),
    allowed = event?.state === "published" || event?.state === "occurred";
  const hasHistory = !!event?.actual_start_history?.length || !!event?.actual_started_at;
  const attendanceActions: EventAttendanceAction[] = !event
    ? []
    : [
        ...(allowed || event.state === "cancelled"
          ? hasHistory
            ? (["correct_start", "clear_start"] as const)
            : event.actual_start_history !== undefined
              ? (["record_start"] as const)
              : (["record_start", "correct_start"] as const)
          : []),
        ...(allowed && event.attendance_state === "open" ? (["close_attendance"] as const) : []),
        ...(event.attendance_state === "closed" ? (["correct_attendance"] as const) : []),
      ].filter((action) => (action === "record_start" ? canPrepare : canDecide));
  const permits = (action: EventDetailAction) => {
    switch (action) {
      case "edit":
        return canPrepare && (canDecide || event?.state === "draft");
      case "complete":
        return canPrepare;
      case "publish":
      case "cancel":
      case "verify_duty":
        return canDecide;
      case "register":
      case "cancel_registration":
        return offers("event.register");
      case "payment":
        return offers("event.register") || offers("finance.collect");
    }
  };
  function renderDetail(event: EventView) {
    const rows = event.registrations;
    const attendanceClosed = event.attendance_state === "closed";
    const count =
      event.active_registration_count ??
      rows?.filter((row) => row.state === "active").length ??
      null;
    const maximum = "kind" in event.capacity ? null : event.capacity.maximum;
    const external = event.venue.kind === "external";
    const venue = external
      ? t(($) => $.events.externalVenue)
      : venueRoomName === undefined && !room.isError && room.data?.active
        ? room.data.name
        : (venueRoomName ?? unknown);
    const fee = event.terms_pending
      ? t(($) => $.events.termsPending)
      : practice
        ? t(($) => $.events.freePractice)
        : formatMinorAmount(event.terms.fee_minor, event.terms.currency, {
            trimZeroFraction: true,
          });
    const published = event.state === "published";
    const enabledActions: EventDetailAction[] = [
      "edit",
      "payment",
      ...(event.state === "draft" && !event.terms_pending ? (["publish"] as const) : []),
      ...(published ? (["cancel", "cancel_registration"] as const) : []),
      ...(published && Date.parse(event.interval.starts_at) <= now ? (["complete"] as const) : []),
      ...(published && count !== null && (maximum === null || count < maximum)
        ? (["register"] as const)
        : []),
      ...(event.state === "occurred" ? (["verify_duty"] as const) : []),
    ];
    return (
      <EventDetailView
        name={event.name}
        state={event.state}
        kind={practice ? t(($) => $.events.editor.practice) : t(($) => $.events.editor.workshop)}
        facts={[
          { label: t(($) => $.eventDetail.drawing.date), value: times?.date ?? unknown },
          {
            label: t(($) => $.eventDetail.drawing.time),
            value: times?.clock ?? unknown,
          },
          { label: t(($) => $.events.columns.venue), value: venue },
          {
            label: t(($) => $.events.columns.fee),
            value: practice ? t(($) => $.eventDetail.drawing.includedFee) : fee,
          },
        ]}
        rows={
          rows?.map((row) => {
            const payment = row.payment_summary;
            const cancelled = row.state === "cancelled";
            const remaining = payment?.status === "available" ? payment.remaining_minor : null;
            const due = remaining != null && BigInt(remaining) > 0n;
            const money = (minor: string, currency: string) =>
              formatMinorAmount(minor, currency, { trimZeroFraction: true });
            let paymentLabel: string = payment
              ? t(($) => $.eventDetail.paymentStates[payment.status])
              : t(($) => $.eventDetail.paymentUnread);
            let exactLabel: string | undefined;
            let paymentVariant: "outline" | "secondary" | "success" = "secondary";
            if (cancelled) paymentLabel = t(($) => $.events.cancelledRow);
            else if (payment?.status === "no_cash_due")
              paymentLabel = t(($) => $.events.freePractice);
            else if (payment?.status === "available" && payment.currency && remaining != null) {
              if (due) {
                paymentLabel = t(($) => $.eventDetail.drawing.paymentDue, {
                  amount: money(remaining, payment.currency),
                });
                exactLabel = t(($) => $.eventDetail.drawing.paymentDue, {
                  amount: formatMinorAmount(remaining, payment.currency),
                });
                paymentVariant = "outline";
              } else if (payment.paid_minor != null && BigInt(payment.paid_minor) > 0n) {
                paymentLabel = t(($) => $.eventDetail.drawing.paymentPaid, {
                  amount: money(payment.paid_minor, payment.currency),
                });
                exactLabel = t(($) => $.eventDetail.drawing.paymentPaid, {
                  amount: formatMinorAmount(payment.paid_minor, payment.currency),
                });
                paymentVariant = "success";
              }
            }
            return {
              id: row.id,
              name: row.display_name,
              rights:
                row.package_name ??
                (row.package_eligible === true
                  ? t(($) => $.eventDetail.eligible)
                  : row.package_eligible === false
                    ? t(($) => $.eventDetail.ineligible)
                    : "—"),
              payment: { label: paymentLabel, variant: paymentVariant, exactLabel },
              attendance: cancelled
                ? null
                : {
                    label:
                      !event.actual_started_at && row.attendance_result === "unmarked"
                        ? t(($) => $.eventDetail.drawing.notStarted)
                        : t(($) => $.eventDetail.results[row.attendance_result]),
                    variant:
                      row.attendance_result === "attended"
                        ? "success"
                        : row.attendance_result === "no_show"
                          ? "destructive-outline"
                          : "secondary",
                  },
              warning:
                !cancelled && row.package_eligible === false
                  ? t(($) => $.eventDetail.drawing.eligibilityWarning)
                  : undefined,
              cancelled,
              paymentAvailable: Boolean(payment && payment.status !== "restricted"),
              paymentCollect: !cancelled && published && due,
              canCancel: published && row.state === "active",
            };
          }) ?? null
        }
        duties={
          event.duties?.map((row) => ({
            id: row.id,
            name: row.person_display_name ?? dutyNames.names[row.person_id] ?? unknown,
            performed: row.performed,
            verified: !!row.verified_at,
            canVerify: event.state === "occurred",
          })) ?? null
        }
        capacity={{
          count,
          maximum,
          venue: external ? null : venue,
          roomCapacity:
            room.data?.kind === "room" && room.data.active && !room.isError
              ? (room.data.capacity ?? undefined)
              : undefined,
        }}
        practiceProducts={
          practice
            ? event.terms.allowed_product_version_ids.map(
                (id) =>
                  products.data?.find((item) => item.version_id === id)?.terms.name ?? unknown,
              )
            : null
        }
        fee={fee}
        attendance={
          times && actual !== undefined ? (
            <EventAttendanceView
              key={`${event.id}:${event.version}:${times.planned}:${actual}`}
              planned={times.planned}
              actual={actual}
              previousReason={event.actual_start_history?.[0]?.reason ?? ""}
              rows={
                rows
                  ?.filter(
                    (row) =>
                      row.state === "active" || (attendanceClosed && row.state === "completed"),
                  )
                  .map((row) => ({
                    id: row.id,
                    name: row.display_name,
                    result: row.attendance_result,
                    ineligible: row.package_eligible === false,
                  })) ?? null
              }
              state={event.state}
              practice={practice}
              closed={attendanceClosed}
              startsTodayOrEarlier={times.startsTodayOrEarlier}
              dayLabel={times.dayMonth}
              onMark={(id, result) =>
                choose({ action: "mark", id, result, reason: "", recordIneligible: false })
              }
              onAction={attendanceAction}
              enabledActions={attendanceActions}
              allowMark={
                offers("event.attendance") ||
                workspaceRoles(workspace.data, scope.centerId).includes("instructor")
              }
              locked={locked}
            />
          ) : (
            <p role="status">{presentationError ? unknown : t(($) => $.studio.loading)}</p>
          )
        }
        scope={scope}
        tab={tab}
        onTab={(key) => {
          void router.navigate({
            to: "/o/$orgId/c/$centerId/events/$eventId",
            params: { ...scope, eventId },
            search: { tab: key === "participants" ? undefined : key },
            replace: true,
            resetScroll: false,
          });
        }}
        onAction={detailAction}
        enabledActions={enabledActions}
        permits={permits}
        locked={locked}
        notice={
          <>
            {event.terms_pending && canDecide && (
              <Alert className="mb-4">
                <AlertDescription>{t(($) => $.events.termsMissingHint)}</AlertDescription>
              </Alert>
            )}
            {presentationError && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  {t(($) => $.events.sourceError)}
                  <Button
                    variant="outline-subtle"
                    size="sm"
                    onPress={() => void actualTime.refetch()}
                  >
                    {t(($) => $.events.reload)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </>
        }
      />
    );
  }
  return (
    <>
      {event ? (
        renderDetail(event)
      ) : (
        <div className="flex flex-col gap-4">
          <h1 className="text-2xl font-semibold">{t(($) => $.eventDetail.title)}</h1>
          <Alert variant={source.isError || presentationError ? "destructive" : "default"}>
            <AlertDescription>
              {source.isError || presentationError
                ? t(($) => $.events.sourceError)
                : t(($) => $.studio.loading)}
            </AlertDescription>
          </Alert>
          <Button
            onPress={() => {
              void source.refetch();
            }}
          >
            {t(($) => $.events.reload)}
          </Button>
        </div>
      )}
      {edit && (event || locked) && (
        <EventEditor
          scope={scope}
          target={eventId}
          timezone={event?.timezone ?? source.data?.timezone ?? "UTC"}
          canSetTerms={canDecide}
          recoveryOnly={eventUnavailable}
          onClose={() => setEdit(false)}
          onSaved={() => refresh({})}
          onLockChange={setPending}
          onAccessLost={accessLost}
        />
      )}
      {action && (event || locked) && (
        <EventActionController
          scope={scope}
          before={action.before}
          selection={action.selection}
          recoveryOnly={eventUnavailable}
          onClose={() => {
            if (!locked) setAction(undefined);
          }}
          onReload={() => {
            setAction(undefined);
            void source.refetch();
          }}
          onSaved={() => {
            const selection = action.selection;
            const finance = [
              "cancel",
              "cancel_registration",
              "complete",
              "close_attendance",
              "correct_attendance",
            ].includes(selection.action);
            return refresh({
              finance,
              productRights: finance,
              personId:
                selection.action === "cancel_registration"
                  ? action.before.registrations?.find((row) => row.id === selection.id)?.person_id
                  : undefined,
              earnings: [
                "verify_duty",
                "cancel",
                "complete",
                "close_attendance",
                "correct_attendance",
              ].includes(action.selection.action),
            });
          }}
          onLockChange={setPending}
          onAccessLost={accessLost}
        />
      )}
      {registration && (event || locked) && (
        <EventRegistrationController
          scope={scope}
          before={registration.event}
          registrationId={registration.id}
          recoveryOnly={eventUnavailable}
          canCollect={offers("finance.collect")}
          selfPersonId={center ? workspace.data?.selected?.self_context?.person_id : undefined}
          onClose={() => {
            if (!locked) setRegistration(undefined);
          }}
          onSaved={(detailVerified, personId) =>
            refresh({ finance: true, detailVerified, personId })
          }
          onLockChange={setPending}
          onAccessLost={accessLost}
        />
      )}
    </>
  );
}
