import { CommandRecovery } from "./command-recovery";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { formatDisplayDay } from "../../lib/display-date-time";
import { formatDisplayNumber } from "../../lib/display-number";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { BackendError } from "../../lib/backend";
import { MemberActionSheet } from "@/components/member-action-sheet";
import { affectedReservations, emptyMemberDraft, type MemberDraft } from "./member-draft";
import {
  previewRightAdjustment,
  rightAdjustmentIntent,
  type RightReview,
  type RightAdjustmentResult,
} from "./right-adjustment";
import { useCompletion } from "@/lib/completion-notice";
import { useMemberCommand } from "./use-member-command";
import {
  writeRightAdjustment,
  readRightAdjustmentReceipt,
  readRightAdjustmentResult,
} from "./right-adjustment";
import type { ClientScope } from "../../lib/scoped-backend";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
export function RightAdjustmentEditor({
  scope,
  personId,
  personLabel,
  action,
  saleId,
  sourceLabel,
  available,
  endDate,
  timezone,
  sourceAvailable,
  onClose,
  onRefresh,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  personId: string;
  personLabel: string;
  action: "adjust" | "extend";
  saleId: string;
  sourceLabel: string;
  available: number;
  endDate: string;
  timezone: string;
  sourceAvailable: boolean;
  onClose: () => void;
  onRefresh: (result: RightAdjustmentResult, assertCurrent: () => void) => Promise<void>;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const [draft, setDraft] = useState<MemberDraft>(() => ({
      ...emptyMemberDraft(),
      endDate,
    })),
    [review, setReview] = useState<RightReview>(),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof MemberDraft, string>>>({});
  const mounted = useRef(true),
    command = useMemberCommand({
      write: writeRightAdjustment,
      readReceipt: readRightAdjustmentReceipt,
      readResult: readRightAdjustmentResult,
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
      const next = await previewRightAdjustment(scope, personId, saleId, action, draft);
      if (!mounted.current) return;
      if (next.affected.length || next.preview.preview.blockers.length) setReview(next);
      else void command.start(rightAdjustmentIntent(next));
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof z.ZodError) {
        const fields: Partial<Record<keyof MemberDraft, string>> = {};
        for (const issue of failure.issues) {
          const key = issue.path[0];
          if (key === "quantity" || key === "reason" || key === "endDate")
            fields[key] = t(($) => $.memberProfile.rightErrors[key]);
        }
        setErrors(fields);
      } else if (
        (failure instanceof BackendError && failure.code === "FORBIDDEN") ||
        !onAccessLost(failure)
      )
        setError(t(($) => $.memberProfile.rightReadError));
    } finally {
      if (mounted.current) setPreparing(false);
    }
  }
  useCompletion(
    command.state === "saved"
      ? action === "extend"
        ? t(($) => $.memberProfile.rightExtended)
        : t(($) => $.memberProfile.rightSaved)
      : undefined,
    onClose,
  );
  const stateMessage =
    command.state === "saved-unread"
      ? t(($) => $.memberProfile.rightUnread)
      : command.state === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : command.state === "pending"
          ? t(($) => $.finance.pending)
          : command.state === "stale"
            ? t(($) => $.memberProfile.rightStale)
            : command.state === "rejected"
              ? t(($) => $.memberProfile.rightRejected)
              : undefined;
  const quantity = /^[1-9]\d*$/.test(draft.quantity) ? Number(draft.quantity) : 0;
  const summary =
    action === "extend"
      ? {
          label: t(($) => $.memberProfile.fields.endDate),
          value: `${formatDisplayDay(endDate)} → ${formatDisplayDay(draft.endDate)}`,
        }
      : {
          label: t(($) => $.memberProfile.available),
          value: `${formatDisplayNumber(available)} → ${formatDisplayNumber(
            available + (draft.direction === "increase" ? quantity : -quantity),
          )}`,
        };
  const blocked = Boolean(review?.preview.preview.blockers.length);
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
      summary={(action === "extend" ? draft.endDate > endDate : quantity > 0) ? [summary] : []}
      affected={
        review && !blocked
          ? [
              summary,
              affectedReservations(
                t,
                review.affected.map((row) => ({
                  id: row.id,
                  label: displayDateTime({
                    timeZone: timezone,
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(row.startsAt)),
                })),
              ),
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
        if (review && sourceAvailable) void command.start(rightAdjustmentIntent(review));
        setReview(undefined);
      }}
      notice={
        <>
          {(error || stateMessage) && (
            <Alert variant={error ? "destructive" : "default"}>
              <AlertDescription>{error ?? stateMessage}</AlertDescription>
            </Alert>
          )}
          {review?.preview.preview.blockers.map((item, i) => (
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
