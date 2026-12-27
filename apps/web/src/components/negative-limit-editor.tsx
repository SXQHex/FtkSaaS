import { useDisplayDateTimeFormat } from "../lib/display-time-zone";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { BackendError } from "@/lib/backend";
import { MemberActionSheet, type MemberEffect } from "./member-action-sheet";
import { emptyMemberDraft, type MemberDraft } from "@/features/member-profile/member-draft";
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
import { Button } from "@ftksaas/ui/components/button";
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
    [accepted, setAccepted] = useState(false),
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
    if (!canReview || locked || command.state !== "ready") return;
    setPreparing(true);
    setErrors({});
    setError(undefined);
    try {
      if (draft.disciplineId !== discipline?.id)
        throw new Error("PROFILE_NEGATIVE_SOURCE_UNAVAILABLE");
      const next = await previewNegativeLimit(scope, personId, draft);
      if (mounted.current) {
        setReview(next);
        setAccepted(false);
      }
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
  const effects: MemberEffect[] = review
    ? [
        {
          id: "discipline",
          label: t(($) => $.memberProfile.fields.disciplineId),
          value: discipline?.name ?? "",
        },
        {
          id: "limit",
          label: t(($) => $.memberProfile.limitLabel),
          value: String(review.value.quantity),
          detail: t(($) => $.memberProfile.negativeBefore, {
            value: review.before.effective_limit ?? t(($) => $.memberProfile.unknown),
          }),
        },
        { id: "reason", label: t(($) => $.memberProfile.reason), value: review.value.reason },
        {
          id: "protection",
          label: t(($) => $.memberProfile.negativeProtection),
          value: String(review.affected.length),
          detail: t(($) => $.memberProfile.negativeProtectionHint),
        },
        ...review.affected.map((x) => ({
          id: x.id,
          label: t(($) => $.memberProfile.negativeProtectedReservation),
          value: displayDateTime("tr-TR", {
            timeZone: timezone,
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(x.startsAt)),
        })),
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
      stage={review ? "review" : "edit"}
      effects={effects}
      accepted={accepted}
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
        setAccepted(false);
        setReview(undefined);
      }}
      onClose={() => {
        if (!locked) onClose();
      }}
      onReview={
        canReview
          ? () => {
              void prepare();
            }
          : undefined
      }
      onBack={() => {
        if (!locked) {
          command.reset();
          setReview(undefined);
          setAccepted(false);
          setError(undefined);
        }
      }}
      onAccepted={setAccepted}
      onConfirm={
        review &&
        canReview &&
        accepted &&
        !review.preview.preview.blockers.length &&
        command.state === "ready"
          ? () => {
              void command.start(negativeLimitIntent(review));
            }
          : undefined
      }
      notice={
        <>
          {discipline && limit.isFetching && !limit.data && (
            <p role="status">{t(($) => $.memberProfile.negativeReading)}</p>
          )}
          {limit.isSuccess && limit.data.personal_override_enabled === false && (
            <Alert>
              <AlertDescription>{t(($) => $.memberProfile.personalLimitDisabled)}</AlertDescription>
            </Alert>
          )}
          {(limit.isError ||
            (limit.isSuccess && limit.data.personal_override_enabled === undefined)) && (
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.memberProfile.negativeReadError)}</AlertDescription>
              <Button
                variant="ghost"
                size="sm"
                isDisabled={limit.isFetching}
                onPress={() => {
                  void limit.refetch();
                }}
              >
                {t(($) => $.finance.retry)}
              </Button>
            </Alert>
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
          {preparing && <p role="status">{t(($) => $.memberProfile.negativeReading)}</p>}
          {["unknown", "pending", "saved-unread"].includes(command.state) && (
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
              {command.state === "unknown" && (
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
    />
  );
}
