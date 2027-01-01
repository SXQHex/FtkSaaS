import { collectionAmountInMinorUnits } from "./finance";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { FinanceActionSheet, type FinanceDraft } from "@/components/finance-action-sheet";
import { debtIntent, readDebtBase, type DebtIntent, type DebtAction } from "./debt-command";
import { financeDraft, type FinanceSelection } from "./finance";
import { useFinanceCommand, type FinanceReadback } from "./use-finance-command";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import { Button } from "@ftksaas/ui/components/button";
import { useCompletion } from "@/lib/completion-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { formatMinorAmount } from "../../lib/money";

export function DebtEditor({
  scope,
  selection,
  id,
  action,
  debtLabel,
  balance,
  personLabel,
  sourceAvailable,
  onClose,
  onRefresh,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  selection: FinanceSelection;
  id: string;
  action: DebtAction;
  debtLabel: string;
  balance: ReactNode;
  personLabel: string;
  sourceAvailable: boolean;
  onClose: () => void;
  onRefresh: FinanceReadback;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => ({ ...financeDraft(selection), debtId: id })),
    [review, setReview] = useState<{ intent: DebtIntent; excess: bigint }>(),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof FinanceDraft, string>>>({});
  const mounted = useRef(true),
    executing = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useFinanceCommand({
    onAccessLost,
    onRefresh,
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function prepare() {
    if (executing.current || command.locked || !sourceAvailable) return;
    executing.current = true;
    command.reset();
    setReview(undefined);
    setPreparing(true);
    setError(undefined);
    setErrors({});
    try {
      const base = await readDebtBase(scope, selection, id, action);
      const intent = debtIntent(base, {
        ...draft,
        amount: collectionAmountInMinorUnits(draft.amount, draft.currency),
      });
      if (!mounted.current) return;
      // Borcun kalanından fazla azaltılan tutarı sunucu üye alacağına yazar.
      const excess =
        intent.operation === "debt_adjust_v1" && intent.request.direction === "decrease"
          ? BigInt(intent.request.amount_minor) - BigInt(base.debt.remaining_minor)
          : 0n;
      if (excess > 0n) setReview({ intent, excess });
      else void command.start(intent);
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
            field === "debtId" ||
            field === "direction" ||
            field === "reason"
          )
            next[field] = t(($) => $.finance.fieldErrors[field]);
        }
        setErrors(next);
        setError(t(($) => $.finance.invalid));
      } else if (failure instanceof Error && failure.message === "FINANCE_OFFSET_INSUFFICIENT") {
        setError(t(($) => $.finance.offsetInsufficient));
      } else if (failure instanceof BackendError && failure.code === "FORBIDDEN")
        setError(t(($) => $.finance.debtAuthorityUnavailable));
      else if (!onAccessLost(failure)) setError(t(($) => $.finance.debtReadError));
    } finally {
      executing.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const status = command.state;
  useCompletion(
    status === "saved"
      ? t(($) => (action === "offset" ? $.finance.offsetSaved : $.finance.debtSaved))
      : undefined,
    onClose,
  );
  const message =
    status === "saved-unread"
      ? t(($) => $.finance.debtUnread)
      : status === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : status === "pending"
          ? t(($) => $.finance.pending)
          : status === "rejected" || status === "stale"
            ? t(($) => $.finance.debtRejected)
            : undefined;
  return (
    <FinanceActionSheet
      open
      action={action}
      sourceLabel={personLabel}
      draft={draft}
      people={[]}
      debts={[{ id, label: debtLabel }]}
      affected={
        review && [
          {
            label: t(($) => $.finance.memberDebt),
            value: formatMinorAmount("0", selection.currency),
          },
          {
            label: t(($) => $.finance.memberCredit),
            value: t(($) => $.finance.rises, {
              amount: formatMinorAmount(review.excess.toString(), selection.currency),
            }),
          },
        ]
      }
      errors={errors}
      pending={command.locked}
      busy={preparing || command.busy}
      readOnly={preparing || !sourceAvailable || status === "saved"}
      pinnedSelection
      notice={
        <>
          <p className="text-sm">{debtLabel}</p>
          {balance}
          <p className="text-sm text-muted-foreground">
            {t(($) => (action === "offset" ? $.finance.offsetHint : $.finance.debtAdjustHint))}
          </p>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {message && (
            <Alert>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          {["unknown", "pending", "saved-unread"].includes(status) && (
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
      }
      onClose={() => {
        if (!command.locked) onClose();
      }}
      onDraft={(value) => {
        if (locked) return;
        setDraft(value);
        setReview(undefined);
        setError(undefined);
        setErrors({});
      }}
      onSubmit={sourceAvailable ? () => void prepare() : undefined}
      onDismiss={() => setReview(undefined)}
      onConfirm={() => {
        if (!review) return;
        setReview(undefined);
        void command.start(review.intent);
      }}
    />
  );
}
