import { CommandRecovery } from "@/features/member-profile/command-recovery";
import { useDisplayDateTimeFormat } from "../lib/display-time-zone";
import { formatDisplayNumber } from "../lib/display-number";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { BackendError } from "@/lib/backend";
import { MemberActionSheet } from "./member-action-sheet";
import {
  affectedReservations,
  emptyMemberDraft,
  type MemberDraft,
} from "@/features/member-profile/member-draft";
import {
  previewNegativeLimit,
  negativeLimitIntent,
  negativeLimitQuery,
  type NegativeLimitReview,
  type NegativeLimitResult,
} from "@/features/member-profile/negative-limit";
import { useCompletion } from "@/lib/completion-notice";
import { useMemberCommand } from "@/features/member-profile/use-member-command";
import {
  writeNegativeLimit,
  readNegativeLimitReceipt,
  readNegativeLimitResult,
} from "@/features/member-profile/negative-limit";
import type { ClientScope } from "@/lib/scoped-backend";
import { ReadRetryButton } from "./read-retry-button";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
export function NegativeLimitEditor({
  scope,
  personId,
  personLabel,
  disciplines,
  initialDisciplineId,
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
  disciplines: { id: string; name: string }[];
  initialDisciplineId?: string;
  timezone: string;
  sourceAvailable: boolean;
  onClose: () => void;
  onRefresh: (result: NegativeLimitResult, assertCurrent: () => void) => Promise<void>;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const [input, setInput] = useState<Omit<MemberDraft, "quantity"> & { quantity?: string }>(() => ({
      ...emptyMemberDraft(),
      disciplineId: initialDisciplineId ?? "",
      quantity: undefined,
    })),
    [review, setReview] = useState<NegativeLimitReview>(),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [errors, setErrors] = useState<Partial<Record<keyof MemberDraft, string>>>({});
  const discipline = disciplines.find((row) => row.id === input.disciplineId);
  const limit = useQuery({
    ...negativeLimitQuery(scope, personId, discipline?.id),
    enabled: !!discipline && sourceAvailable,
  });
  const initialLimit = limit.data?.override ?? limit.data?.effective_limit;
  const draft = {
    ...input,
    quantity: input.quantity ?? (initialLimit == null ? "" : String(initialLimit)),
  };
  const canReview =
    sourceAvailable &&
    limit.isSuccess &&
    !limit.isFetching &&
    limit.data.personal_override_enabled === true;
  const mounted = useRef(true),
    command = useMemberCommand({
      write: writeNegativeLimit,
      readReceipt: readNegativeLimitReceipt,
      readResult: readNegativeLimitResult,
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
  useEffect(() => {
    if (limit.error) onAccessLost(limit.error);
  }, [limit.error, onAccessLost]);
  async function prepare() {
    if (!canReview || locked || !["ready", "stale", "rejected"].includes(command.state)) return;
    command.reset();
    setReview(undefined);
    setPreparing(true);
    setErrors({});
    setError(undefined);
    try {
      if (draft.disciplineId !== discipline?.id)
        throw new Error("PROFILE_NEGATIVE_SOURCE_UNAVAILABLE");
      const next = await previewNegativeLimit(scope, personId, draft);
      if (!mounted.current) return;
      if (next.affected.length || next.preview.preview.blockers.length) setReview(next);
      else void command.start(negativeLimitIntent(next));
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof z.ZodError) {
        const fields: Partial<Record<keyof MemberDraft, string>> = {};
        for (const issue of failure.issues) {
          const key = issue.path[0];
          if (key === "quantity" || key === "reason" || key === "disciplineId")
            fields[key] = t(($) => $.memberProfile.negativeErrors[key]);
        }
        setErrors(fields);
      } else if (
        (failure instanceof BackendError && failure.code === "FORBIDDEN") ||
        !onAccessLost(failure)
      )
        setError(
          t(($) =>
            failure instanceof Error && failure.message === "PERSONAL_LIMIT_DISABLED"
              ? $.memberProfile.personalLimitDisabled
              : $.memberProfile.negativeReadError,
          ),
        );
    } finally {
      if (mounted.current) setPreparing(false);
    }
  }
  useCompletion(
    command.state === "saved" ? t(($) => $.memberProfile.negativeSaved) : undefined,
    onClose,
  );
  const stateMessage =
    command.state === "saved-unread"
      ? t(($) => $.memberProfile.negativeUnread)
      : command.state === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : command.state === "pending"
          ? t(($) => $.finance.pending)
          : command.state === "stale"
            ? t(($) => $.memberProfile.negativeStale)
            : command.state === "rejected"
              ? t(($) => $.memberProfile.negativeRejected)
              : undefined;
  const summary =
    limit.data && /^\d+$/.test(draft.quantity)
      ? [
          {
            label: t(($) => $.memberProfile.negative),
            value: `${limit.data.effective_limit == null ? t(($) => $.memberProfile.unknown) : formatDisplayNumber(limit.data.effective_limit)} → ${formatDisplayNumber(Number(draft.quantity))}`,
          },
        ]
      : [];
  return (
    <MemberActionSheet
      action="negative"
      personLabel={personLabel}
      sourceLabel={discipline?.name ?? ""}
      draft={draft}
      products={[]}
      disciplines={disciplines}
      reservations={[]}
      inventoryAvailable={true}
      summary={summary}
      affected={
        review && !review.preview.preview.blockers.length
          ? [
              ...summary,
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
      showDiscipline={!initialDisciplineId}
      readOnly={command.state === "saved" || command.unavailable}
      onDraft={(value) => {
        setInput({
          ...value,
          quantity:
            value.disciplineId !== draft.disciplineId
              ? undefined
              : value.quantity === draft.quantity
                ? input.quantity
                : value.quantity,
        });
        setErrors({});
        setReview(undefined);
      }}
      onClose={() => {
        if (!locked) onClose();
      }}
      onSubmit={
        canReview
          ? () => {
              void prepare();
            }
          : undefined
      }
      onDismiss={() => setReview(undefined)}
      onConfirm={() => {
        if (review && canReview) void command.start(negativeLimitIntent(review));
        setReview(undefined);
      }}
      notice={
        <>
          {discipline && limit.isFetching && !limit.data && <Skeleton className="h-9 w-full" />}
          {limit.isSuccess && limit.data.personal_override_enabled === false && (
            <Alert>
              <AlertDescription>{t(($) => $.memberProfile.personalLimitDisabled)}</AlertDescription>
            </Alert>
          )}
          {(limit.isError ||
            (limit.isSuccess && limit.data.personal_override_enabled === undefined)) && (
            <p className="flex items-center gap-1 text-sm">
              {t(($) => $.memberProfile.negativeReadError)}
              <ReadRetryButton
                isDisabled={limit.isFetching}
                onPress={() => {
                  void limit.refetch();
                }}
              />
            </p>
          )}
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
