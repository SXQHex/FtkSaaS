import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { formatDisplayDateRange } from "../../lib/display-date-time";
import { formatDisplayNumber } from "../../lib/display-number";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { categoryCount, limitedCategories } from "@/lib/booking-categories";
import type { ClientScope } from "../../lib/scoped-backend";
import type { BookingCategory, GroupStudentReservation, SessionView } from "@ftksaas/api-contracts";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { invalidateAndReadFirstPage } from "../../lib/cache-invalidation";
import { Button } from "@ftksaas/ui/components/button";
import { ReadRetryButton } from "../../components/read-retry-button";
import { MemberRightOption } from "../../components/member-right-option";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { RadioGroup } from "@ftksaas/ui/components/radio-group";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import {
  Item,
  ItemGroup,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import { readPeoplePage } from "../people/people";
import { peopleRow } from "../people/people-summary";
import { readBookingRights } from "../session-detail/session-booking";
import { SessionCursorButtons } from "@/components/session-detail-view";
import { CancelReservation } from "../member-profile/cancel-reservation";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { readScheduleSession } from "./schedule-read";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { FactList, type ScheduleFact } from "./schedule-session-sheet";
import { scheduleBackendError } from "./schedule-presentation";
import {
  readGroupStudents,
  priorityIntent,
  writePriority,
  readPriorityReceipt,
  readPriorityResult,
} from "./group-students";

export type RosterAddState = "idle" | "ready" | "busy";

export function ScheduleRoster({
  scope,
  session,
  timezone,
  editing,
  canRemove,
  onLockChange,
  onAddState,
  onAccessLost,
  onRefresh,
  onAdded,
}: {
  scope: ClientScope;
  session: SessionView & { class_id: string };
  timezone: string;
  /** The add form replaces the member list. */
  editing: boolean;
  canRemove: boolean;
  onLockChange: (locked: boolean) => void;
  onAddState: (state: RosterAddState) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
  onAdded: () => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [page, setPage] = useState(0);
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState("");
  const [peopleCursors, setPeopleCursors] = useState<(string | undefined)[]>([undefined]),
    [peoplePage, setPeoplePage] = useState(0);
  const [personId, setPersonId] = useState(""),
    [chosenSaleId, setSaleId] = useState(""),
    [category, setCategory] = useState<BookingCategory>();
  const [addedName, setAddedName] = useState<string>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const [cancel, setCancel] = useState<{
    personId: string;
    name: string;
    reservation: GroupStudentReservation;
  }>();
  const [cancelLocked, setCancelLocked] = useState(false);
  const interval = { starts_at: session.starts_at, ends_at: session.ends_at };
  const groupFamily = [
    "schedule-group",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    session.class_id,
  ];
  const groupPeriod = [...groupFamily, interval.starts_at, interval.ends_at];
  const group = useQuery({
    queryKey: [...groupPeriod, cursors[page]],
    queryFn: (readContext) =>
      readGroupStudents(scope, session.class_id, interval, "", cursors[page], readContext),
    ...temporaryReadRetry,
  });
  async function refreshRoster() {
    await invalidateAndReadFirstPage({
      queries,
      families: [groupFamily],
      firstPageKey: [...groupPeriod, undefined],
      readFirstPage: () => readGroupStudents(scope, session.class_id, interval, ""),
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
        query,
        peopleCursors[peoplePage],
        "active",
        "rights-display",
        undefined,
        readContext,
      ),
    enabled: editing,
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  const rights = useQuery({
    queryKey: [
      "schedule-group-rights",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      personId,
      session.id,
    ],
    queryFn: (readContext) =>
      readBookingRights(scope, personId, session.id, "priority", readContext),
    enabled: editing && Boolean(personId),
    ...temporaryReadRetry,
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
    for (const failure of [group.error, people.error, rights.error])
      if (failure) onAccessLost(failure);
  }, [group.error, people.error, rights.error, onAccessLost]);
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
  const saleId = chosenSaleId || (sales.length === 1 ? sales[0]!.sale_id : "");
  const sale = sales.find((row) => row.sale_id === saleId);
  const categories = limitedCategories(session.capacity.categories);
  const listed = !people.isError ? (people.data?.items ?? []) : [];
  const selectedPerson = listed.find((row) => row.id === personId);
  const held = category
    ? categoryCount(session.capacity.category_held, category)
    : session.capacity.held;
  const limit = category
    ? categoryCount(session.capacity.categories, category)
    : session.capacity.total;
  const full =
    session.capacity.remaining <= 0 ||
    (category !== undefined &&
      (categoryCount(session.capacity.category_remaining, category) ?? 1) <= 0);
  const ready =
    !locked &&
    !people.isPlaceholderData &&
    Boolean(selectedPerson && sale) &&
    !full &&
    (!categories.length || category !== undefined);
  const adding = busy || command.busy;
  useEffect(() => {
    onAddState(adding ? "busy" : ready ? "ready" : "idle");
    return () => onAddState("idle");
  }, [adding, ready, onAddState]);
  function reset() {
    if (locked) return;
    command.reset();
    setAddedName(undefined);
    setError(undefined);
  }
  async function add() {
    if (!ready || !selectedPerson || !sale) return;
    setBusy(true);
    setError(undefined);
    try {
      const fresh = await readScheduleSession(scope, session.id);
      if (
        fresh.class_id !== session.class_id ||
        fresh.state !== "planned" ||
        fresh.version !== session.version ||
        fresh.starts_at !== session.starts_at ||
        fresh.ends_at !== session.ends_at
      )
        throw new Error("SCHEDULE_GROUP_SOURCE_UNAVAILABLE");
      const intent = priorityIntent(scope, personId, session.id, sale, category);
      setAddedName(selectedPerson.display_name);
      command.reset();
      await command.start(intent);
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
  const showsGroup = keepsReadContent(group);
  const groupNext = group.isError ? undefined : group.data?.next_cursor;
  const peopleNext = people.isError ? undefined : people.data?.next_cursor;
  // shortcut: marks members on the read group page only; the server still refuses a second place.
  const members = new Set(group.data?.items.map((row) => row.person_id));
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
    state === "saved" && addedName
      ? t(($) => $.scheduleRoster.completed, { name: addedName })
      : undefined,
    onAdded,
  );
  function personDetail(person: (typeof listed)[number]) {
    const summary = person.member_summary?.rights;
    const row = peopleRow(person, scope.centerId, t);
    return [
      summary?.status === "available" &&
      (summary.available_credits !== "0" || !row.entitlement?.timedLabel)
        ? t(($) => $.scheduleRoster.credits, {
            amount: formatDisplayNumber(BigInt(summary.available_credits)),
          })
        : undefined,
      row.entitlement?.timedLabel,
      row.debtOutstanding
        ? t(($) => $.scheduleRoster.debt, { amount: row.debtLabel ?? "" })
        : undefined,
      members.has(person.id) ? t(($) => $.scheduleRoster.alreadyMember) : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const available = sale && (sale.available_at_session ?? sale.available);
  const effects: ScheduleFact[] = selectedPerson
    ? [
        {
          label: t(($) => $.schedule.fixedGroup),
          value: selectedPerson.display_name,
          detail: t(($) => $.scheduleRoster.effect.thisSession),
        },
        rights.isError
          ? {
              label: t(($) => $.scheduleRoster.effect.right),
              value: t(($) => $.scheduleRoster.readError),
              quiet: true,
              onRetry: () => {
                void rights.refetch();
              },
            }
          : {
              label: t(($) => $.scheduleRoster.effect.right),
              value:
                sale?.kind === "credits"
                  ? t(($) => $.scheduleRoster.effect.oneCredit)
                  : sale
                    ? t(($) => $.scheduleRoster.effect.timed)
                    : "-",
              detail: rights.isPending
                ? undefined
                : !sales.length
                  ? t(($) => $.scheduleRoster.effect.noSale)
                  : !sale
                    ? t(($) => $.scheduleRoster.effect.chooseSale)
                    : sale.kind === "credits"
                      ? available
                        ? t(($) => $.scheduleRoster.effect.creditsLeft, {
                            before: available,
                            after: available - 1,
                          })
                        : t(($) => $.scheduleRoster.effect.noCredits)
                      : t(($) => $.scheduleRoster.effect.timedDetail),
            },
        ...(held !== undefined && limit !== undefined && (!categories.length || category)
          ? [
              {
                label: category
                  ? t(($) => $.schedule.capacityCategories[category])
                  : t(($) => $.sessionDetail.capacity),
                value: t(($) => $.schedule.occupancy, {
                  reserved: full ? held : held + 1,
                  capacity: limit,
                }),
                detail: full
                  ? t(($) => $.schedule.full)
                  : t(($) => $.schedule.impact.previous, { value: `${held} / ${limit}` }),
              },
            ]
          : []),
      ]
    : [
        {
          label: t(($) => $.schedule.fixedGroup),
          value: "-",
          detail: t(($) => $.scheduleRoster.effect.choose),
        },
      ];
  if (editing)
    return (
      <div className="flex min-w-0 flex-col gap-4">
        {(peopleNext || peoplePage > 0 || query || search) && (
          <form
            aria-label={t(($) => $.people.search)}
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (locked) return;
              clearPersonSelection();
              setPeopleCursors([undefined]);
              setPeoplePage(0);
              setQuery(search.trim());
            }}
          >
            <Field className="min-w-0 flex-1">
              <FieldLabel htmlFor="group-person-search">{t(($) => $.people.search)}</FieldLabel>
              <Input
                id="group-person-search"
                name="query"
                value={search}
                disabled={locked}
                onChange={(event) => setSearch(event.target.value)}
                autoComplete="off"
              />
            </Field>
            <Button type="submit" variant="outline" isDisabled={locked}>
              {t(($) => $.scheduleRoster.search)}
            </Button>
          </form>
        )}
        <form
          id="schedule-roster-add"
          aria-label={t(($) => $.schedule.panelTitles.roster)}
          aria-busy={adding}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1">
              <h3 id="group-person-label" className="text-sm font-medium">
                {t(($) => $.scheduleRoster.member)}
              </h3>
              {people.isError && (
                <ReadRetryButton
                  isDisabled={locked || people.isFetching}
                  onPress={() => {
                    void people.refetch();
                  }}
                />
              )}
            </div>
            {people.isPending && (
              <p className="animate-in text-sm text-muted-foreground delay-400 fade-in-0 fill-mode-backwards">
                {t(($) => $.scheduleRoster.loadingPeople)}
              </p>
            )}
            {people.isSuccess && !listed.length && (
              <p className="text-sm text-muted-foreground">{t(($) => $.scheduleRoster.noPeople)}</p>
            )}
            {listed.length > 0 && (
              <RadioGroup
                aria-labelledby="group-person-label"
                className={people.isPlaceholderData ? "gap-2 opacity-60" : "gap-2"}
                value={personId}
                isDisabled={locked || people.isPlaceholderData}
                onChange={(value) => {
                  reset();
                  setPersonId(value);
                  setSaleId("");
                }}
              >
                {listed.map((person) => {
                  const detail = personDetail(person);
                  return (
                    <MemberRightOption
                      key={person.id}
                      value={person.id}
                      isDisabled={members.has(person.id)}
                    >
                      <span className="block text-sm font-medium">{person.display_name}</span>
                      {detail && (
                        <span className="block text-xs text-muted-foreground">{detail}</span>
                      )}
                    </MemberRightOption>
                  );
                })}
              </RadioGroup>
            )}
            <SessionCursorButtons
              label={t(($) => $.people.pagination)}
              disabled={locked || people.isFetching}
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
          </div>
          {sales.length > 1 && (
            <Field>
              <FieldLabel htmlFor="group-sale">{t(($) => $.scheduleRoster.sale)}</FieldLabel>
              <NativeSelect
                id="group-sale"
                value={saleId}
                disabled={locked}
                onChange={(event) => {
                  reset();
                  setSaleId(event.target.value);
                }}
              >
                <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                {sales.map((row) => (
                  <NativeSelectOption key={row.sale_id} value={row.sale_id}>
                    {formatDisplayDateRange(row.start_date, row.end_date)} · {row.sale_id.slice(-8)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {categories.length > 0 && (
            <Field>
              <FieldLabel htmlFor="group-category">{t(($) => $.sessionDetail.category)}</FieldLabel>
              <NativeSelect
                id="group-category"
                required
                value={category ?? ""}
                disabled={locked}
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
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{t(($) => $.schedule.effect)}</h3>
            <FactList facts={effects} />
          </section>
        </form>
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
      </div>
    );
  return (
    <>
      <div className="flex min-w-0 flex-col gap-4" inert={Boolean(cancel)}>
        {group.isPending && (
          <p className="animate-in delay-400 fade-in-0 fill-mode-backwards">
            {t(($) => $.scheduleRoster.loading)}
          </p>
        )}
        {group.isError && (
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <p role="status">{t(($) => $.scheduleRoster.readError)}</p>
            <ReadRetryButton
              isDisabled={locked || group.isFetching}
              onPress={() => {
                void group.refetch();
              }}
            />
          </div>
        )}
        {showsGroup && page === 0 && group.data?.items.length === 0 && !group.data.next_cursor && (
          <p className="rounded-[0.625rem] border px-3 py-2.5 text-[0.8125rem] text-muted-foreground">
            {t(($) => $.schedule.emptyRoster)}
          </p>
        )}
        {showsGroup && Boolean(group.data?.items.length) && (
          <ItemGroup className="gap-0 overflow-hidden rounded-[0.625rem] border">
            {group.data?.items.map((student) =>
              student.reservations
                .filter((reservation) => reservation.session_id === session.id)
                .map((reservation) => (
                  <Item
                    key={reservation.id}
                    role="listitem"
                    className="rounded-none border-0 border-t border-border px-3 py-2.5 first:border-t-0"
                  >
                    <ItemContent>
                      <ItemTitle>{student.display_name}</ItemTitle>
                      <ItemDescription>{t(($) => $.scheduleRoster.reserved)}</ItemDescription>
                    </ItemContent>
                    {canRemove && (
                      <ItemActions>
                        <Button
                          size="sm"
                          variant="ghost"
                          isDisabled={locked || group.isError}
                          onPress={() =>
                            setCancel({
                              personId: student.person_id,
                              name: student.display_name,
                              reservation,
                            })
                          }
                          aria-label={t(($) => $.scheduleRoster.removeLabel, {
                            name: student.display_name,
                            date: format(reservation.starts_at, reservation.ends_at),
                          })}
                        >
                          {t(($) => $.scheduleRoster.remove)}
                        </Button>
                      </ItemActions>
                    )}
                  </Item>
                )),
            )}
          </ItemGroup>
        )}
        <SessionCursorButtons
          label={t(($) => $.scheduleRoster.pagination)}
          disabled={locked || group.isFetching}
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
