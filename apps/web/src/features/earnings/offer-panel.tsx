import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SessionView, InstructorOffer } from "@ftksaas/api-contracts";
import { Sheet, SheetHeader, SheetTitle, SheetDescription } from "@ftksaas/ui/components/sheet";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { BackendError, temporaryReadRetry } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { useCompletion } from "@/lib/completion-notice";
import { PendingButton } from "@/components/completion-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { sessionScheduleFamilies, scheduleCacheKeys } from "../schedule/schedule-cache";
import { sessionDetailKeys } from "../session-detail/session-detail-query";
import { readStudioInstructors } from "../studio/studio-reads";
import { invalidateEarningsViews } from "./earnings-query";
import { OfferForm, OfferTerms } from "./offer-form";
import {
  sessionTime,
  offerKey,
  readOffers,
  decideOffer,
  withdrawOffer,
  writeOffer,
  readOfferReceipt,
  readOfferResult,
  type OfferIntent,
} from "./instructor-offers";

type Props = {
  scope: ClientScope;
  timezone: string;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: () => Promise<void>;
  onLockChange?: (value: boolean) => void;
  disabled?: boolean;
} & (
  | {
      session: SessionView;
      canManage: boolean;
      assigned: { id: string; name: string }[];
      personId?: never;
    }
  | { personId: string; session?: never; canManage?: never; assigned?: never }
);
export function OfferPanel(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const title = t(($) => (props.session ? $.earnings.offers.title : $.earnings.offers.mine));
  return (
    <div className="flex flex-wrap items-center gap-2">
      {props.session?.instructor_required && (
        <p className="text-sm text-muted-foreground">{t(($) => $.earnings.offers.required)}</p>
      )}
      <Button isDisabled={props.disabled} variant="outline" size="sm" onPress={() => setOpen(true)}>
        {title}
      </Button>
      {open && <OfferSheet {...props} title={title} close={() => setOpen(false)} />}
    </div>
  );
}
function OfferSheet(props: Props & { title: string; close: () => void }) {
  const displayTimeZone = useDisplayTimeZone();
  const { scope, session, timezone, onRefresh, onAccessLost, onLockChange } = props;
  const { t } = useTranslation();
  const client = useQueryClient();
  const prefix = offerKey(scope);
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState<OfferIntent>();
  const [submitted, setSubmitted] = useState<"sent" | "accepted" | "declined" | "withdrawn">();
  const [refreshing, setRefreshing] = useState(false);
  const [readError, setReadError] = useState(false);
  const offers = useQuery({
    queryKey: [...prefix, "list", session?.id, props.personId],
    queryFn: (ctx) =>
      readOffers(scope, session ? { session_id: session.id } : { person_id: props.personId }, ctx),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const people = useQuery({
    queryKey: [...prefix, "people"],
    queryFn: (ctx) => readStudioInstructors(scope, undefined, ctx),
    enabled: !!props.canManage,
    ...temporaryReadRetry,
  });
  const roster = !people.isError ? (people.data ?? []) : [];
  const active = roster
    .filter((r) => r.active)
    .map((r) => ({ id: r.person.id, name: r.person.display_name }));
  async function reload() {
    await invalidateCachedFamilies(client, [
      prefix,
      ...sessionScheduleFamilies(scope),
      scheduleCacheKeys.instructorSession(scope),
      sessionDetailKeys.center(scope),
    ]);
    await onRefresh();
    await offers.refetch({ throwOnError: true });
    if (props.canManage) await people.refetch({ throwOnError: true });
  }
  const command = useMemberCommand({
    write: writeOffer,
    readReceipt: readOfferReceipt,
    readResult: readOfferResult,
    onAccessLost,
    onRefresh: async (row, assertCurrent) => {
      if (row.state === "accepted") await invalidateEarningsViews(client, scope);
      assertCurrent();
      await reload();
      assertCurrent();
      setReview(undefined);
      setCreating(false);
    },
  });
  // Liste açık kalır; yalnız teklif formu veya onay adımı kapanır.
  useCompletion(
    command.state === "saved" && submitted
      ? t(($) => $.earnings.offers.completed[submitted])
      : undefined,
  );
  const locked = command.locked || refreshing;
  useEffect(() => {
    onLockChange?.(locked);
    return () => onLockChange?.(false);
  }, [locked, onLockChange]);
  const canAct =
    !locked &&
    !props.disabled &&
    !command.unavailable &&
    !offers.isError &&
    !offers.isFetching &&
    !readError;
  const recovered = ["unknown", "pending", "saved-unread"].includes(command.state);
  const failed = ["stale", "rejected"].includes(command.state);
  async function retryRead() {
    if (locked) return;
    setRefreshing(true);
    setReview(undefined);
    setCreating(false);
    try {
      await reload();
      command.reset();
      setReadError(false);
    } catch (error) {
      if (!onAccessLost(error)) setReadError(true);
    } finally {
      setRefreshing(false);
    }
  }
  function select(next: OfferIntent) {
    command.reset();
    setReview(next);
  }
  const stateText = {
    ready: "",
    writing: "",
    saved: "",
    unknown: t(($) => $.earnings.commandStates.unknown),
    pending: t(($) => $.earnings.commandStates.pending),
    "saved-unread": t(($) => $.earnings.commandStates["saved-unread"]),
    stale: t(($) => $.earnings.offers.stale),
    rejected: t(($) => $.earnings.offers.rejected),
  }[command.state];
  function actions(offer: InstructorOffer) {
    if (offer.state !== "pending" || !canAct || creating || review || failed) return null;
    if (!session)
      return (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onPress={() => select(decideOffer(scope, props.personId, offer, "accept"))}
          >
            {t(($) => $.earnings.offers.approve)}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onPress={() => select(decideOffer(scope, props.personId, offer, "decline"))}
          >
            {t(($) => $.earnings.offers.decline)}
          </Button>
        </div>
      );
    if (!props.canManage) return null;
    if (session.assignments.some((a) => a.duty === "instructor" && a.person_id === offer.person_id))
      return <p>{t(($) => $.earnings.offers.activeWarning)}</p>;
    return (
      <Button
        size="sm"
        variant="outline"
        onPress={() => select(withdrawOffer(scope, session, offer))}
      >
        {t(($) => $.earnings.offers.withdraw)}
      </Button>
    );
  }
  const rows = offers.data ?? [];
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) props.close();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={!locked}
      closeLabel={t(($) => $.finance.close)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle>{props.title}</SheetTitle>
        <SheetDescription>{t(($) => $.earnings.offers.intro)}</SheetDescription>
      </SheetHeader>
      <div
        tabIndex={0}
        role="region"
        aria-label={props.title}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 text-sm"
      >
        {stateText && (
          <p role="status" className="text-sm">
            {stateText}
          </p>
        )}
        {recovered && (
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={command.busy} onPress={() => void command.readReceipt()}>
              {t(($) => $.finance.readResult)}
            </Button>
            {command.state === "unknown" && (
              <Button
                variant="outline"
                isDisabled={command.busy}
                onPress={() => void command.retry()}
              >
                {t(($) => $.studio.retrySameRequest)}
              </Button>
            )}
          </div>
        )}
        {(offers.isError || readError || people.isError) && (
          <p role="alert">
            {t(($) =>
              offers.error instanceof BackendError &&
              offers.error.code === "PLAN_FEATURE_UNAVAILABLE"
                ? $.earnings.offers.limit
                : $.finance.sourceError,
            )}
          </p>
        )}
        {(failed || offers.isError || readError || people.isError) && !command.unavailable && (
          <Button variant="outline" isDisabled={locked} onPress={() => void retryRead()}>
            {t(($) => $.profile.loadCurrent)}
          </Button>
        )}
        {offers.isPending && <p role="status">{t(($) => $.sessionDetail.loading)}</p>}
        {!offers.isError && !readError && !command.unavailable && (
          <>
            {session &&
              props.canManage &&
              session.state === "planned" &&
              session.attendance_state === "open" &&
              !failed &&
              !creating &&
              !review && (
                <Button
                  variant="outline"
                  isDisabled={!canAct || !active.length}
                  onPress={() => {
                    command.reset();
                    setCreating(true);
                  }}
                >
                  {t(($) => $.earnings.offers.new)}
                </Button>
              )}
            {session && creating && props.canManage && !failed && (
              <OfferForm
                scope={scope}
                session={session}
                assigned={props.assigned}
                people={active}
                timezone={timezone}
                locked={!canAct}
                pending={command.busy}
                onCancel={() => {
                  command.reset();
                  setCreating(false);
                }}
                onSend={async (intent) => {
                  command.reset();
                  setSubmitted("sent");
                  await command.start(intent);
                }}
              />
            )}
            {!creating && offers.isSuccess && !rows.length && (
              <p>{t(($) => $.earnings.offers.empty)}</p>
            )}
            {!creating &&
              rows.map((offer) => (
                <article key={offer.id} className="space-y-3 rounded-xl border p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>
                      {session
                        ? (roster.find((person) => person.person.id === offer.person_id)?.person
                            .display_name ?? t(($) => $.earnings.instructor))
                        : t(($) => $.schedule.formats[offer.format])}
                    </strong>
                    <Badge variant="secondary">
                      {t(($) => $.earnings.offers.states[offer.state])}
                    </Badge>
                  </div>
                  <ul className="space-y-1">
                    {offer.sessions.map((s) => (
                      <li key={s.session_id}>{sessionTime(displayTimeZone ?? timezone, s)}</li>
                    ))}
                  </ul>
                  <OfferTerms terms={offer.terms} />
                  {actions(offer)}
                  {review &&
                    !failed &&
                    !recovered &&
                    ((review.operation === "session_assignment_set_v1" &&
                      review.offerId === offer.id) ||
                      (review.operation === "instructor_offer_decide_v1" &&
                        review.request.offer_id === offer.id)) && (
                      <div className="space-y-2">
                        <p>
                          {t(($) =>
                            review.operation === "session_assignment_set_v1"
                              ? $.earnings.offers.withdraw
                              : review.request.decision === "accept"
                                ? $.earnings.offers.approve
                                : $.earnings.offers.decline,
                          )}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <PendingButton
                            pending={command.busy}
                            isDisabled={!canAct}
                            onPress={() => {
                              setSubmitted(
                                review.operation === "session_assignment_set_v1"
                                  ? "withdrawn"
                                  : review.request.decision === "accept"
                                    ? "accepted"
                                    : "declined",
                              );
                              void command.start(review);
                            }}
                          >
                            {t(($) => $.earnings.offers.confirm)}
                          </PendingButton>
                          <Button
                            variant="outline"
                            isDisabled={locked}
                            onPress={() => setReview(undefined)}
                          >
                            {t(($) => $.earnings.cancel)}
                          </Button>
                        </div>
                      </div>
                    )}
                </article>
              ))}
          </>
        )}
      </div>
    </Sheet>
  );
}
