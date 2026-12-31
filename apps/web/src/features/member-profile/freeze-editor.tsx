import { CommandRecovery } from "./command-recovery";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { formatDisplayDay, formatDisplayDateRange, localDay } from "../../lib/display-date-time";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { BackendError } from "../../lib/backend";
import type { PlanLimitRejection } from "@ftksaas/api-contracts";
import { MemberActionSheet } from "@/components/member-action-sheet";
import { affectedReservations, emptyMemberDraft, type MemberDraft } from "./member-draft";
import { previewFreeze, freezeIntent, type FreezeReview, type FreezeResult } from "./freeze";
import { useCompletion } from "@/lib/completion-notice";
import { useMemberCommand } from "./use-member-command";
import { writeFreeze, readFreezeReceipt, readFreezeResult } from "./freeze";
import type { ClientScope } from "../../lib/scoped-backend";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { PlanLimitMessage } from "../states/plan-limit-state";
export function FreezeEditor({
  scope,
  personId,
  personLabel,
  action,
  saleId,
  freezeId,
  sourceLabel,
  timezone,
  reservations,
  sourceAvailable,
  onClose,
  onRefresh,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  personId: string;
  personLabel: string;
  action: "freeze" | "unfreeze" | "cancelFreeze";
  saleId: string;
  freezeId?: string;
  sourceLabel: string;
  timezone: string;
  /** Reservations the page already shows; an affected one is named from here. */
  reservations: { id: string; label: string }[];
  sourceAvailable: boolean;
  onClose: () => void;
  onRefresh: (result: FreezeResult, assertCurrent: () => void) => Promise<void>;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const [draft, setDraft] = useState<MemberDraft>(() => ({
      ...emptyMemberDraft(),
      ...(action === "freeze" ? { startDate: localDay(new Date(), timezone) } : {}),
      ...(action === "unfreeze" ? { endDate: localDay(new Date(), timezone) } : {}),
    })),
    [review, setReview] = useState<FreezeReview>(),
    [preparing, setPreparing] = useState(false),
    [startsLater, setStartsLater] = useState(false),
    [error, setError] = useState<string | PlanLimitRejection>(),
    [errors, setErrors] = useState<Partial<Record<keyof MemberDraft, string>>>({});
  const mounted = useRef(true),
    command = useMemberCommand({
      write: writeFreeze,
      readReceipt: readFreezeReceipt,
      readResult: readFreezeResult,
      onRefresh,
      onAccessLost: (failure) =>
        !(failure instanceof BackendError && failure.code === "FORBIDDEN") && onAccessLost(failure),
    });
  const locked = preparing || command.locked;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function prepare() {
    if (!sourceAvailable || locked || !["ready", "stale", "rejected"].includes(command.state))
      return;
    command.reset();
    setReview(undefined);
    setPreparing(true);
    setErrors({});
    setError(undefined);
    try {
      const next = await previewFreeze(scope, personId, saleId, action, draft, freezeId);
      if (!mounted.current) return;
      setStartsLater(
        "dates" in next.request && next.request.dates.start_date > localDay(new Date(), timezone),
      );
      // Cancelling can also shorten the right itself, which the form does not show.
      if (
        next.bindings.length ||
        next.cancellation?.removed_extension_days ||
        next.preview.blockers.length
      )
        setReview(next);
      else void command.start(freezeIntent(next));
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof z.ZodError) {
        const fields: Partial<Record<keyof MemberDraft, string>> = {};
        for (const issue of failure.issues) {
          const key = issue.path[0];
          if (key === "startDate" || key === "reason" || key === "endDate")
            fields[key] = t(($) => $.memberProfile.freezeErrors[key]);
        }
        setErrors(fields);
      } else if (
        (failure instanceof BackendError && failure.code === "FORBIDDEN") ||
        !onAccessLost(failure)
      )
        setError(
          (failure instanceof BackendError ? failure.planLimit : undefined) ??
            t(($) =>
              failure instanceof Error && failure.message === "FREEZE_CANCEL_UNAVAILABLE"
                ? $.memberProfile.freezeCancelUnavailable
                : $.memberProfile.freezeReadError,
            ),
        );
    } finally {
      if (mounted.current) setPreparing(false);
    }
  }
  useCompletion(
    command.state === "saved"
      ? action === "cancelFreeze"
        ? t(($) => $.memberProfile.freezeCancelled)
        : action === "unfreeze"
          ? t(($) => $.memberProfile.freezeEnded)
          : startsLater
            ? t(($) => $.memberProfile.freezePlanned)
            : t(($) => $.memberProfile.freezeSaved)
      : undefined,
    onClose,
  );
  const stateMessage =
    command.state === "saved-unread"
      ? t(($) => $.memberProfile.freezeUnread)
      : command.state === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : command.state === "pending"
          ? t(($) => $.finance.pending)
          : command.state === "stale"
            ? t(($) => $.memberProfile.freezeStale)
            : command.state === "rejected"
              ? t(($) => $.memberProfile.freezeRejected)
              : undefined;
  const planLimit = sourceAvailable
    ? typeof error === "object"
      ? error
      : command.planLimit
    : undefined;
  const message = typeof error === "string" ? error : stateMessage;
  const days =
    action === "freeze"
      ? (Date.parse(draft.endDate) - Date.parse(draft.startDate)) / 86_400_000
      : 0;
  const summary =
    days > 0
      ? [
          {
            label: t(($) => $.memberProfile.freezePeriods),
            value: t(($) => $.memberProfile.dayCount, { count: days }),
            detail: formatDisplayDateRange(draft.startDate, draft.endDate),
          },
        ]
      : [];
  const cancellation = review?.cancellation;
  return (
    <MemberActionSheet
      action={action}
      personLabel={personLabel}
      sourceLabel={sourceLabel}
      draft={draft}
      products={[]}
      disciplines={[]}
      reservations={[]}
      inventoryAvailable={true}
      summary={summary}
      affected={
        review && !review.preview.blockers.length
          ? [
              ...summary,
              ...(cancellation
                ? [
                    {
                      label: t(($) => $.memberProfile.saleDates),
                      value: `${formatDisplayDay(cancellation.previous_end_date)} → ${formatDisplayDay(cancellation.end_date)}`,
                      detail: t(($) => $.memberProfile.freezeCancelImpact, {
                        days: cancellation.removed_extension_days,
                        until: displayDateTime({
                          dateStyle: "short",
                          timeStyle: "short",
                          timeZone: timezone,
                        }).format(new Date(cancellation.valid_until)),
                      }),
                    },
                  ]
                : []),
              ...(review.bindings.length
                ? [
                    affectedReservations(
                      t,
                      review.bindings.map(
                        ({ id }) => reservations.find((row) => row.id === id) ?? { id },
                      ),
                    ),
                  ]
                : []),
            ]
          : undefined
      }
      errors={errors}
      pending={locked}
      busy={preparing || command.busy}
      readOnly={command.state === "saved" || command.unavailable}
      onDraft={(value) => {
        setDraft(value);
        setErrors({});
        setReview(undefined);
      }}
      onClose={() => {
        if (!locked) onClose();
      }}
      onSubmit={() => {
        void prepare();
      }}
      onDismiss={() => setReview(undefined)}
      onConfirm={() => {
        try {
          if (review && sourceAvailable) void command.start(freezeIntent(review));
        } catch {
          setError(t(($) => $.memberProfile.freezeStale));
        }
        setReview(undefined);
      }}
      notice={
        <>
          {(message || planLimit) && (
            <Alert variant={error || planLimit ? "destructive" : "default"}>
              <AlertDescription role={planLimit ? "status" : undefined}>
                <PlanLimitMessage limit={planLimit} fallback={message} />
              </AlertDescription>
            </Alert>
          )}
          {review?.preview.blockers.map((item, i) => (
            <Alert key={`${item.code}:${i}`} variant="destructive">
              <AlertDescription>{t(($) => $.memberProfile.negativeBlocked)}</AlertDescription>
            </Alert>
          ))}
          <CommandRecovery command={command} />
        </>
      }
    />
  );
}
