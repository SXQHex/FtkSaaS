import { collectionAmountInMinorUnits } from "./finance";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { FinanceActionSheet, type FinanceDraft } from "@/components/finance-action-sheet";
import { creditRefundIntent, readCreditRefundSource } from "./credit-refund";
import { financeDraft, type FinanceSelection } from "./finance";
import { useFinanceCommand, type FinanceReadback } from "./use-finance-command";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { Button } from "@ftksaas/ui/components/button";
import { useCompletion } from "@/lib/completion-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function CreditRefundEditor({
  scope,
  selection,
  timezone: centerTimezone,
  personLabel,
  balance,
  sourceAvailable,
  onClose,
  onRefresh,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  selection: FinanceSelection;
  timezone: string;
  personLabel: string;
  balance: ReactNode;
  sourceAvailable: boolean;
  onClose: () => void;
  onRefresh: FinanceReadback;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const timezone = useDisplayTimeZone() ?? centerTimezone;
  const [draft, setDraft] = useState(() => financeDraft(selection)),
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
    setPreparing(true);
    setError(undefined);
    setErrors({});
    try {
      const intent = await creditRefundIntent(scope, selection, timezone, {
        ...draft,
        amount: collectionAmountInMinorUnits(draft.amount, draft.currency),
      });
      const source = await readCreditRefundSource(scope, selection);
      if (!mounted.current) return;
      if (BigInt(intent.request.amount_minor) > BigInt(source.credit_available_minor)) {
        setError(t(($) => $.finance.creditRefundInsufficient));
        return;
      }
      void command.start(intent);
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
            field === "reason"
          )
            next[field] = t(($) => $.finance.fieldErrors[field]);
        }
        setErrors(next);
        setError(t(($) => $.finance.invalid));
      } else if (failure instanceof Error && failure.message === "FINANCE_TIME_INVALID") {
        setErrors({ occurredAt: t(($) => $.finance.fieldErrors.occurredAt) });
        setError(t(($) => $.finance.invalid));
      } else if (failure instanceof BackendError && failure.code === "FORBIDDEN")
        setError(t(($) => $.finance.creditRefundAuthorityUnavailable));
      else if (!onAccessLost(failure)) setError(t(($) => $.finance.creditRefundReadError));
    } finally {
      executing.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const status = command.state;
  useCompletion(status === "saved" ? t(($) => $.finance.creditRefundSaved) : undefined, onClose);
  const message =
    status === "saved-unread"
      ? t(($) => $.finance.creditRefundUnread)
      : status === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : status === "pending"
          ? t(($) => $.finance.pending)
          : status === "rejected" || status === "stale"
            ? t(($) => $.finance.creditRefundRejected)
            : undefined;
  return (
    <FinanceActionSheet
      open
      action="credit-refund"
      sourceLabel={personLabel}
      draft={draft}
      people={[]}
      debts={[]}
      errors={errors}
      pending={command.locked}
      busy={preparing || command.busy}
      readOnly={preparing || !sourceAvailable || status === "saved"}
      pinnedSelection
      notice={
        <>
          <p className="text-sm text-muted-foreground">{t(($) => $.finance.creditRefundHint)}</p>
          {balance}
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
        setError(undefined);
        setErrors({});
      }}
      onSubmit={sourceAvailable ? () => void prepare() : undefined}
    />
  );
}
