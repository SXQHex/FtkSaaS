import { useEffect, useRef, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { getTemporal } from "@/lib/temporal";
import { BackendError } from "@/lib/backend";
import type { ClientScope } from "@/lib/scoped-backend";
import { ScheduleTimeError } from "@/features/schedule/schedule-time";
import { useMemberCommand } from "@/features/member-profile/use-member-command";
import { LeadCommandNotice } from "@/features/leads/lead-command-notice";
import {
  emptyLeadDraft,
  leadDraftSchema,
  type LeadActivityAction,
  type LeadDraft,
} from "@/features/leads/lead-draft";
import {
  memberActivityIntent,
  readLeadReceipt,
  readLeadResult,
  writeLeadIntent,
} from "@/features/leads/leads-command";
import { readPersonFollowup } from "@/features/leads/leads-read";
import { LeadSheet } from "./lead-sheet";

export interface MemberFollowupTarget {
  activityId?: string;
  personId: string;
  name: string;
  action: LeadActivityAction;
  note?: string;
}

export function MemberFollowupEditor({
  scope,
  target,
  timezone,
  onClose,
  onSaved,
  onLockChange,
}: {
  scope: ClientScope;
  target: MemberFollowupTarget;
  timezone: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const actionRef = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [offsets, setOffsets] = useState<{ id: string; label: string }[]>([]);
  const activity = useQuery({
    queryKey: [
      "lead-person-followup-edit",
      scope,
      target.personId,
      target.activityId,
      target.action,
      timezone,
    ],
    queryFn: async (context) => {
      if (!target.activityId) throw Error("LEAD_ACTIVITY_UNAVAILABLE");
      const row = await readPersonFollowup(scope, target.personId, target.activityId, context);
      const T = await getTemporal();
      const due = row.values.due_at
        ? T.Instant.from(row.values.due_at).toZonedDateTimeISO(timezone)
        : null;
      return {
        row,
        draft: {
          ...emptyLeadDraft,
          kind: target.action === "complete" ? ("outcome" as const) : ("followup" as const),
          note: row.values.note ?? "",
          due: due?.toPlainDateTime().toString({ smallestUnit: "minute" }) ?? "",
          dueOffset: due?.offset ?? "",
        },
      };
    },
    enabled: target.action !== "add",
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    retry: false,
  });
  const command = useMemberCommand({
    write: writeLeadIntent,
    readReceipt: readLeadReceipt,
    readResult: readLeadResult,
    onRefresh: onSaved,
    onAccessLost: (error) => {
      const lost =
        error instanceof BackendError
          ? ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)
          : error instanceof Error && ["ACCOUNT_CHANGED", "AUTH_REQUIRED"].includes(error.message);
      if (lost) void router.invalidate();
      return lost;
    },
  });
  const [defaults] = useState(() => ({
    ...emptyLeadDraft,
    kind: "followup" as const,
    note: target.note ?? "",
  }));
  const initialDraft: LeadDraft = activity.data?.draft ?? defaults;
  const form = useForm({
    defaultValues: initialDraft,
    validators: { onSubmit: leadDraftSchema },
    onSubmit: async ({ value }) => {
      if (actionRef.current || command.state !== "ready" || readOnly) return;
      const required = z.string().trim().min(1);
      if (target.action === "add" && !required.safeParse(value.note).success) {
        setErrors({ note: t(($) => $.leads.required) });
        return;
      }
      if (target.action === "complete" && !required.safeParse(value.outcome).success) {
        setErrors({ outcome: t(($) => $.leads.required) });
        return;
      }
      actionRef.current = true;
      setPreparing(true);
      setErrors({});
      try {
        await command.start(
          await memberActivityIntent(
            scope,
            target.personId,
            value,
            timezone,
            activity.data?.row,
            target.action,
          ),
        );
      } catch (error) {
        if (error instanceof ScheduleTimeError) {
          setOffsets(error.requests[0]?.choices ?? []);
          form.setFieldValue("dueOffset", "");
          setErrors({
            due: t(($) =>
              error.message === "SCHEDULE_TIME_GAP" ? $.leads.timeGap : $.leads.timeAmbiguous,
            ),
          });
        } else if (error instanceof Error && error.message === "LEAD_RESCHEDULE_UNCHANGED") {
          setErrors({ due: t(($) => $.leads.followupDateChanged) });
        } else if (error instanceof Error && error.message === "LEAD_FUTURE_REQUIRED") {
          setErrors({ due: t(($) => $.leads.followupRequiresFuture) });
        } else {
          setErrors({ summary: t(($) => $.leads.validationFailed) });
        }
        form.setFieldValue("reviewed", false);
      } finally {
        actionRef.current = false;
        setPreparing(false);
      }
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  const readOnly =
    target.action !== "add" &&
    (!activity.isFetchedAfterMount || activity.isError || !activity.data);
  const locked = preparing || command.locked;
  useBlocker({
    shouldBlockFn: () => actionRef.current,
    enableBeforeUnload: preparing,
    disabled: !preparing,
  });
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  function reload() {
    if (target.action === "add") {
      command.reset();
      return;
    }
    void activity.refetch().then((result) => {
      if (result.isSuccess) {
        form.reset(result.data.draft);
        setErrors({});
        command.reset();
      }
    });
  }
  return (
    <LeadSheet
      mode="activity"
      activityAction={target.action}
      name={target.name}
      draft={draft}
      onDraft={(value) => {
        if (locked || readOnly || command.state !== "ready") return;
        if (draft.due !== value.due) setOffsets([]);
        form.setFieldValue("note", value.note);
        form.setFieldValue("due", value.due);
        form.setFieldValue("dueOffset", value.dueOffset);
        form.setFieldValue("outcome", value.outcome);
        form.setFieldValue("reviewed", value.reviewed);
        setErrors({});
      }}
      stages={[]}
      tags={[]}
      owners={[]}
      products={[]}
      sessions={[]}
      offers={[]}
      disabled={locked}
      readOnly={readOnly || command.state !== "ready"}
      offsets={offsets}
      errors={errors}
      submitLabel={t(($) =>
        target.action === "add"
          ? $.leads.saveFollowup
          : target.action === "complete"
            ? $.leads.completeFollowup
            : $.leads.postponeFollowup,
      )}
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
      recovery={
        <>
          {activity.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.leads.followupReadFailed)}
                <Button
                  variant="outline-subtle"
                  size="sm"
                  onPress={reload}
                  isDisabled={activity.isFetching}
                >
                  {t(($) => $.auth.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {activity.isFetching && <p role="status">{t(($) => $.leads.loading)}</p>}
          {errors.summary && (
            <Alert variant="destructive">
              <AlertDescription>{errors.summary}</AlertDescription>
            </Alert>
          )}
          <LeadCommandNotice command={command} onReload={reload} />
        </>
      }
    />
  );
}
