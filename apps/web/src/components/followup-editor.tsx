import { useEffect, useRef, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { BackendError } from "@/lib/backend";
import type { ClientScope } from "@/lib/scoped-backend";
import { ScheduleTimeError } from "@/features/schedule/schedule-time";
import { useMemberCommand } from "@/features/member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { LeadCommandNotice } from "@/features/leads/lead-command-notice";
import {
  emptyLeadDraft,
  leadDraftSchema,
  followupDateDraft,
  type LeadActivityAction,
  type LeadDraft,
} from "@/features/leads/lead-draft";
import {
  leadActivityIntent,
  memberActivityIntent,
  readLeadReceipt,
  readLeadResult,
  writeLeadIntent,
} from "@/features/leads/leads-command";
import { readLeadDetail, readPersonFollowup } from "@/features/leads/leads-read";
import { FollowupPersonField, type FollowupPersonDirectory } from "./followup-person-field";
import { LeadSheet } from "./lead-sheet";

export interface MemberFollowupTarget {
  activityId?: string;
  personId: string;
  name: string;
  action: LeadActivityAction;
  note?: string;
}

type FollowupTarget = MemberFollowupTarget | { action: "add"; directory: FollowupPersonDirectory };

export function FollowupEditor({
  scope,
  target,
  timezone,
  onClose,
  onSaved,
  onLockChange,
}: {
  scope: ClientScope;
  target: FollowupTarget;
  timezone: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const directory = "directory" in target ? target.directory : undefined;
  const memberTarget = "personId" in target ? target : undefined;
  const actionRef = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [offsets, setOffsets] = useState<{ id: string; label: string }[]>([]);
  const activity = useQuery({
    queryKey: [
      "lead-person-followup-edit",
      scope,
      memberTarget?.personId,
      memberTarget?.activityId,
      target.action,
      timezone,
    ],
    queryFn: async (context) => {
      if (!memberTarget?.activityId) throw Error("LEAD_ACTIVITY_UNAVAILABLE");
      const row = await readPersonFollowup(
        scope,
        memberTarget.personId,
        memberTarget.activityId,
        context,
      );
      return {
        row,
        draft: {
          ...emptyLeadDraft,
          kind: target.action === "complete" ? ("outcome" as const) : ("followup" as const),
          note: row.values.note ?? "",
          ...(await followupDateDraft(
            row.values.due_at ?? null,
            timezone,
            target.action === "reschedule",
          )),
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
    note: memberTarget?.note ?? "",
  }));
  const initialDraft: LeadDraft = activity.data?.draft ?? defaults;
  const form = useForm({
    defaultValues: { draft: initialDraft, personKey: "" },
    validators: { onSubmit: z.object({ draft: leadDraftSchema, personKey: z.string() }) },
    onSubmit: async ({ value }) => {
      if (
        actionRef.current ||
        command.state !== "ready" ||
        readOnly ||
        !canSave ||
        value.personKey !== personKey
      )
        return;
      const { draft } = value;
      const required = z.string().trim().min(1);
      if (target.action === "add" && !required.safeParse(draft.note).success) {
        setErrors({ note: t(($) => $.leads.required) });
        return;
      }
      if (target.action === "complete" && !required.safeParse(draft.outcome).success) {
        setErrors({ outcome: t(($) => $.leads.required) });
        return;
      }
      actionRef.current = true;
      setPreparing(true);
      setErrors({});
      try {
        const memberId = memberTarget?.personId ?? selectedMember?.id;
        if (memberId) {
          await command.start(
            await memberActivityIntent(
              scope,
              memberId,
              draft,
              timezone,
              activity.data?.row,
              target.action,
            ),
          );
        } else if (lead.data && selectedCandidate) {
          await command.start(
            await leadActivityIntent(scope, lead.data, draft, timezone, undefined, "add"),
          );
        }
      } catch (error) {
        if (error instanceof ScheduleTimeError) {
          setOffsets(error.requests[0]?.choices ?? []);
          form.setFieldValue("draft.dueOffset", "");
          setErrors({
            due: t(($) =>
              error.message === "SCHEDULE_TIME_GAP" ? $.leads.timeGap : $.leads.timeAmbiguous,
            ),
          });
        } else if (
          error instanceof BackendError &&
          error.code === "VERSION_CONFLICT" &&
          selectedCandidate
        ) {
          await lead.refetch();
          setErrors({ summary: t(($) => $.leads.sourceChanged) });
        } else if (error instanceof Error && error.message === "LEAD_RESCHEDULE_UNCHANGED") {
          setErrors({ due: t(($) => $.leads.followupDateChanged) });
        } else if (error instanceof Error && error.message === "LEAD_FUTURE_REQUIRED") {
          setErrors({ due: t(($) => $.leads.followupRequiresFuture) });
        } else {
          setErrors({ summary: t(($) => $.leads.validationFailed) });
        }
        form.setFieldValue("draft.reviewed", false);
      } finally {
        actionRef.current = false;
        setPreparing(false);
      }
    },
  });
  const { draft, personKey } = useStore(form.store, (state) => state.values);
  const selectedCandidate =
    directory && !directory.candidates.failed
      ? directory.candidates.rows.find(({ id }) => id === personKey)
      : undefined;
  const selectedMember =
    directory?.members && !directory.members.failed
      ? directory.members.rows.find(({ id }) => `member:${id}` === personKey)
      : undefined;
  useEffect(() => {
    if (!directory || personKey || directory.candidates.pending || directory.members?.pending)
      return;
    const candidate = directory.candidates.rows[0];
    const member = directory.members?.rows[0];
    if (candidate && !directory.candidates.failed) {
      form.setFieldValue("personKey", candidate.id);
    } else if (member && !directory.members?.failed) {
      form.setFieldValue("personKey", `member:${member.id}`);
    }
  }, [directory, form, personKey]);
  const lead = useQuery({
    queryKey: ["lead-followup-person", scope, selectedCandidate?.id, selectedCandidate?.personId],
    queryFn: async (context) => {
      if (!selectedCandidate) throw new Error("LEAD_DETAIL_UNAVAILABLE");
      const current = await readLeadDetail(
        scope,
        selectedCandidate.personId,
        selectedCandidate.id,
        context,
      );
      if (current.state !== "open") throw new Error("LEAD_DETAIL_UNAVAILABLE");
      return current;
    },
    enabled: Boolean(selectedCandidate),
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const canSave = Boolean(
    memberTarget ||
    (selectedMember && !directory?.members?.pending) ||
    (selectedCandidate && !directory?.candidates.pending && lead.isSuccess && !lead.isFetching),
  );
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
  useCompletion(
    command.state === "saved" ? t(($) => $.leads.completed.followup[target.action]) : undefined,
    onClose,
  );
  function reload() {
    if (target.action === "add") {
      command.reset();
      return;
    }
    void activity.refetch().then((result) => {
      if (result.isSuccess) {
        form.reset({ draft: result.data.draft, personKey: "" });
        setErrors({});
        command.reset();
      }
    });
  }
  return (
    <LeadSheet
      mode="activity"
      activityAction={target.action}
      followupDue={activity.data?.row.values.due_at}
      candidateFollowupDue={
        lead.isSuccess && !directory?.candidates.pending ? selectedCandidate?.due : undefined
      }
      followupOwner={lead.isSuccess ? selectedCandidate?.owner : undefined}
      timeZone={timezone}
      name={memberTarget?.name}
      personPicker={
        directory && (
          <FollowupPersonField
            directory={directory}
            value={selectedCandidate || selectedMember ? personKey : ""}
            disabled={locked || command.state !== "ready"}
            onSelect={(value) => {
              form.setFieldValue("personKey", value);
              form.setFieldValue("draft.reviewed", false);
              setErrors({});
            }}
          />
        )
      }
      draft={draft}
      onDraft={(value) => {
        if (locked || readOnly || command.state !== "ready") return;
        if (draft.due !== value.due) setOffsets([]);
        form.setFieldValue("draft", value);
        setErrors({});
      }}
      stages={[]}
      tags={[]}
      owners={[]}
      products={[]}
      sessions={[]}
      offers={[]}
      disabled={locked}
      pending={preparing || command.busy}
      readOnly={!command.busy && (readOnly || command.state !== "ready")}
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
      onSubmit={canSave ? () => void form.handleSubmit() : undefined}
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
          {selectedCandidate && lead.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.leads.followupReadFailed)}
                <Button
                  variant="outline-subtle"
                  size="sm"
                  onPress={() => void lead.refetch()}
                  isDisabled={lead.isFetching || locked}
                >
                  {t(($) => $.auth.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {(activity.isFetching || lead.isFetching) && (
            <p role="status">{t(($) => $.leads.loading)}</p>
          )}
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
