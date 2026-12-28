import { collectionAmountInMinorUnits } from "./finance";
import { useDisplayDateTimeFormat, useDisplayTimeZone } from "../../lib/display-time-zone";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import {
  FinanceActionSheet,
  FinanceCancelDialog,
  type FinanceDraft,
  type FinanceEffect,
} from "@/components/finance-action-sheet";
import {
  readCorrectionBase,
  previewCollectionAction,
  previewCorrection,
  correctionIntent,
  type CorrectionBase,
  type CorrectionReview,
} from "./correction";
import { financeDraft, type FinanceSelection } from "./finance";
import { useFinanceCommand, type FinanceReadback } from "./use-finance-command";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import { Button } from "@ftksaas/ui/components/button";
import { useCompletion } from "@/lib/completion-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { formatMinorAmount } from "../../lib/money";
import { TriangleAlertIcon } from "lucide-react";

export function CorrectionEditor({
  scope,
  selection,
  id,
  cancel = false,
  timezone: centerTimezone,
  personLabel,
  sourceAvailable,
  onClose,
  onCancelRejected,
  onRefresh,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  selection: FinanceSelection;
  id: string;
  cancel?: boolean;
  timezone: string;
  personLabel: string;
  sourceAvailable: boolean;
  onClose: () => void;
  onCancelRejected: (rejected: boolean) => void;
  onRefresh: FinanceReadback;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const timezone = useDisplayTimeZone() ?? centerTimezone;
  const { t } = useTranslation();
  const [base, setBase] = useState<CorrectionBase>(),
    [changeMethod, setChangeMethod] = useState(false),
    [draft, setDraft] = useState(() => financeDraft(selection)),
    [review, setReview] = useState<CorrectionReview>(),
    [reading, setReading] = useState(true),
    [preparing, setPreparing] = useState(false),
    [accepted, setAccepted] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof FinanceDraft, string>>>({});
  const mounted = useRef(true);
  const sourceFailure = useEffectEvent((failure: unknown) => {
    if (failure instanceof BackendError && failure.code === "FORBIDDEN")
      setError(t(($) => $.finance.authorityUnavailable));
    else if (!onAccessLost(failure)) setError(t(($) => $.finance.sourceError));
  });
  const command = useFinanceCommand({
    onAccessLost,
    onRefresh,
  });
  const locked = reading || preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  const { accountId, orgId, centerId } = scope,
    { personId, currency } = selection;
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void readCorrectionBase(
      { accountId, orgId, centerId },
      { personId, currency },
      id,
      controller.signal,
    )
      .then((value) => {
        if (controller.signal.aborted) return;
        setBase(value);
        setDraft({
          ...financeDraft(value.selection),
          method:
            (value.movement.current_payment === undefined
              ? value.movement.payment
              : value.movement.current_payment
            )?.method ?? "",
        });
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        sourceFailure(failure);
      })
      .finally(() => {
        if (!controller.signal.aborted) setReading(false);
      });
    return () => {
      controller.abort();
      mounted.current = false;
    };
  }, [accountId, orgId, centerId, personId, currency, id]);
  async function prepare() {
    if (!base || locked || !sourceAvailable) return;
    setPreparing(true);
    setError(undefined);
    setErrors({});
    try {
      const current = await readCorrectionBase(scope, selection, id);
      const next =
        cancel || changeMethod
          ? await previewCollectionAction(
              current,
              timezone,
              draft,
              cancel ? "cancel" : "change_method",
            )
          : await previewCorrection(current, timezone, {
              ...draft,
              amount: collectionAmountInMinorUnits(draft.amount, draft.currency),
            });
      if (mounted.current) {
        setBase(current);
        setReview(next);
        setAccepted(false);
      }
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof z.ZodError) {
        const next: Partial<Record<keyof FinanceDraft, string>> = {};
        for (const issue of failure.issues) {
          const field = issue.path[0];
          if (
            field === "amount" ||
            field === "currency" ||
            field === "personId" ||
            field === "occurredAt" ||
            field === "reason" ||
            field === "direction" ||
            field === "method" ||
            field === "reference"
          )
            next[field] = t(($) => $.finance.fieldErrors[field]);
        }
        setErrors(next);
        setError(t(($) => $.finance.invalid));
      } else if (failure instanceof Error && failure.message === "FINANCE_TIME_INVALID") {
        setErrors({ occurredAt: t(($) => $.finance.fieldErrors.occurredAt) });
        setError(t(($) => $.finance.invalid));
      } else if (failure instanceof BackendError && failure.code === "FORBIDDEN")
        setError(t(($) => $.finance.authorityUnavailable));
      else if (!onAccessLost(failure)) setError(t(($) => $.finance.previewError));
    } finally {
      if (mounted.current) setPreparing(false);
    }
  }
  function apply() {
    if (!review || !accepted || !sourceAvailable || command.state !== "ready") return;
    try {
      const intent = correctionIntent(review);
      void command.start(intent);
    } catch {
      setReview(undefined);
      setAccepted(false);
      setError(t(($) => $.finance.previewStale));
    }
  }
  const blockerMessage = (code: string) =>
    code === "INSUFFICIENT_STUDENT_CREDIT"
      ? t(($) => $.finance.creditInsufficient)
      : code === "INVALID_STATE_TRANSITION"
        ? t(($) => $.finance.collectionActionUnavailable)
        : code === "CURRENCY_MISMATCH"
          ? t(($) => $.finance.currencyMismatch)
          : ["PLAN_FEATURE_UNAVAILABLE", "BILLING_OPERATION_RESTRICTED"].includes(code)
            ? t(($) => $.finance.planRestricted)
            : t(($) => $.finance.conditionsRejected);
  const status = command.state,
    message =
      status === "saved-unread"
        ? t(($) => $.finance.correctionUnread)
        : status === "unknown"
          ? t(($) => $.finance.unknownWrite)
          : status === "pending"
            ? t(($) => $.finance.pending)
            : status === "stale"
              ? t(($) => $.finance.previewStale)
              : status === "rejected"
                ? t(($) => $.finance.correctionRejected)
                : undefined;
  const methodLabel = (method: FinanceDraft["method"] | undefined) =>
    t(($) =>
      method === "cash"
        ? $.finance.cash
        : method === "card_pos"
          ? $.finance.card
          : method === "bank_transfer"
            ? $.finance.bank
            : $.finance.unknown,
    );
  const impact = review?.collectionAction;
  const addedDebt = impact ? -BigInt(impact.debt_allocation_delta_minor) : 0n;
  const savedMessage = cancel
    ? impact && addedDebt > 0n
      ? t(($) => $.finance.cancelSavedWithDebt, {
          amount: formatMinorAmount(addedDebt.toString(), impact.currency, {
            trimZeroFraction: true,
          }),
          person: personLabel,
        })
      : t(($) => $.finance.cancelSaved)
    : changeMethod
      ? t(($) => $.finance.methodSaved)
      : t(($) => $.finance.correctionSaved);
  useCompletion(status === "saved" ? savedMessage : undefined, () => {
    if (cancel) onCancelRejected(false);
    onClose();
  });
  const rejectCancel = useEffectEvent(() => {
    onCancelRejected(true);
    onClose();
  });
  useEffect(() => {
    if (cancel && status === "rejected") rejectCancel();
  }, [cancel, status]);
  const effects: FinanceEffect[] = impact
    ? [
        {
          id: "remaining",
          label: t(($) => $.finance.effectiveCollectionAmount),
          detail: formatMinorAmount(impact.remaining_minor, impact.currency),
        },
        {
          id: "current",
          label: t(($) => $.finance.effectivePaymentMethod),
          detail: [methodLabel(impact.current_payment?.method), impact.current_payment?.reference]
            .filter(Boolean)
            .join(" · "),
        },
        ...(impact.new_payment
          ? [
              {
                id: "new",
                label: t(($) => $.finance.newPaymentMethod),
                detail: [methodLabel(impact.new_payment.method), impact.new_payment.reference]
                  .filter(Boolean)
                  .join(" · "),
              },
            ]
          : []),
        {
          id: "refund",
          label: t(($) => $.finance.refundEffect),
          detail: formatMinorAmount(impact.refund_delta_minor, impact.currency),
        },
        {
          id: "debt",
          label: t(($) => $.finance.debtAllocationEffect),
          detail: formatMinorAmount(impact.debt_allocation_delta_minor, impact.currency),
        },
        {
          id: "credit",
          label: t(($) => $.finance.memberCredit),
          detail: formatMinorAmount(impact.member_credit_delta_minor, impact.currency),
        },
      ]
    : review
      ? review.preview.effects.map((effect, index) => ({
          id: String(index),
          label:
            effect.entity.type === "cash_movements"
              ? t(($) =>
                  review.correction.direction === "increase"
                    ? $.finance.increase
                    : $.finance.decrease,
                )
              : effect.entity.type === "people"
                ? t(($) => $.finance.memberCredit)
                : t(($) =>
                    effect.action === "reverse"
                      ? $.finance.reverseAllocation
                      : $.finance.allocateCorrection,
                  ),
          detail: formatMinorAmount(effect.amount_minor!, effect.currency!),
        }))
      : [];
  const recovery = ["unknown", "pending", "saved-unread"].includes(status);
  const cancellationWarning = cancel && (recovery || status === "stale");
  const notices = (
    <>
      {review && review.preview.blockers.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{t(($) => $.finance.previewBlocked)}</p>
            {review.preview.blockers.map((blocker, index) => (
              <p key={index}>{blockerMessage(blocker.code)}</p>
            ))}
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (!cancel || status !== "rejected") && (
        <Alert variant={cancellationWarning ? "warning" : "default"}>
          {cancellationWarning && <TriangleAlertIcon />}
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      {recovery && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            isDisabled={command.busy}
            onPress={() => {
              void command.readReceipt();
            }}
          >
            {t(($) => $.finance.readResult)}
          </Button>
          {status === "unknown" && (
            <Button
              variant="outline"
              isDisabled={command.busy}
              onPress={() => {
                void command.retry();
              }}
            >
              {t(($) => $.finance.retrySame)}
            </Button>
          )}
        </div>
      )}
    </>
  );
  const canReview = Boolean(base && sourceAvailable);
  const canConfirm =
    review && !review.preview.blockers.length && status === "ready" && sourceAvailable;
  const readOnly = reading || preparing || !base || !sourceAvailable || status === "saved";
  function backToEdit() {
    if (locked) return;
    command.reset();
    setReview(undefined);
    setAccepted(false);
    setError(undefined);
  }
  function updateDraft(value: FinanceDraft) {
    if (locked) return;
    setDraft(value);
    setReview(undefined);
    setAccepted(false);
    setError(undefined);
    setErrors({});
  }
  function close() {
    if (!command.locked) onClose();
  }
  function reviewEffect() {
    void prepare();
  }
  if (cancel) {
    const movement = base?.movement;
    const payment =
      movement?.current_payment === undefined ? movement?.payment : movement.current_payment;
    const sourceLabel = movement
      ? [
          personLabel,
          displayDateTime({
            day: "numeric",
            month: "short",
            timeZone: timezone,
            year: "numeric",
          }).format(new Date(movement.occurred_at)),
          methodLabel(payment?.method),
          formatMinorAmount(movement.amount_minor, movement.currency, { trimZeroFraction: true }),
        ].join(" · ")
      : personLabel;
    return (
      <FinanceCancelDialog
        sourceLabel={sourceLabel}
        reason={draft.reason}
        reasonError={errors.reason}
        pending={preparing || command.locked}
        busy={preparing || command.busy}
        readOnly={readOnly}
        review={
          review && {
            effects,
            accepted,
            onAccepted: setAccepted,
            onConfirm: canConfirm ? apply : undefined,
            onBack: backToEdit,
          }
        }
        onReason={(reason) => updateDraft({ ...draft, reason })}
        onClose={close}
        onReview={canReview ? reviewEffect : undefined}
        notice={
          <>
            {reading && <p role="status">{t(($) => $.finance.loading)}</p>}
            {notices}
          </>
        }
      />
    );
  }
  return (
    <FinanceActionSheet
      open
      action={changeMethod ? "change-method" : "correct"}
      sourceLabel={personLabel}
      draft={draft}
      people={[]}
      debts={[]}
      effects={effects}
      stage={review ? "review" : "edit"}
      accepted={accepted}
      errors={errors}
      pending={command.locked}
      busy={preparing || command.busy}
      readOnly={readOnly}
      pinnedSelection
      notice={
        <>
          {!review && (
            <ToggleGroup
              variant="segmented"
              size="segmented"
              selectionMode="single"
              disallowEmptySelection
              className="max-w-full flex-wrap"
              aria-label={t(($) => $.finance.correctionType)}
              selectedKeys={new Set([changeMethod ? "method" : "amount"])}
              isDisabled={locked || !base || !sourceAvailable}
              onSelectionChange={(keys) => {
                const change = keys.has("method");
                setChangeMethod(change);
                setDraft((current) => ({
                  ...current,
                  reference: "",
                  method: change
                    ? ""
                    : ((base?.movement.current_payment === undefined
                        ? base?.movement.payment
                        : base.movement.current_payment
                      )?.method ?? ""),
                }));
                setErrors({});
                setError(undefined);
              }}
            >
              <ToggleGroupItem id="amount">{t(($) => $.finance.correctAmount)}</ToggleGroupItem>
              <ToggleGroupItem id="method">
                {t(($) => $.finance.actions["change-method"])}
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {reading && <p role="status">{t(($) => $.finance.loading)}</p>}
          {base && (
            <p className="text-sm">
              {t(($) => $.finance.originalCollection)}:{" "}
              {formatMinorAmount(base.movement.amount_minor, base.movement.currency)}
            </p>
          )}
          {review && (
            <>
              <p>{t(($) => $.finance.linkedCorrectionHint)}</p>
              <p>
                {t(($) => $.finance.reason)}: {review.reason}
              </p>
            </>
          )}
          {notices}
        </>
      }
      onClose={close}
      onDraft={updateDraft}
      onReview={canReview ? reviewEffect : undefined}
      onConfirm={canConfirm ? apply : undefined}
      onBack={backToEdit}
      onAccepted={setAccepted}
    />
  );
}
