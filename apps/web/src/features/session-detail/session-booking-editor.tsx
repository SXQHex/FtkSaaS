import { limitedCategories } from "@/lib/booking-categories";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  SessionBookingSheet,
  SessionCommandRecovery,
  type SessionBookingDraft,
} from "./session-detail-panels";
import { useSessionBookingForm } from "./session-booking-form";
import { SessionCursorButtons } from "@/components/session-detail-view";
import type { ClientScope } from "../../lib/scoped-backend";
import type { SessionView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { readPeoplePage } from "../people/people";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { readScheduleSession } from "../schedule/schedule-read";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import {
  invalidateMemberReservationViews,
  memberReservationKeys,
} from "../member-reservations/member-reservations-query";
import { readSessionParticipants } from "./session-detail-read";
import {
  readBookingRights,
  readCapacityOverride,
  sessionBookingIntent,
  writeSessionBooking,
  readSessionBookingReceipt,
  readSessionBookingResult,
} from "./session-booking";

export function SessionBookingEditor({
  scope,
  session,
  title,
  timezone,
  recoveryOnly = false,
  onClose,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  session: SessionView;
  title: string;
  timezone?: string;
  recoveryOnly?: boolean;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const { draft, setDraft, submit: submitBooking } = useSessionBookingForm("reservation", submit);
  const [query, setQuery] = useState<string>(),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const [reviewVersion, setReviewVersion] = useState(session.version);
  const prefix = [
    "session-detail",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    session.id,
    "booking",
  ];
  const people = useQuery({
    queryKey: [...prefix, "people", query, cursors[page]],
    queryFn: (readContext) =>
      readPeoplePage(scope, query!, cursors[page], "active", undefined, undefined, readContext),
    enabled: !recoveryOnly && query !== undefined,
    retry: false,
  });
  const rights = useQuery({
    queryKey: memberReservationKeys.bookingRights(scope, draft.personId, session.id, draft.mode),
    queryFn: (readContext) =>
      readBookingRights(scope, draft.personId, session.id, draft.mode, readContext),
    enabled: !recoveryOnly && Boolean(draft.personId),
    retry: false,
  });
  const override = useQuery({
    queryKey: [...prefix, "override", draft.personId, draft.saleId],
    queryFn: (readContext) =>
      readCapacityOverride(scope, draft.personId, session.id, draft.saleId, readContext),
    enabled: !recoveryOnly && Boolean(draft.personId && draft.saleId),
    retry: false,
  });
  const command = useMemberCommand({
    write: async (intent: ReturnType<typeof sessionBookingIntent>) => {
      try {
        return await writeSessionBooking(intent);
      } catch (failure) {
        setError(
          scheduleBackendError(
            failure instanceof BackendError ? failure.code : "SOURCE_UNAVAILABLE",
            t,
          ),
        );
        throw failure;
      }
    },
    readReceipt: readSessionBookingReceipt,
    readResult: readSessionBookingResult,
    onAccessLost,
    onRefresh: async (result, assertCurrent) => {
      await invalidateMemberReservationViews(queries, scope, result.reservation.person_id);
      assertCurrent();
      await onRefresh();
      assertCurrent();
      await rights.refetch({ throwOnError: true });
    },
  });
  const locked = busy || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useCompletion(
    command.state === "saved"
      ? t(($) =>
          draft.override
            ? $.sessionDetail.notices.bookingOverride
            : $.sessionDetail.notices.booking,
        )
      : undefined,
    onClose,
  );
  useEffect(() => {
    for (const failure of [people.error, rights.error, override.error])
      if (failure) onAccessLost(failure);
  }, [people.error, rights.error, override.error, onAccessLost]);
  const person = people.isError
    ? undefined
    : people.data?.items.find((row) => row.id === draft.personId);
  const sales = rights.isError
    ? []
    : (rights.data?.filter((row) => row.state === "active" && row.booking_mode === draft.mode) ??
      []);
  const canOverride = !override.isError && override.data === session.version;
  function update(next: SessionBookingDraft) {
    if (locked) return;
    command.reset();
    setError(undefined);
    setReviewVersion(session.version);
    setDraft(
      next.mode !== draft.mode
        ? { ...next, saleId: "", override: false, reason: "", reviewed: false }
        : next,
    );
  }
  function movePeoplePage(direction: -1 | 1) {
    if (direction === 1) {
      const cursor = people.data?.next_cursor;
      if (!cursor) return;
      setCursors((old) => [...old.slice(0, page + 1), cursor]);
    }
    setPage(page + direction);
    setDraft((value) => ({
      ...value,
      personId: "",
      saleId: "",
      reviewed: false,
      override: false,
    }));
  }
  async function submit(draft: SessionBookingDraft) {
    if (
      locked ||
      !draft.reviewed ||
      reviewVersion !== session.version ||
      !person ||
      rights.isFetching ||
      override.isFetching
    )
      return;
    setBusy(true);
    setError(undefined);
    try {
      const [fresh, freshRights, reservations] = await Promise.all([
        readScheduleSession(scope, session.id),
        readBookingRights(scope, draft.personId, session.id, draft.mode),
        readSessionParticipants(scope, session.id, draft.personId),
      ]);
      const sale = freshRights.find((row) => row.sale_id === draft.saleId);
      if (
        fresh.version !== reviewVersion ||
        fresh.state !== "planned" ||
        fresh.starts_at !== session.starts_at ||
        fresh.ends_at !== session.ends_at ||
        !sale
      ) {
        setDraft((value) => ({ ...value, reviewed: false, override: false }));
        await onRefresh();
        await rights.refetch({ throwOnError: true });
        setError(t(($) => $.sessionDetail.sourceChanged));
        return;
      }
      if (reservations.items.some((row) => row.reservation.state === "active")) {
        setError(t(($) => $.schedule.errors.reservation));
        return;
      }
      if (
        draft.override &&
        (!canOverride ||
          (await readCapacityOverride(scope, draft.personId, session.id, draft.saleId)) !==
            fresh.version)
      )
        throw new Error("SESSION_BOOKING_OVERRIDE_UNAVAILABLE");
      command.reset();
      await command.start(sessionBookingIntent(scope, session.id, draft, sale, canOverride));
    } catch (failure) {
      if (!onAccessLost(failure))
        setError(
          scheduleBackendError(
            failure instanceof BackendError ? failure.code : "SOURCE_UNAVAILABLE",
            t,
          ),
        );
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    if (locked) return;
    command.reset();
    setError(undefined);
    setDraft((value) => ({ ...value, reviewed: false, override: false }));
    await onRefresh();
    if (draft.personId) await rights.refetch();
    if (query !== undefined) await people.refetch();
  }
  const { state } = command;
  const stateText =
    state !== "ready" && state !== "writing" && state !== "saved"
      ? t(($) => $.sessionDetail.bookingStates[state])
      : undefined;
  const recovery = (
    <div className="flex flex-wrap gap-2">
      {["unknown", "pending", "saved-unread"].includes(command.state) && (
        <Button
          variant="outline"
          isDisabled={command.busy}
          onPress={() => {
            void command.readReceipt();
          }}
        >
          {t(($) => $.sessionDetail.readReceipt)}
        </Button>
      )}
      {command.state === "unknown" && (
        <Button
          variant="outline"
          isDisabled={command.busy}
          onPress={() => {
            void command.retry();
          }}
        >
          {t(($) => $.sessionDetail.retryWrite)}
        </Button>
      )}
      {["stale", "rejected"].includes(command.state) && (
        <Button
          variant="outline"
          isDisabled={locked}
          onPress={() => {
            void refresh();
          }}
        >
          {t(($) => $.sessionDetail.readSources)}
        </Button>
      )}
    </div>
  );
  if (recoveryOnly)
    return locked ? (
      <SessionCommandRecovery>
        {stateText && <p role="status">{stateText}</p>}
        {recovery}
      </SessionCommandRecovery>
    ) : null;
  return (
    <SessionBookingSheet
      open
      waitlist={false}
      title={title}
      startsAt={session.starts_at}
      timezone={timezone}
      draft={{ ...draft, reviewed: draft.reviewed && reviewVersion === session.version }}
      onDraft={update}
      people={
        people.isError
          ? []
          : (people.data?.items.map((row) => ({ id: row.id, label: row.display_name })) ?? [])
      }
      sales={sales.map((row) => ({
        id: row.sale_id,
        label: t(($) => $.sessionDetail.bookingSale, {
          start: row.start_date,
          end: row.end_date,
          id: row.sale_id.slice(-8),
          available:
            row.kind === "timed"
              ? t(($) => $.sessionDetail.timedRight)
              : t(($) => $.sessionDetail.credits, {
                  available: row.available_at_session ?? t(($) => $.sessionDetail.unknown),
                }),
        }),
      }))}
      categories={limitedCategories(session.capacity.categories)}
      canOverride={canOverride}
      locked={locked}
      pending={busy || command.busy}
      onClose={() => {
        if (!locked) onClose();
      }}
      onSubmit={
        !rights.isError && command.state !== "saved" && !command.unavailable
          ? submitBooking
          : undefined
      }
      onSearch={() => {
        if (locked) return;
        command.reset();
        setQuery(draft.query.trim());
        setCursors([undefined]);
        setPage(0);
        setDraft((value) => ({
          ...value,
          personId: "",
          saleId: "",
          override: false,
          reason: "",
          reviewed: false,
        }));
      }}
      peoplePagination={
        <SessionCursorButtons
          disabled={locked || people.isFetching}
          previous={page > 0 ? () => movePeoplePage(-1) : undefined}
          next={!people.isError && people.data?.next_cursor ? () => movePeoplePage(1) : undefined}
        />
      }
      notice={
        <>
          {(error || people.isError || rights.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{error ?? t(($) => $.sessionDetail.sourceError)}</AlertDescription>
            </Alert>
          )}
          {stateText && <p role="status">{stateText}</p>}
        </>
      }
      recovery={recovery}
    />
  );
}
