import { collectionAmountInMinorUnits } from "./finance";
import { useDisplayDateTimeFormat, useDisplayTimeZone } from "../../lib/display-time-zone";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import {
  FinanceActionSheet,
  FinanceCancelDialog,
  type FinanceDraft,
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
import { BackendError, temporaryReadRetry } from "../../lib/backend";
import { Button } from "@ftksaas/ui/components/button";
import { useCompletion } from "@/lib/completion-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { formatMinorAmount } from "../../lib/money";
import { TriangleAlertIcon } from "lucide-react";
import type { Fact } from "@/components/fact-list";
import { UnreadRow } from "@/components/unread-row";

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
  const [current, setCurrent] = useState<CorrectionBase>(),
    [changeMethod, setChangeMethod] = useState(false),
    [draft, setDraft] = useState(() => financeDraft(selection)),
    [review, setReview] = useState<CorrectionReview>(),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof FinanceDraft, string>>>({});
  const mounted = useRef(true);
  const command = useFinanceCommand({
    onAccessLost,
    onRefresh,
  });
  const { accountId, orgId, centerId } = scope,
    { personId, currency } = selection;
  // Açık pencere yazdığı taslağı korur; güncel kayıt kaydetmeden önce yeniden okunur.
  const source = useQuery({
    queryKey: ["finance-correction-base", accountId, orgId, centerId, personId, currency, id],
    queryFn: ({ signal }) => readCorrectionBase(scope, selection, id, signal),
    staleTime: Infinity,
    gcTime: 0,
    ...temporaryReadRetry,
  });
  const base = current ?? source.data,
    reading = source.isFetching;
  const denied = source.error instanceof BackendError && source.error.code === "FORBIDDEN";
  const sourceFailure = useEffectEvent(() => {
    if (source.error && !denied) onAccessLost(source.error);
  });
  useEffect(() => sourceFailure(), [source.error]);
  const payment =
    base?.movement.current_payment === undefined
      ? base?.movement.payment
      : base.movement.current_payment;
  const locked = reading || preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function prepare() {
    if (!base || locked || !sourceAvailable) return;
    command.reset();
    setReview(undefined);
    setPreparing(true);
    setError(undefined);
    setErrors({});
    try {
      const fresh = await readCorrectionBase(scope, selection, id);
      const next =
        cancel || changeMethod
          ? await previewCollectionAction(
              fresh,
              timezone,
              draft,
              cancel ? "cancel" : "change_method",
            )
          : await previewCorrection(fresh, timezone, {
              ...draft,
              amount: collectionAmountInMinorUnits(draft.amount, draft.currency),
            });
      if (!mounted.current) return;
      setCurrent(fresh);
      if (next.preview.blockers.length || affectedRecords(next).length) setReview(next);
      else apply(next);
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
  function apply(next: CorrectionReview) {
    // The cancel dialog keeps its effects on screen while saving; the sheet returns to its form.
    if (!cancel) setReview(undefined);
    try {
      void command.start(correctionIntent(next));
    } catch {
      setReview(undefined);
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
  const change = (minor: bigint, money: string) =>
    t(($) => (minor > 0n ? $.finance.rises : $.finance.falls), {
      amount: formatMinorAmount((minor < 0n ? -minor : minor).toString(), money),
    });
  /** Debt, credit and refund records that move together with the collection. */
  function affectedRecords({ collectionAction, correction, preview }: CorrectionReview): Fact[] {
    const rows: { id: string; label: string; minor: bigint }[] = collectionAction
      ? [
          {
            id: "debt",
            label: t(($) => $.finance.memberDebt),
            minor: -BigInt(collectionAction.debt_allocation_delta_minor),
          },
          {
            id: "credit",
            label: t(($) => $.finance.memberCredit),
            minor: BigInt(collectionAction.member_credit_delta_minor),
          },
          {
            id: "refund",
            label: t(($) => $.finance.movementKinds.refund),
            minor: BigInt(collectionAction.refund_delta_minor),
          },
        ]
      : preview.effects
          .filter((effect) => effect.entity.type !== "cash_movements")
          .map((effect) => ({
            id: effect.entity.id,
            label: t(($) =>
              effect.entity.type === "people" ? $.finance.memberCredit : $.finance.memberDebt,
            ),
            // Tahsilat azalınca borç artar, alacak azalır; artınca tersi olur.
            minor:
              BigInt(effect.amount_minor!) *
              ((effect.entity.type === "debts") === (correction.direction === "decrease")
                ? 1n
                : -1n),
          }));
    return rows
      .filter((row) => row.minor !== 0n)
      .map(({ id, label, minor }) => ({ id, label, value: change(minor, correction.currency) }));
  }
  const effects: Fact[] = review
    ? [
        {
          id: "collection",
          label: t(($) => $.finance.collection),
          value: change(
            BigInt(review.correction.amount_minor) *
              (review.correction.direction === "increase" ? 1n : -1n),
            review.correction.currency,
          ),
        },
        ...affectedRecords(review),
      ]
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
      {denied && <p>{t(($) => $.finance.authorityUnavailable)}</p>}
      {source.isError && !denied && !base && (
        <UnreadRow isDisabled={reading} onRetry={() => void source.refetch()}>
          {t(($) => $.finance.collectionUnread)}
        </UnreadRow>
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
  const canSubmit = Boolean(base && sourceAvailable);
  const confirmed = review && !review.preview.blockers.length ? review : undefined;
  const readOnly = reading || preparing || !base || !sourceAvailable || status === "saved";
  function backToEdit() {
    if (locked) return;
    command.reset();
    setReview(undefined);
    setError(undefined);
  }
  function updateDraft(value: FinanceDraft) {
    if (locked) return;
    setDraft(value);
    setReview(undefined);
    setError(undefined);
    setErrors({});
  }
  function close() {
    if (!command.locked) onClose();
  }
  const submit = canSubmit ? () => void prepare() : undefined;
  if (cancel) {
    const movement = base?.movement;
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
          confirmed && status !== "stale"
            ? {
                effects,
                onConfirm:
                  status === "ready" && sourceAvailable ? () => apply(confirmed) : undefined,
                onBack: backToEdit,
              }
            : undefined
        }
        onReason={(reason) => updateDraft({ ...draft, reason })}
        onClose={close}
        onReview={submit}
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
      draft={changeMethod ? draft : { ...draft, method: payment?.method ?? "" }}
      people={[]}
      debts={[]}
      affected={confirmed && effects}
      errors={errors}
      pending={command.locked}
      busy={preparing || command.busy}
      readOnly={readOnly}
      pinnedSelection
      notice={
        <>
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
              setChangeMethod(keys.has("method"));
              setDraft((current) => ({
                ...current,
                reference: "",
                method: "",
              }));
              setReview(undefined);
              setErrors({});
              setError(undefined);
            }}
          >
            <ToggleGroupItem id="amount">{t(($) => $.finance.correctAmount)}</ToggleGroupItem>
            <ToggleGroupItem id="method">
              {t(($) => $.finance.actions["change-method"])}
            </ToggleGroupItem>
          </ToggleGroup>
          {reading && <p role="status">{t(($) => $.finance.loading)}</p>}
          {base && (
            <p className="text-sm">
              {t(($) => $.finance.originalCollection)}:{" "}
              {formatMinorAmount(base.movement.amount_minor, base.movement.currency)}
            </p>
          )}
          {notices}
        </>
      }
      onClose={close}
      onDraft={updateDraft}
      onSubmit={submit}
      onDismiss={() => setReview(undefined)}
      onConfirm={() => {
        if (confirmed) apply(confirmed);
      }}
    />
  );
}
