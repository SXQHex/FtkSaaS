import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { SessionView, WaitlistEntryView, SeatOfferView } from "@ftksaas/api-contracts";
import { readPeoplePage } from "../people/people";
import { useMemberCommand } from "../member-profile/use-member-command";
import { readSessionWaitlist } from "./session-detail-read";
import {
  waitlistIntent,
  writeWaitlist,
  readWaitlistReceipt,
  readWaitlistResult,
  readWaitlistTarget,
  type WaitlistAction,
  type WaitlistIntent,
} from "./session-waitlist";
import { SessionCursorButtons, SessionWaitlist } from "@/components/session-detail-view";
import {
  SessionBookingSheet,
  SessionCommandRecovery,
  type SessionBookingDraft,
} from "./session-detail-panels";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Checkbox } from "@ftksaas/ui/components/checkbox";

export function SessionWaitlistController({
  scope,
  session,
  refreshRevision,
  ownPersonId,
  timezone,
  disabled,
  visible,
  recoveryOnly = false,
  onLockChange,
  onAccessLost,
  onRefresh,
  children,
}: {
  scope: ClientScope;
  session: SessionView;
  refreshRevision: number;
  ownPersonId?: string;
  timezone?: string;
  disabled: boolean;
  visible: boolean;
  recoveryOnly?: boolean;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
  children: (ui: { panel: ReactNode; overlay: ReactNode; count?: number }) => ReactNode;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const lastRefreshRevision = useRef(refreshRevision);
  const [entriesCursors, setEntriesCursors] = useState<(string | undefined)[]>([undefined]),
    [offersCursors, setOffersCursors] = useState<(string | undefined)[]>([undefined]),
    [resultsCursors, setResultsCursors] = useState<(string | undefined)[]>([undefined]),
    [entriesPage, setEntriesPage] = useState(0),
    [offersPage, setOffersPage] = useState(0),
    [resultsPage, setResultsPage] = useState(0),
    [query, setQuery] = useState<string>(),
    [peopleCursors, setPeopleCursors] = useState<(string | undefined)[]>([undefined]),
    [peoplePage, setPeoplePage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [target, setTarget] = useState<{
    action: WaitlistAction;
    name?: string;
    entry?: WaitlistEntryView;
    offer?: SeatOfferView;
  }>();
  const [draft, setDraft] = useState<SessionBookingDraft>({
    query: "",
    personId: "",
    saleId: "",
    mode: "flexible",
    category: "",
    override: false,
    reason: "",
    reviewed: false,
  });
  const prefix = [
    "session-detail",
    scope.accountId,
    scope.orgId,
    scope.centerId,
    session.id,
    "waitlist",
  ];
  const entries = useQuery({
    queryKey: [...prefix, "entries", entriesCursors[entriesPage]],
    queryFn: (readContext) =>
      readSessionWaitlist(scope, session.id, "entries", entriesCursors[entriesPage], readContext),
    enabled: visible && !recoveryOnly,
    retry: false,
  });
  const offers = useQuery({
    queryKey: [...prefix, "offers", offersCursors[offersPage]],
    queryFn: (readContext) =>
      readSessionWaitlist(scope, session.id, "offers", offersCursors[offersPage], readContext),
    enabled: visible && !recoveryOnly,
    retry: false,
  });
  const results = useQuery({
    queryKey: [...prefix, "results", resultsCursors[resultsPage]],
    queryFn: (readContext) =>
      readSessionWaitlist(scope, session.id, "results", resultsCursors[resultsPage], readContext),
    enabled: visible && !recoveryOnly,
    retry: false,
  });
  const people = useQuery({
    queryKey: [...prefix, "people", query, peopleCursors[peoplePage]],
    queryFn: (readContext) =>
      readPeoplePage(
        scope,
        query!,
        peopleCursors[peoplePage],
        "active",
        undefined,
        undefined,
        readContext,
      ),
    enabled: !recoveryOnly && query !== undefined && target?.action === "join",
    retry: false,
  });
  // Non-waitlist session mutations also invalidate these directories. When
  // the parent confirms its first-page readback, abandon the old cursor chains.
  useEffect(() => {
    if (lastRefreshRevision.current === refreshRevision) return;
    lastRefreshRevision.current = refreshRevision;
    setEntriesCursors([undefined]);
    setOffersCursors([undefined]);
    setResultsCursors([undefined]);
    setEntriesPage(0);
    setOffersPage(0);
    setResultsPage(0);
  }, [refreshRevision]);
  async function refreshWaitlist() {
    await onRefresh();
    await Promise.all([
      ...(["entries", "offers", "results"] as const).map((view) =>
        queries.fetchQuery({
          queryKey: [...prefix, view, undefined],
          queryFn: () => readSessionWaitlist(scope, session.id, view),
          staleTime: 0,
          retry: false,
        }),
      ),
    ]);
    setEntriesCursors([undefined]);
    setOffersCursors([undefined]);
    setResultsCursors([undefined]);
    setEntriesPage(0);
    setOffersPage(0);
    setResultsPage(0);
  }
  const command = useMemberCommand({
    write: writeWaitlist,
    readReceipt: readWaitlistReceipt,
    readResult: readWaitlistResult,
    onAccessLost,
    onRefresh: async () => {
      await refreshWaitlist();
    },
  });
  const locked = busy || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    for (const failure of [entries.error, offers.error, results.error, people.error])
      if (failure) onAccessLost(failure);
  }, [entries.error, offers.error, results.error, people.error, onAccessLost]);
  function open(next: NonNullable<typeof target>) {
    if (locked || disabled) return;
    command.reset();
    setError(false);
    setDraft((value) => ({ ...value, reviewed: false, personId: "", query: "", category: "" }));
    setQuery(undefined);
    setPeopleCursors([undefined]);
    setPeoplePage(0);
    setTarget(next);
  }
  async function submit() {
    if (!target || locked || disabled || !draft.reviewed || command.state === "saved") return;
    setBusy(true);
    setError(false);
    try {
      const personId = target.entry?.person_id ?? draft.personId;
      if (
        !personId ||
        (target.action === "join" &&
          (people.isError || !people.data?.items.some((row) => row.id === personId)))
      )
        return;
      let entry = target.entry,
        offer = target.offer,
        asOf: string | undefined;
      if (entry) {
        ({ entry, asOf } = await readWaitlistTarget(scope, session.id, personId, entry.id));
        offer = entry?.offers.find((row) => row.id === target.offer?.id);
        if (
          !entry ||
          entry.version !== target.entry!.version ||
          (target.offer && offer?.version !== target.offer.version)
        ) {
          setDraft((value) => ({ ...value, reviewed: false }));
          setError(true);
          setTarget(undefined);
          await refreshWaitlist();
          return;
        }
      }
      const intent: WaitlistIntent = waitlistIntent(
        scope,
        session.id,
        personId,
        target.action,
        draft.category || undefined,
        entry,
        offer,
        ownPersonId,
        asOf,
      );
      await command.start(intent);
    } catch (failure) {
      onAccessLost(failure);
      setError(true);
    } finally {
      setBusy(false);
    }
  }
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
            command.reset();
            setDraft((value) => ({ ...value, reviewed: false }));
            setTarget(undefined);
            void refreshWaitlist();
          }}
        >
          {t(($) => $.sessionDetail.readSources)}
        </Button>
      )}
    </div>
  );
  const notice = (
    <>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(($) => $.sessionDetail.sourceChanged)}</AlertDescription>
        </Alert>
      )}
      {command.state !== "ready" && (
        <p role="status">{t(($) => $.sessionDetail.waitlistStates[command.state])}</p>
      )}
    </>
  );
  if (recoveryOnly)
    return children({
      panel: null,
      overlay: locked && (
        <SessionCommandRecovery>
          {notice}
          {recovery}
        </SessionCommandRecovery>
      ),
    });
  const date = (value: string) =>
    timezone
      ? new Intl.DateTimeFormat("tr-TR", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: timezone,
        }).format(new Date(value))
      : t(($) => $.sessionDetail.unknown);
  const hour = timezone
    ? new Intl.DateTimeFormat("tr-TR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
      })
    : undefined;
  function pagination(
    result: typeof entries,
    page: number,
    setPage: typeof setEntriesPage,
    setCursors: typeof setEntriesCursors,
  ) {
    const cursor = result.isError ? undefined : result.data?.next_cursor;
    if (page === 0 && !cursor) return;
    return (
      <SessionCursorButtons
        disabled={disabled || locked || result.isFetching}
        previous={page > 0 ? () => setPage((value) => value - 1) : undefined}
        next={
          cursor
            ? () => {
                setCursors((old) => [...old.slice(0, page + 1), cursor]);
                setPage((value) => value + 1);
              }
            : undefined
        }
      />
    );
  }
  const queue = entries.isError
    ? []
    : (entries.data?.items.filter(
        ({ entry }) => entry.state === "waiting" || entry.state === "offered",
      ) ?? []);
  const count =
    entriesPage === 0 && !entries.isError && entries.data && !entries.data.next_cursor
      ? queue.length
      : undefined;
  const offerRows = offers.isError ? [] : (offers.data?.items ?? []);
  const activeOffers = offerRows.flatMap((row) => {
    const { offer } = row;
    return offer?.state === "active" && Date.parse(offer.expires_at) > Date.parse(offers.data!.asOf)
      ? [{ ...row, offer }]
      : [];
  });
  const deadlines = new Map(
    activeOffers.map(({ offer }) => [offer.entry_id, hour?.format(new Date(offer.expires_at))]),
  );
  return children({
    count,
    panel: (
      <SessionWaitlist
        count={count}
        locked={disabled || locked || Boolean(target)}
        onAdd={session.state === "planned" ? () => open({ action: "join" }) : undefined}
        entriesAvailable={!entries.isError && Boolean(entries.data)}
        offersAvailable={!results.isError && Boolean(results.data)}
        rows={queue.map(({ id, name, entry, booking }, index) => {
          const category = entry.booking_category;
          const packageLabel =
            booking?.status === "available"
              ? booking.kind === "credits" && booking.available_credits != null
                ? t(($) => $.sessionDetail.productWithRemainingRights, {
                    name: booking.product_name,
                    available: booking.available_credits,
                  })
                : booking.product_name
              : booking && t(($) => $.sessionDetail.waitlistPackageStatuses[booking.status]);
          return {
            id,
            position: count === undefined ? "–" : String(index + 1),
            name,
            details: [category && t(($) => $.sessionDetail[category]), packageLabel]
              .filter(Boolean)
              .join(" · "),
            joined: date(entry.joined_at),
            state:
              entry.state === "offered"
                ? t(($) => $.sessionDetail.waitlistOfferSent)
                : t(($) => $.sessionDetail.waiting),
            replyBy: deadlines.get(id),
            blockReason:
              entry.state === "waiting" && booking?.offer_block_reason
                ? t(($) => $.sessionDetail.waitlistBlockReasons[booking.offer_block_reason!])
                : undefined,
            action: (
              <Button
                size="sm"
                variant="ghost"
                aria-label={t(($) => $.sessionDetail.removeWaitlistEntryFor, { name })}
                isDisabled={disabled || locked || Boolean(target)}
                onPress={() => open({ action: "leave", name, entry })}
              >
                {t(($) => $.sessionDetail.removeWaitlistEntry)}
              </Button>
            ),
          };
        })}
        offers={(results.isError ? [] : (results.data?.items ?? [])).flatMap(
          ({ id, name, entry, offer, resolvedAt }) => {
            const state = offer?.state ?? entry.state;
            if (
              state === "active" ||
              state === "waiting" ||
              state === "offered" ||
              state === "converted"
            )
              return [];
            const duration = offer
              ? (Date.parse(offer.expires_at) - Date.parse(offer.created_at)) / 60_000
              : undefined;
            return [
              {
                id,
                name,
                state: t(($) => $.sessionDetail.offerResults[state]),
                offerState: state,
                resolvedAt: resolvedAt ? date(resolvedAt) : "–",
                note:
                  state === "expired" &&
                  duration !== undefined &&
                  Number.isInteger(duration) &&
                  duration > 0
                    ? t(($) => $.sessionDetail.offerExpiredAfter, { count: duration })
                    : state === "withdrawn"
                      ? undefined
                      : t(($) => $.sessionDetail.offerResultNotes[state]),
              },
            ];
          },
        )}
        pagination={pagination(entries, entriesPage, setEntriesPage, setEntriesCursors)}
        offerPagination={pagination(results, resultsPage, setResultsPage, setResultsCursors)}
        notice={
          <>
            {entries.data && !entries.isError && (
              <p className="text-xs text-muted-foreground">{t(($) => $.sessionDetail.fifoNote)}</p>
            )}
            {activeOffers
              .filter(({ offer }) => offer.person_id === ownPersonId)
              .map(({ id, name, entry, offer }) => (
                <div key={id} className="flex flex-wrap gap-2">
                  {(["accept", "reject"] as const).map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant="outline"
                      isDisabled={disabled || locked || Boolean(target)}
                      onPress={() => open({ action, name, entry, offer })}
                    >
                      {t(($) => $.sessionDetail.offerActions[action])}
                    </Button>
                  ))}
                </div>
              ))}
            {pagination(offers, offersPage, setOffersPage, setOffersCursors)}
            {error && !target && (
              <Alert>
                <AlertDescription>{t(($) => $.sessionDetail.sourceChanged)}</AlertDescription>
              </Alert>
            )}
            {(entries.isError || offers.isError || results.isError) && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center gap-2">
                  <span>{t(($) => $.sessionDetail.readFailed)}</span>
                  <Button
                    size="sm"
                    variant="outline-surface"
                    isDisabled={
                      locked || entries.isFetching || offers.isFetching || results.isFetching
                    }
                    onPress={() => {
                      void entries.refetch();
                      void offers.refetch();
                      void results.refetch();
                    }}
                  >
                    {t(($) => $.sessionDetail.retry)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </>
        }
      />
    ),
    overlay:
      target?.action === "join" ? (
        <SessionBookingSheet
          open
          waitlist
          title={t(($) => $.sessionDetail.waitlist)}
          draft={draft}
          sales={[]}
          canOverride={false}
          locked={locked}
          people={
            people.isError
              ? []
              : (people.data?.items.map((row) => ({ id: row.id, label: row.display_name })) ?? [])
          }
          onDraft={(next) => {
            if (!locked) {
              command.reset();
              setDraft(next);
              setError(false);
            }
          }}
          onSearch={() => {
            setQuery(draft.query.trim());
            setPeopleCursors([undefined]);
            setPeoplePage(0);
            setDraft((value) => ({ ...value, reviewed: false, personId: "" }));
            if (query === draft.query.trim()) void people.refetch();
          }}
          peoplePagination={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                isDisabled={locked || people.isFetching || peoplePage === 0}
                onPress={() => {
                  setPeoplePage((value) => value - 1);
                  setDraft((value) => ({ ...value, personId: "", reviewed: false }));
                }}
              >
                {t(($) => $.sessionDetail.previous)}
              </Button>
              <Button
                variant="outline"
                isDisabled={
                  locked || people.isFetching || people.isError || !people.data?.next_cursor
                }
                onPress={() => {
                  const cursor = people.data?.next_cursor;
                  if (cursor) {
                    setPeopleCursors((old) => [...old.slice(0, peoplePage + 1), cursor]);
                    setPeoplePage((value) => value + 1);
                    setDraft((value) => ({ ...value, personId: "", reviewed: false }));
                  }
                }}
              >
                {t(($) => $.sessionDetail.next)}
              </Button>
            </div>
          }
          onClose={() => {
            if (!locked) setTarget(undefined);
          }}
          onSubmit={
            command.state === "saved" || command.unavailable || people.isError
              ? undefined
              : () => {
                  void submit();
                }
          }
          notice={
            <>
              {notice}
              {people.isError && (
                <Alert>
                  <AlertDescription>{t(($) => $.sessionDetail.sourceError)}</AlertDescription>
                </Alert>
              )}
            </>
          }
          recovery={recovery}
        />
      ) : target ? (
        <Sheet
          isOpen
          isDismissable={!locked}
          isKeyboardDismissDisabled={locked}
          showCloseButton={false}
          onOpenChange={(value) => {
            if (!value && !locked) setTarget(undefined);
          }}
        >
          <SheetHeader>
            <SheetTitle>{t(($) => $.sessionDetail.offerActions[target.action])}</SheetTitle>
            <SheetDescription>
              {target.name} · {t(($) => $.sessionDetail.waitlistReview)}
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
            {notice}
            <Checkbox
              isSelected={draft.reviewed}
              isDisabled={locked || command.state === "saved"}
              onChange={(reviewed) => setDraft((value) => ({ ...value, reviewed }))}
            >
              {t(($) => $.sessionDetail.waitlistReview)}
            </Checkbox>
            {recovery}
          </div>
          <SheetFooter>
            <Button
              variant="outline"
              isDisabled={locked}
              onPress={() => setTarget(undefined)}
              autoFocus
            >
              {t(($) => $.sessionDetail.close)}
            </Button>
            <Button
              isDisabled={
                disabled ||
                locked ||
                !draft.reviewed ||
                command.state === "saved" ||
                command.unavailable
              }
              onPress={() => {
                void submit();
              }}
            >
              {t(($) => $.sessionDetail.confirm)}
            </Button>
          </SheetFooter>
        </Sheet>
      ) : null,
  });
}
