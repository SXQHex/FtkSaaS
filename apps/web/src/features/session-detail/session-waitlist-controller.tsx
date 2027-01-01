import { bookingCategories, categoryCount, limitedCategories } from "@/lib/booking-categories";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { SessionView, WaitlistEntryView, SeatOfferView } from "@ftksaas/api-contracts";
import { readPeoplePage } from "../people/people";
import { readSettingsPolicies, settingsPoliciesKey } from "../settings/settings-policies";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import { readSessionWaitlist } from "./session-detail-read";
import { useSessionBookingForm } from "./session-booking-form";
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
  AlertDialog,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@ftksaas/ui/components/alert-dialog";

interface WaitlistTarget {
  action: WaitlistAction;
  name?: string;
  entry?: WaitlistEntryView;
  offer?: SeatOfferView;
  /** Nobody else is affected: saved at once, the dialog opens only for a problem. */
  direct?: boolean;
}

export function SessionWaitlistController({
  scope,
  session,
  title,
  refreshRevision,
  ownPersonId,
  timezone,
  disabled,
  visible,
  readOnly = false,
  canReadOfferPolicy,
  recoveryOnly = false,
  onLockChange,
  onAccessLost,
  onRefresh,
  children,
}: {
  scope: ClientScope;
  session: SessionView;
  title: string;
  refreshRevision: number;
  ownPersonId?: string;
  timezone?: string;
  disabled: boolean;
  visible: boolean;
  readOnly?: boolean;
  canReadOfferPolicy: boolean;
  recoveryOnly?: boolean;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
  children: (ui: { panel: ReactNode; overlay: ReactNode; count?: number }) => ReactNode;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const queries = useQueryClient();
  const safeAction = useRef<HTMLButtonElement>(null);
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
  const [target, setTarget] = useState<WaitlistTarget>();
  const { draft, setDraft, submit: submitJoin } = useSessionBookingForm("waitlist", submit);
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
    placeholderData: keepPreviousData,
    enabled: !recoveryOnly && (entriesPage === 0 || visible),
    ...temporaryReadRetry,
  });
  const offers = useQuery({
    queryKey: [...prefix, "offers", offersCursors[offersPage]],
    queryFn: (readContext) =>
      readSessionWaitlist(scope, session.id, "offers", offersCursors[offersPage], readContext),
    placeholderData: keepPreviousData,
    enabled: visible && !recoveryOnly,
    ...temporaryReadRetry,
  });
  const results = useQuery({
    queryKey: [...prefix, "results", resultsCursors[resultsPage]],
    queryFn: (readContext) =>
      readSessionWaitlist(scope, session.id, "results", resultsCursors[resultsPage], readContext),
    placeholderData: keepPreviousData,
    enabled: visible && !recoveryOnly,
    ...temporaryReadRetry,
  });
  const offerPolicy = useQuery({
    queryKey: [...settingsPoliciesKey(scope, "center"), "waitlist_offer_minutes"],
    queryFn: async (context) => {
      const { items } = await readSettingsPolicies(scope, "center", context, [
        "waitlist_offer_minutes",
      ]);
      const policy = items[0];
      return policy?.value.kind === "integer" && policy.offer_duration_usable
        ? policy.value.value
        : null;
    },
    enabled: visible && canReadOfferPolicy && !recoveryOnly && entries.isSuccess,
    ...temporaryReadRetry,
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
  const waitlistState = command.state;
  const problem = !["ready", "writing", "saved"].includes(waitlistState);
  useCompletion(
    waitlistState === "saved" && target
      ? t(($) => $.sessionDetail.notices.waitlist[target.action], {
          name:
            target.name ??
            people.data?.items.find((row) => row.id === draft.personId)?.display_name ??
            t(($) => $.sessionDetail.unknown),
        })
      : undefined,
    () => setTarget(undefined),
  );
  useEffect(() => {
    for (const failure of [
      entries.error,
      offers.error,
      results.error,
      people.error,
      offerPolicy.error,
    ])
      if (failure) onAccessLost(failure);
  }, [entries.error, offers.error, results.error, people.error, offerPolicy.error, onAccessLost]);
  function open(next: WaitlistTarget) {
    if (locked || disabled || readOnly) return;
    command.reset();
    setError(false);
    setDraft((value) => ({ ...value, personId: "", query: "", category: "" }));
    setQuery(undefined);
    setPeopleCursors([undefined]);
    setPeoplePage(0);
    setTarget(next);
    if (next.direct) void save(next);
  }
  async function submit(draft: SessionBookingDraft) {
    if (target) await save(target, draft);
  }
  async function save(target: WaitlistTarget, join = draft) {
    if (
      locked ||
      disabled ||
      readOnly ||
      command.unavailable ||
      (!target.direct && command.state === "saved")
    )
      return;
    setBusy(true);
    setError(false);
    try {
      const personId = target.entry?.person_id ?? join.personId;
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
        join.category || undefined,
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
      {waitlistState !== "ready" && waitlistState !== "writing" && waitlistState !== "saved" && (
        <p role="status">{t(($) => $.sessionDetail.waitlistStates[waitlistState])}</p>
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
      ? displayDateTime({
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: timezone,
        }).format(new Date(value))
      : t(($) => $.sessionDetail.unknown);
  const hour = timezone
    ? displayDateTime({
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
      })
    : undefined;
  function pagination(
    result: {
      error: unknown;
      isFetching: boolean;
      data: { next_cursor?: string | null } | undefined;
    },
    page: number,
    setPage: typeof setEntriesPage,
    setCursors: typeof setEntriesCursors,
    onChange?: () => void,
  ) {
    const cursor = keepsReadContent(result) ? result.data?.next_cursor : undefined;
    if (page === 0 && !cursor) return;
    return (
      <SessionCursorButtons
        disabled={disabled || locked || result.isFetching}
        previous={
          page > 0
            ? () => {
                onChange?.();
                setPage(page - 1);
              }
            : undefined
        }
        next={
          cursor
            ? () => {
                onChange?.();
                setCursors((old) => [...old.slice(0, page + 1), cursor]);
                setPage(page + 1);
              }
            : undefined
        }
      />
    );
  }
  const entryPage = keepsReadContent(entries) ? entries.data : undefined,
    offerPage = keepsReadContent(offers) ? offers.data : undefined,
    resultPage = keepsReadContent(results) ? results.data : undefined;
  const queue =
    entryPage?.items.filter(
      ({ entry }) => entry.state === "waiting" || entry.state === "offered",
    ) ?? [];
  const count =
    entriesPage === 0 && entryPage && !entries.isPlaceholderData && !entryPage.next_cursor
      ? queue.length
      : undefined;
  const offerRows = offerPage?.items ?? [];
  const activeOffers = offerRows.flatMap((row) => {
    const { offer } = row;
    return offer?.state === "active" && Date.parse(offer.expires_at) > Date.parse(offerPage!.asOf)
      ? [{ ...row, offer }]
      : [];
  });
  const deadlines = new Map(
    activeOffers.map(({ offer }) => [offer.entry_id, hour?.format(new Date(offer.expires_at))]),
  );
  const offerCount =
    offersPage === 0 && !offers.isPlaceholderData && offerPage?.next_cursor === null
      ? activeOffers.length
      : undefined;
  const { categories, category_held: categoryHeld } = session.capacity;
  const fullCategories = bookingCategories.flatMap((category) => {
    const total = categoryCount(categories, category);
    const held = categoryCount(categoryHeld, category);
    return total != null &&
      held != null &&
      held >= total &&
      queue.some(({ entry }) => entry.booking_category === category)
      ? [
          t(($) => $.sessionDetail.fullWaitlistCategory, {
            category: t(($) => $.sessionDetail[category]),
            held,
            total,
          }),
        ]
      : [];
  });
  const activeOffer = offerCount === 1 ? activeOffers[0] : undefined;
  const activeDeadline = activeOffer && deadlines.get(activeOffer.offer.entry_id);
  const fifoNote = t(($) => $.sessionDetail.fifoNote);
  let banner: string | undefined;
  if (activeOffer && activeDeadline) {
    banner = t(($) => $.sessionDetail.activeOfferNotice, {
      name: activeOffer.name,
      time: activeDeadline,
    });
  } else if (!readOnly && offerCount === 0 && session.state === "planned") {
    banner = [t(($) => $.sessionDetail.noOpenOffer), ...fullCategories, fifoNote].join(" ");
  } else if (!readOnly && entryPage && session.state === "planned") {
    banner = fifoNote;
  }
  const saving = (entryId: string, action: WaitlistAction) =>
    Boolean(target?.direct && target.action === action && target.entry?.id === entryId) &&
    (busy || command.busy);
  const leaving = target?.action === "leave";
  const leavingIndex = leaving ? queue.findIndex(({ id }) => id === target.entry?.id) : -1;
  const following = count !== undefined && leavingIndex >= 0 ? count - leavingIndex - 1 : undefined;
  return children({
    count,
    panel: (
      <SessionWaitlist
        count={count}
        replacingEntries={entries.isPlaceholderData}
        replacingOffers={results.isPlaceholderData}
        offerCount={offerCount}
        banner={banner}
        offerNote={
          canReadOfferPolicy && keepsReadContent(offerPolicy) && offerPolicy.data
            ? t(($) => $.sessionDetail.offerPolicyNote, { count: offerPolicy.data })
            : t(($) => $.sessionDetail.offerNote)
        }
        locked={disabled || locked || Boolean(target)}
        onAdd={
          !readOnly && session.state === "planned" ? () => open({ action: "join" }) : undefined
        }
        entriesState={entryPage ? "ready" : entries.isPending ? "loading" : "unread"}
        onEntriesRetry={
          entries.isError || offers.isError
            ? () => {
                if (entries.isError) void entries.refetch();
                if (offers.isError) void offers.refetch();
              }
            : undefined
        }
        offersState={resultPage ? "ready" : results.isPending ? "loading" : "unread"}
        onOffersRetry={
          results.isError
            ? () => {
                void results.refetch();
              }
            : undefined
        }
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
            action: !readOnly && (
              <PendingButton
                size="sm"
                variant="ghost"
                pending={saving(id, "leave")}
                aria-label={t(($) => $.sessionDetail.removeWaitlistEntryFor, { name })}
                isDisabled={disabled || locked || Boolean(target) || entries.isPlaceholderData}
                onPress={() =>
                  open({
                    action: "leave",
                    name,
                    entry,
                    direct: entry.state === "waiting" && count === index + 1,
                  })
                }
              >
                {t(($) => $.sessionDetail.removeWaitlistEntry)}
              </PendingButton>
            ),
          };
        })}
        offers={(resultPage?.items ?? []).flatMap(({ id, name, entry, offer, resolvedAt }) => {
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
        })}
        pagination={pagination(entries, entriesPage, setEntriesPage, setEntriesCursors)}
        offerPagination={pagination(results, resultsPage, setResultsPage, setResultsCursors)}
        notice={
          <>
            {!readOnly &&
              activeOffers
                .filter(({ offer }) => offer.person_id === ownPersonId)
                .map(({ id, name, entry, offer }) => (
                  <div key={id} className="flex flex-wrap gap-2">
                    {(["accept", "reject"] as const).map((action) => (
                      <PendingButton
                        key={action}
                        size="sm"
                        variant="outline"
                        pending={saving(entry.id, action)}
                        isDisabled={disabled || locked || Boolean(target)}
                        onPress={() => open({ action, name, entry, offer, direct: true })}
                      >
                        {t(($) => $.sessionDetail.offerActions[action])}
                      </PendingButton>
                    ))}
                  </div>
                ))}
            {pagination(offers, offersPage, setOffersPage, setOffersCursors)}
            {error && !target && (
              <Alert>
                <AlertDescription>{t(($) => $.sessionDetail.sourceChanged)}</AlertDescription>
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
          title={title}
          startsAt={session.starts_at}
          timezone={timezone}
          draft={draft}
          sales={[]}
          categories={limitedCategories(session.capacity.categories)}
          canOverride={false}
          locked={locked}
          pending={busy || command.busy}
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
            setDraft((value) => ({ ...value, personId: "" }));
            if (query === draft.query.trim()) void people.refetch();
          }}
          peoplePagination={pagination(people, peoplePage, setPeoplePage, setPeopleCursors, () =>
            setDraft((value) => ({ ...value, personId: "" })),
          )}
          onClose={() => {
            if (!locked) setTarget(undefined);
          }}
          onSubmit={
            command.state === "saved" || command.unavailable || people.isError
              ? undefined
              : submitJoin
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
      ) : target && (!target.direct || error || problem) ? (
        <AlertDialog
          isOpen
          className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-xl border border-border bg-card p-0 data-[size=default]:max-w-[min(26rem,calc(100%-2rem))]!"
          isDismissable={!locked}
          isKeyboardDismissDisabled={locked}
          onEnter={() => safeAction.current?.focus()}
          onOpenChange={(value) => {
            if (!value && !locked) setTarget(undefined);
          }}
        >
          <AlertDialogHeader className="place-items-start px-5 pt-4 text-left">
            <AlertDialogTitle className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
              {t(($) => $.sessionDetail.offerActions[target.action])}
            </AlertDialogTitle>
          </AlertDialogHeader>
          <div className="flex flex-col gap-3 px-5 pt-3.5 pb-4">
            <AlertDialogDescription className="text-wrap">
              {leaving ? (
                <>
                  {t(($) => $.sessionDetail.waitlistLeaveDescription, {
                    name: target.name ?? t(($) => $.sessionDetail.unknown),
                  })}{" "}
                  {target.entry && deadlines.has(target.entry.id)
                    ? t(($) => $.sessionDetail.waitlistLeaveOffer)
                    : following !== undefined
                      ? t(($) => $.sessionDetail.waitlistLeaveFollowing, { count: following })
                      : null}
                </>
              ) : (
                target.name
              )}
            </AlertDialogDescription>
            {notice}
            {recovery}
          </div>
          <AlertDialogFooter className="flex-row flex-wrap justify-end border-t bg-muted/50 px-5 py-2.5">
            <AlertDialogCancel
              ref={safeAction}
              variant="outline-subtle"
              isDisabled={locked}
              onPress={() => setTarget(undefined)}
              autoFocus
            >
              {t(($) =>
                leaving && command.state !== "saved"
                  ? $.sessionDetail.cancel
                  : $.sessionDetail.close,
              )}
            </AlertDialogCancel>
            <PendingButton
              pending={busy || command.busy}
              variant={leaving ? "destructive-outline-subtle" : "default"}
              isDisabled={disabled || locked || command.state === "saved" || command.unavailable}
              onPress={() => {
                void save(target);
              }}
            >
              {t(($) => (leaving ? $.sessionDetail.waitlistLeaveConfirm : $.sessionDetail.confirm))}
            </PendingButton>
          </AlertDialogFooter>
        </AlertDialog>
      ) : null,
  });
}
