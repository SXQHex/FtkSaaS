import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { formatDisplayDateRange } from "../../lib/display-date-time";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { limitedCategories } from "@/lib/booking-categories";
import type { ClientScope } from "../../lib/scoped-backend";
import type {
  BookingCategory,
  GroupStudentReservation,
  Interval,
  SessionView,
} from "@ftksaas/api-contracts";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import { Button } from "@ftksaas/ui/components/button";
import { ReadRetryButton } from "../../components/read-retry-button";
import { PendingButton } from "../../components/completion-notice";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@ftksaas/ui/components/field";
import {
  Item,
  ItemGroup,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import { readPeoplePage } from "../people/people";
import { readProfileRights } from "../member-profile/profile-read";
import { SessionCursorButtons } from "@/components/session-detail-view";
import { CancelReservation } from "../member-profile/cancel-reservation";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { readScheduleSession } from "./schedule-read";
import { scheduleRangeQuery } from "./schedule-query";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { scheduleBackendError } from "./schedule-presentation";
import {
  readGroupStudents,
  priorityIntent,
  writePriority,
  readPriorityReceipt,
  readPriorityResult,
  type PriorityIntent,
} from "./group-students";

export function ScheduleRoster({
  scope,
  classId,
  interval,
  timezone,
  editing,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  classId: string;
  interval: Interval;
  timezone: string;
  editing: boolean;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [page, setPage] = useState(0);
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState<string>();
  const [peopleCursors, setPeopleCursors] = useState<(string | undefined)[]>([undefined]),
    [peoplePage, setPeoplePage] = useState(0);
  const [personId, setPersonId] = useState(""),
    [saleId, setSaleId] = useState(""),
    [sessionId, setSessionId] = useState(""),
    [category, setCategory] = useState<BookingCategory>();
  const [prepared, setPrepared] = useState<{
    intent: PriorityIntent;
    session: SessionView;
    person: string;
    sale: string;
    category?: BookingCategory;
  }>();
  const [accepted, setAccepted] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const [cancel, setCancel] = useState<{
    personId: string;
    name: string;
    reservation: GroupStudentReservation;
  }>();
  const [cancelLocked, setCancelLocked] = useState(false);
  const groupFamily = ["schedule-group", scope.accountId, scope.orgId, scope.centerId, classId];
  const groupPeriod = [...groupFamily, interval.starts_at, interval.ends_at];
  const group = useQuery({
    queryKey: [...groupPeriod, cursors[page]],
    queryFn: (readContext) =>
      readGroupStudents(scope, classId, interval, "", cursors[page], readContext),
    ...temporaryReadRetry,
  });
  async function refreshRoster() {
    await invalidateAndReadFirstPage({
      queries,
      families: [groupFamily],
      firstPageKey: [...groupPeriod, undefined],
      readFirstPage: () => readGroupStudents(scope, classId, interval, ""),
    });
    setCursors([undefined]);
    setPage(0);
  }
  const people = useQuery({
    queryKey: [
      "schedule-group-people",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      query,
      peopleCursors[peoplePage],
    ],
    queryFn: (readContext) =>
      readPeoplePage(
        scope,
        query ?? "",
        peopleCursors[peoplePage],
        "active",
        undefined,
        undefined,
        readContext,
      ),
    enabled: editing && query !== undefined,
    ...temporaryReadRetry,
  });
  const rights = useQuery({
    queryKey: ["schedule-group-rights", scope.accountId, scope.orgId, scope.centerId, personId],
    queryFn: (readContext) => readProfileRights(scope, personId, undefined, readContext),
    enabled: editing && Boolean(personId),
    ...temporaryReadRetry,
  });
  const sessions = useQuery({
    ...scheduleRangeQuery(scope, interval),
    enabled: editing,
  });
  const command = useMemberCommand({
    write: async (intent: Parameters<typeof writePriority>[0]) => {
      try {
        return await writePriority(intent);
      } catch (failure) {
        if (failure instanceof BackendError && failure.code === "DEBT_BOOKING_BLOCKED")
          setError(scheduleBackendError(failure.code, t));
        throw failure;
      }
    },
    readReceipt: readPriorityReceipt,
    readResult: readPriorityResult,
    onAccessLost,
    onRefresh: async (result, assertCurrent) => {
      await invalidateMemberReservationViews(queries, scope, result.reservation.person_id);
      assertCurrent();
      await Promise.all([refreshRoster(), rights.refetch({ throwOnError: true }), onRefresh()]);
    },
  });
  const locked = busy || command.locked || cancelLocked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    for (const failure of [group.error, people.error, rights.error, sessions.error])
      if (failure) onAccessLost(failure);
  }, [group.error, people.error, rights.error, sessions.error, onAccessLost]);
  const format = (start: string, end: string) => {
    const date = displayDateTime({
      timeZone: timezone,
      dateStyle: "short",
      timeStyle: "short",
    });
    return `${date.format(new Date(start))} – ${date.format(new Date(end))}`;
  };
  const sales = !rights.isError
    ? (rights.data?.filter((row) => row.state === "active" && row.booking_mode === "priority") ??
      [])
    : [];
  const targets = !sessions.isError
    ? (sessions.data?.entries.flatMap((row) =>
        row.type === "session" &&
        row.session.class_id === classId &&
        row.session.state === "planned"
          ? [row.session]
          : [],
      ) ?? [])
    : [];
  const categories = limitedCategories(
    targets.find((row) => row.id === sessionId)?.capacity.categories,
  );
  const selectedPerson = !people.isError
    ? people.data?.items.find((row) => row.id === personId)
    : undefined;
  function reset() {
    if (locked) return;
    command.reset();
    setPrepared(undefined);
    setAccepted(false);
    setError(undefined);
  }
  async function prepare() {
    if (locked) return;
    setBusy(true);
    setCursors([undefined]);
    setPage(0);
    setError(undefined);
    try {
      const sale = sales.find((row) => row.sale_id === saleId);
      const target = targets.find((row) => row.id === sessionId);
      if (!selectedPerson || !sale || !target) throw new Error("SCHEDULE_GROUP_SOURCE_UNAVAILABLE");
      const fresh = await readScheduleSession(scope, sessionId);
      if (
        fresh.class_id !== classId ||
        fresh.state !== "planned" ||
        fresh.version !== target.version ||
        fresh.starts_at !== target.starts_at ||
        fresh.ends_at !== target.ends_at
      )
        throw new Error("SCHEDULE_GROUP_SOURCE_UNAVAILABLE");
      setPrepared({
        intent: priorityIntent(scope, personId, sessionId, sale, category),
        category,
        session: fresh,
        person: selectedPerson.display_name,
        sale: `${formatDisplayDateRange(sale.start_date, sale.end_date)} · ${sale.sale_id.slice(-8)}`,
      });
      setAccepted(false);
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
  const failedReads = [group, people, rights, sessions].filter((read) => read.isError);
  const showsGroup = keepsReadContent(group);
  const groupNext = group.isError ? undefined : group.data?.next_cursor;
  const peopleNext = people.isError ? undefined : people.data?.next_cursor;
  function clearPersonSelection() {
    reset();
    setPersonId("");
    setSaleId("");
  }
  const { state } = command;
  const statusText =
    state === "ready" || state === "writing" || state === "saved"
      ? undefined
      : t(($) => $.scheduleRoster.states[state]);
  useCompletion(
    state === "saved" && prepared
      ? t(($) => $.scheduleRoster.completed, { name: prepared.person })
      : undefined,
    clearPersonSelection,
  );
  return (
    <>
      <div className="flex min-w-0 flex-col gap-4" inert={Boolean(cancel)}>
        {editing && (
          <p className="text-xs text-muted-foreground">
            {t(($) => $.scheduleRoster.scope, {
              interval: format(interval.starts_at, interval.ends_at),
            })}
          </p>
        )}
        {group.isPending && (
          <p className="animate-in delay-400 fade-in-0 fill-mode-backwards">
            {t(($) => $.scheduleRoster.loading)}
          </p>
        )}
        {failedReads.length > 0 && (
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <p role="status">{t(($) => $.scheduleRoster.readError)}</p>
            <ReadRetryButton
              isDisabled={locked || failedReads.some((read) => read.isFetching)}
              onPress={() => {
                for (const read of failedReads) void read.refetch();
              }}
            />
          </div>
        )}
        {showsGroup && page === 0 && group.data?.items.length === 0 && !group.data.next_cursor && (
          <p
            className={
              editing
                ? undefined
                : "rounded-[0.625rem] border px-3 py-2.5 text-[0.8125rem] text-muted-foreground"
            }
          >
            {t(($) => $.schedule.emptyRoster)}
          </p>
        )}
        {showsGroup && Boolean(group.data?.items.length) && (
          <ItemGroup
            className={editing ? undefined : "gap-0 overflow-hidden rounded-[0.625rem] border"}
          >
            {group.data?.items.map((student) => (
              <Item
                key={student.person_id}
                role="listitem"
                variant={editing ? "outline" : "default"}
                className={
                  editing
                    ? undefined
                    : "rounded-none border-0 border-t border-border px-3 py-2.5 first:border-t-0"
                }
              >
                <ItemContent>
                  <ItemTitle>{student.display_name}</ItemTitle>
                  {student.reservations.map((reservation) => (
                    <div
                      key={reservation.id}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <ItemDescription>
                        {format(reservation.starts_at, reservation.ends_at)}
                      </ItemDescription>
                      {editing && (
                        <ItemActions>
                          <Button
                            size="sm"
                            variant="outline"
                            isDisabled={locked || group.isError}
                            onPress={() => {
                              setCursors([undefined]);
                              setPage(0);
                              setCancel({
                                personId: student.person_id,
                                name: student.display_name,
                                reservation,
                              });
                            }}
                            aria-label={t(($) => $.scheduleRoster.removeLabel, {
                              name: student.display_name,
                              date: format(reservation.starts_at, reservation.ends_at),
                            })}
                          >
                            {t(($) => $.scheduleRoster.remove)}
                          </Button>
                        </ItemActions>
                      )}
                    </div>
                  ))}
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
        )}
        {!editing && showsGroup && group.data?.next_cursor && (
          <p className="text-xs text-muted-foreground">{t(($) => $.scheduleRoster.moreMembers)}</p>
        )}
        {editing && (
          <SessionCursorButtons
            label={t(($) => $.scheduleRoster.pagination)}
            disabled={locked || Boolean(prepared) || group.isFetching}
            previous={page > 0 ? () => setPage((value) => value - 1) : undefined}
            next={
              groupNext
                ? () => {
                    setCursors((values) => [...values.slice(0, page + 1), groupNext]);
                    setPage((value) => value + 1);
                  }
                : undefined
            }
          />
        )}
        {editing && (
          <>
            <form
              aria-label={t(($) => $.schedule.addMember)}
              onSubmit={(event) => {
                event.preventDefault();
                if (!locked) {
                  reset();
                  setPersonId("");
                  setSaleId("");
                  setPeopleCursors([undefined]);
                  setPeoplePage(0);
                  setQuery(search.trim());
                }
              }}
            >
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="group-person-search">{t(($) => $.people.search)}</FieldLabel>
                  <Input
                    id="group-person-search"
                    name="query"
                    value={search}
                    disabled={locked || Boolean(prepared)}
                    onChange={(event) => setSearch(event.target.value)}
                    autoComplete="off"
                  />
                </Field>
                <Button type="submit" variant="outline" isDisabled={locked || Boolean(prepared)}>
                  {t(($) => $.scheduleRoster.search)}
                </Button>
              </FieldGroup>
            </form>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="group-person">{t(($) => $.scheduleRoster.member)}</FieldLabel>
                <NativeSelect
                  id="group-person"
                  value={personId}
                  disabled={locked || Boolean(prepared) || people.isError}
                  onChange={(event) => {
                    reset();
                    setPersonId(event.target.value);
                    setSaleId("");
                  }}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {!people.isError &&
                    people.data?.items.map((person) => (
                      <NativeSelectOption key={person.id} value={person.id}>
                        {person.display_name}
                      </NativeSelectOption>
                    ))}
                </NativeSelect>
                <FieldDescription>{t(($) => $.scheduleRoster.searchHint)}</FieldDescription>
              </Field>
              <SessionCursorButtons
                label={t(($) => $.people.pagination)}
                disabled={locked || Boolean(prepared) || people.isFetching}
                previous={
                  peoplePage > 0
                    ? () => {
                        clearPersonSelection();
                        setPeoplePage((value) => value - 1);
                      }
                    : undefined
                }
                next={
                  peopleNext
                    ? () => {
                        clearPersonSelection();
                        setPeopleCursors((values) => [
                          ...values.slice(0, peoplePage + 1),
                          peopleNext,
                        ]);
                        setPeoplePage((value) => value + 1);
                      }
                    : undefined
                }
              />
              <Field>
                <FieldLabel htmlFor="group-sale">{t(($) => $.scheduleRoster.sale)}</FieldLabel>
                <NativeSelect
                  id="group-sale"
                  value={saleId}
                  disabled={locked || Boolean(prepared) || rights.isError}
                  onChange={(event) => {
                    reset();
                    setSaleId(event.target.value);
                  }}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {sales.map((sale) => (
                    <NativeSelectOption key={sale.sale_id} value={sale.sale_id}>
                      {formatDisplayDateRange(sale.start_date, sale.end_date)} ·{" "}
                      {sale.sale_id.slice(-8)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="group-session">
                  {t(($) => $.scheduleRoster.session)}
                </FieldLabel>
                <NativeSelect
                  id="group-session"
                  value={sessionId}
                  disabled={locked || Boolean(prepared) || sessions.isError}
                  onChange={(event) => {
                    reset();
                    setSessionId(event.target.value);
                    setCategory(undefined);
                  }}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {targets.map((session) => (
                    <NativeSelectOption key={session.id} value={session.id}>
                      {format(session.starts_at, session.ends_at)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              {categories.length > 0 && (
                <Field>
                  <FieldLabel htmlFor="group-category">
                    {t(($) => $.sessionDetail.category)}
                  </FieldLabel>
                  <NativeSelect
                    id="group-category"
                    required
                    value={category ?? ""}
                    disabled={locked || Boolean(prepared)}
                    onChange={(event) => {
                      reset();
                      setCategory(categories.find((item) => item === event.target.value));
                    }}
                  >
                    <NativeSelectOption value="">
                      {t(($) => $.sessionDetail.categoryChoose)}
                    </NativeSelectOption>
                    {categories.map((item) => (
                      <NativeSelectOption key={item} value={item}>
                        {t(($) => $.sessionDetail[item])}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              )}
            </FieldGroup>
            {!prepared && (
              <PendingButton
                pending={busy}
                isDisabled={
                  locked ||
                  !selectedPerson ||
                  !saleId ||
                  !sessionId ||
                  (categories.length > 0 && !category)
                }
                onPress={() => {
                  void prepare();
                }}
              >
                {t(($) => $.scheduleRoster.review)}
              </PendingButton>
            )}
            {prepared && (
              <>
                <Alert>
                  <AlertDescription>
                    {prepared.person} · {prepared.sale} ·{" "}
                    {format(prepared.session.starts_at, prepared.session.ends_at)}
                    {prepared.category && ` · ${t(($) => $.sessionDetail[prepared.category!])}`}
                  </AlertDescription>
                </Alert>
                <Checkbox
                  isSelected={accepted}
                  isDisabled={locked || command.state !== "ready"}
                  onChange={setAccepted}
                >
                  {t(($) => $.scheduleRoster.accepted)}
                </Checkbox>
                <PendingButton
                  pending={command.busy}
                  isDisabled={locked || !accepted || command.state !== "ready"}
                  onPress={() => {
                    if (accepted) void command.start(prepared.intent);
                  }}
                >
                  {t(($) => $.schedule.addMember)}
                </PendingButton>
              </>
            )}
            {statusText && (
              <Alert role="status">
                <AlertDescription>{statusText}</AlertDescription>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {["unknown", "pending", "saved-unread"].includes(command.state) && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  isDisabled={command.busy}
                  onPress={() => {
                    void command.readReceipt();
                  }}
                >
                  {t(($) => $.products.readAgain)}
                </Button>
                {command.state === "unknown" && (
                  <Button
                    variant="outline"
                    isDisabled={command.busy}
                    onPress={() => {
                      void command.retry();
                    }}
                  >
                    {t(($) => $.products.retryWrite)}
                  </Button>
                )}
              </div>
            )}
            {prepared && !command.locked && (
              <Button variant="outline" onPress={reset}>
                {t(($) => $.scheduleRoster.newAction)}
              </Button>
            )}
          </>
        )}
      </div>
      {cancel && (
        <CancelReservation
          scope={scope}
          personId={cancel.personId}
          reservationId={cancel.reservation.id}
          sessionId={cancel.reservation.session_id}
          label={`${cancel.name} · ${format(cancel.reservation.starts_at, cancel.reservation.ends_at)}`}
          sourceAvailable={!group.isError}
          onClose={() => setCancel(undefined)}
          onAccessLost={onAccessLost}
          onLockChange={setCancelLocked}
          onRefresh={async () => {
            await Promise.all([refreshRoster(), onRefresh()]);
          }}
        />
      )}
    </>
  );
}
