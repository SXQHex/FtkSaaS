import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { invalidatePeoplePages } from "../people/people-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import type { ClientScope } from "../../lib/scoped-backend";
import type { CrmPipelineConfiguration, PersonSummary } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { readPerson } from "../people/people";
import { ScheduleTimeError } from "../schedule/schedule-time";
import { PreparationPicker } from "../settings/preparation-picker";
import { LeadTrialEditor } from "./lead-trial-editor";
import { LeadSheet } from "@/components/lead-sheet";
import { LeadPersonPicker } from "./lead-person-picker";
import { LeadCommandNotice } from "./lead-command-notice";
import { LeadActivitiesView } from "@/components/lead-lists";
import { LeadsPagination } from "@/components/leads-view";
import { readLeadDetail, readLeadActivities, type LeadDetail } from "./leads-read";
import {
  leadDraft,
  personIntent,
  leadSaveIntent,
  leadActivityIntent,
  leadConvertIntent,
  writeLeadIntent,
  readLeadReceipt,
  readLeadResult,
} from "./leads-command";
import {
  leadDraftSchema,
  followupDateDraft,
  type LeadAccess,
  type LeadActivityAction,
  type LeadMode,
  type LeadDraft,
} from "./lead-draft";
import { Field, FieldGroup, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button } from "@ftksaas/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
export interface LeadTarget {
  id: string;
  personId: string;
  name: string;
  mode?: LeadMode;
  stage?: string;
  activityId?: string;
  activityAction?: Exclude<LeadActivityAction, "add">;
}
export function LeadEditor({
  scope,
  target,
  catalog,
  advanced = true,
  owners = [],
  access,
  assigneeName,
  assignmentWritable = false,
  timezone,
  onClose,
  onSaved,
  onLockChange,
}: {
  scope: ClientScope;
  target: LeadTarget | null;
  catalog?: CrmPipelineConfiguration;
  advanced?: boolean;
  owners?: { id: string; name: string }[];
  access: LeadAccess;
  assigneeName: (personId: string) => string | undefined;
  assignmentWritable?: boolean;
  timezone: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: [
      "lead-detail",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      target?.id,
      target?.activityId,
      target?.activityAction,
      timezone,
    ],
    queryFn: async (context) => {
      const lead = await readLeadDetail(scope, target!.personId, target!.id, context);
      const page = target?.activityId
        ? await readLeadActivities(scope, lead.id, undefined, target.activityId, context)
        : undefined;
      if (page && (page.items.length !== 1 || page.items[0]?.id !== target?.activityId))
        throw new Error("ACTIVITY_SOURCE_UNAVAILABLE");
      const activity = page?.items[0];
      return {
        lead,
        activity,
        draft: activity
          ? await activityDraft(lead, activity, timezone, target?.activityAction)
          : undefined,
      };
    },
    enabled: Boolean(target),
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  if (target && (!detail.isFetchedAfterMount || !detail.data))
    return (
      <LeadSheet
        mode={target.mode ?? "edit"}
        activityAction={target.activityAction}
        advanced={advanced}
        name={target.name}
        draft={leadDraft()}
        stages={catalog?.stages ?? []}
        tags={[]}
        owners={[]}
        products={[]}
        sessions={[]}
        offers={[]}
        readOnly
        onClose={onClose}
        recovery={
          detail.isPending || detail.isFetching ? (
            <Skeleton className="h-40" />
          ) : (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.leads.readFailed)}{" "}
                <Button variant="outline" onPress={() => void detail.refetch()}>
                  {t(($) => $.auth.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )
        }
      />
    );
  return (
    <LeadEditorForm
      scope={scope}
      initial={target ? detail.data?.lead : undefined}
      initialActivity={target ? detail.data?.activity : undefined}
      initialDraft={target ? detail.data?.draft : undefined}
      readError={detail.isError}
      onReadRetry={
        target
          ? async () => {
              const result = await detail.refetch({ throwOnError: true });
              if (!result.data) throw new Error("LEAD_DETAIL_UNAVAILABLE");
              return result.data.lead;
            }
          : undefined
      }
      target={target}
      catalog={catalog}
      advanced={advanced}
      owners={owners}
      access={access}
      assigneeName={assigneeName}
      assignmentWritable={assignmentWritable}
      timezone={timezone}
      onClose={onClose}
      onSaved={onSaved}
      onLockChange={onLockChange}
    />
  );
}
function LeadEditorForm({
  scope,
  initial,
  initialActivity,
  initialDraft,
  target,
  catalog,
  advanced,
  owners,
  access,
  assigneeName,
  assignmentWritable,
  timezone,
  onClose,
  onSaved,
  onLockChange,
  readError,
  onReadRetry,
}: {
  readError: boolean;
  onReadRetry?: () => Promise<LeadDetail>;
  scope: ClientScope;
  initial?: LeadDetail;
  initialActivity?: Awaited<ReturnType<typeof readLeadActivities>>["items"][number];
  initialDraft?: LeadDraft;
  target: LeadTarget | null;
  catalog?: CrmPipelineConfiguration;
  advanced: boolean;
  owners: { id: string; name: string }[];
  access: LeadAccess;
  assigneeName: (personId: string) => string | undefined;
  assignmentWritable: boolean;
  timezone: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter();
  const [before, setBefore] = useState(initial),
    [mode, setMode] = useState<LeadMode>(target?.mode ?? "edit");
  const [defaults] = useState(() => ({
    draft: {
      ...(initialDraft ?? leadDraft(initial)),
      ...(target?.stage ? { stageKey: target.stage, lossReason: "" } : {}),
      ...(target?.activityAction === "complete" ? { kind: "outcome" as const, outcome: "" } : {}),
    },
    person: { name: "", email: "", phone: "" },
  }));
  const form = useForm({
    defaultValues: defaults,
    validators: {
      onSubmit: z.object({
        draft: leadDraftSchema,
        person: z.object({ name: z.string(), email: z.string(), phone: z.string() }),
      }),
    },
    onSubmit: ({ value }) => submit(value.draft, value.person),
  });
  const { draft, person: personDraft } = useStore(form.store, (state) => state.values);
  const [selected, setSelected] = useState<PersonSummary | null>(null),
    [personKind, setPersonKind] = useState(access.canCreatePerson ? "new" : "existing"),
    [personCreated, setPersonCreated] = useState(false);
  const [preparing, setPreparing] = useState(false),
    [error, setError] = useState(""),
    [errors, setErrors] = useState<Partial<Record<string, string>>>({}),
    [offsets, setOffsets] = useState<{ id: string; label: string }[]>([]),
    [activityCursor, setActivityCursor] = useState<string>();
  const [activity, setActivity] = useState<
    Awaited<ReturnType<typeof readLeadActivities>>["items"][number] | undefined
  >(initialActivity);
  const actionRef = useRef(false),
    errorRef = useRef<HTMLDivElement>(null);
  const activityAction = target?.activityAction;
  const unavailableFollowup = Boolean(activityAction && activity?.values.kind !== "followup");
  const history = useQuery({
    queryKey: [
      "lead-activities",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      before?.id,
      activityCursor,
    ],
    queryFn: (context) => readLeadActivities(scope, before!.id, activityCursor, undefined, context),
    enabled: Boolean(before),
    retry: false,
  });
  const queries = useQueryClient();
  const command = useMemberCommand({
    write: writeLeadIntent,
    readReceipt: readLeadReceipt,
    readResult: readLeadResult,
    onRefresh: async (result) => {
      if (result.kind === "person") {
        setSelected(result.person);
        setPersonCreated(true);
        return;
      }
      if (result.kind === "lead") {
        if (result.converted) await invalidatePeoplePages(queries, scope);
        setBefore(result.detail);
        form.setFieldValue("draft", leadDraft(result.detail));
      }
      if (result.kind === "activity" && before) {
        const current = await readLeadDetail(scope, before.personId, before.id);
        setBefore(current);
        await history.refetch({ throwOnError: true });
      }
      await onSaved();
    },
    onAccessLost: (error) => {
      const lost =
        (error instanceof Error && ["ACCOUNT_CHANGED", "AUTH_REQUIRED"].includes(error.message)) ||
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code));
      if (lost) void router.invalidate();
      return lost;
    },
  });
  const locked = preparing || command.locked;
  useBlocker({
    shouldBlockFn: () => actionRef.current,
    enableBeforeUnload: preparing,
    disabled: !preparing,
  });
  async function reload() {
    if (locked) return;
    setPreparing(true);
    try {
      if (before) {
        const current = onReadRetry
          ? await onReadRetry()
          : await readLeadDetail(scope, before.personId, before.id);
        setBefore(current);
        if (mode === "activity" && activity) {
          const page = await readLeadActivities(scope, current.id, undefined, activity.id);
          if (page.items.length !== 1) throw new Error("ACTIVITY_SOURCE_UNAVAILABLE");
          await applyActivity(page.items[0], current);
        } else {
          form.setFieldValue("draft", leadDraft(current));
        }
        await onSaved();
      } else if (selected) setSelected(await readPerson(scope, selected.id));
      command.reset();
      setError("");
      setErrors({});
    } catch {
      invalid(t(($) => $.leads.readFailed));
    } finally {
      setPreparing(false);
    }
  }
  const claiming = useRef(false);
  async function claim() {
    if (!before || !claimable || locked || command.state !== "ready" || actionRef.current) return;
    actionRef.current = true;
    setPreparing(true);
    setError("");
    try {
      const intent = await leadSaveIntent(
        scope,
        before.personId,
        leadDraft(before),
        catalog,
        before,
        false,
        access.claimant,
      );
      claiming.current = true;
      await command.start(intent);
    } catch (error) {
      if (error instanceof BackendError && error.code === "VERSION_CONFLICT") await claimLost();
      else invalid(t(($) => $.leads.validationFailed));
    } finally {
      actionRef.current = false;
      setPreparing(false);
    }
  }
  // Someone else saved first: show the current assignee instead of a retry.
  const claimLost = async () => {
    claiming.current = false;
    await reload();
    setError(t(($) => $.leads.claimLost));
  };
  const reportClaimLost = useEffectEvent(() => {
    if (claiming.current && !command.unavailable) void claimLost();
  });
  useEffect(() => {
    if (command.state === "stale" || command.state === "rejected") reportClaimLost();
  }, [command.state]);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  const personSaved = personCreated && !before;
  const completion = personSaved
    ? t(($) => $.leads.completed.person)
    : mode === "activity"
      ? t(($) =>
          activityAction
            ? $.leads.completed.followup[activityAction]
            : draft.kind === "followup" && !activity
              ? $.leads.completed.followup.add
              : $.leads.completed.activity,
        )
      : mode === "convert"
        ? t(($) => $.leads.completed.converted)
        : target
          ? t(($) => $.leads.completed.updated)
          : t(($) => $.leads.completed.created, { name: selected?.display_name ?? "" });
  useCompletion(
    command.state === "saved" ? completion : undefined,
    personSaved ? command.reset : onClose,
  );
  const assignee = before?.values.assigned_to;
  const canWork = !before || access.canWork(assignee);
  const claimable = Boolean(
    before && before.state === "open" && access.claimant && !assignee && canWork,
  );
  const canSubmit =
    command.state === "ready" &&
    canWork &&
    (assignmentWritable || draft.assignedTo === (before?.values.assigned_to ?? "")) &&
    !readError &&
    !command.unavailable &&
    !unavailableFollowup &&
    !(mode === "offer" || mode === "confirm") &&
    (!before || before.state === "open");
  function invalid(message: string) {
    setError(message);
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLElement>('#lead-form [aria-invalid="true"]');
      (input ?? errorRef.current)?.focus();
    });
  }
  async function submit(draft: LeadDraft, personDraft: typeof defaults.person) {
    if (actionRef.current || !canSubmit) return;
    actionRef.current = true;
    setPreparing(true);
    setError("");
    setErrors({});
    try {
      if (mode === "edit" && !before && !selected) {
        if (personKind === "existing") {
          invalid(t(($) => $.leads.personRequired));
          return;
        }
        await command.start(personIntent(scope, personDraft));
        return;
      }
      const personId = before?.personId ?? selected?.id;
      if (!personId) {
        invalid(t(($) => $.leads.personRequired));
        return;
      }
      if (mode === "edit" || mode === "stage") {
        if (mode === "stage" && !draft.reviewed) throw new Error("LEAD_REVIEW_REQUIRED");
        if (mode === "stage" && !draft.stageKey) throw new Error("LEAD_STAGE_REQUIRED");
        if (!before) await readPerson(scope, personId);
        await command.start(
          await leadSaveIntent(
            scope,
            personId,
            draft,
            catalog,
            before,
            assignmentWritable,
            access.claimant,
          ),
        );
      } else if (mode === "activity" && before) {
        if (
          activityAction === "complete" &&
          !z.string().trim().min(1).safeParse(draft.outcome).success
        ) {
          setErrors({ outcome: t(($) => $.leads.required) });
          invalid(t(($) => $.leads.validationFailed));
          return;
        }
        await command.start(
          await leadActivityIntent(scope, before, draft, timezone, activity, activityAction),
        );
      } else if (mode === "convert" && before)
        await command.start(await leadConvertIntent(scope, before, draft.reviewed));
    } catch (error) {
      if (error instanceof ScheduleTimeError) {
        setOffsets(error.requests[0]?.choices ?? []);
        form.setFieldValue("draft", (value) => ({ ...value, dueOffset: "", reviewed: false }));
        setErrors({
          due: t(($) =>
            error.message === "SCHEDULE_TIME_GAP" ? $.leads.timeGap : $.leads.timeAmbiguous,
          ),
        });
      } else if (error instanceof Error && error.message === "LEAD_RESCHEDULE_UNCHANGED") {
        setErrors({ due: t(($) => $.leads.followupDateChanged) });
        invalid(t(($) => $.leads.validationFailed));
        return;
      } else if (
        error instanceof Error &&
        error.message === "LEAD_FUTURE_REQUIRED" &&
        activityAction
      ) {
        setErrors({ due: t(($) => $.leads.followupRequiresFuture) });
        invalid(t(($) => $.leads.validationFailed));
        return;
      } else if (error instanceof z.ZodError) {
        const fields: Record<string, string> = {};
        for (const issue of error.issues) {
          const key = String(issue.path[0] ?? "interest");
          fields[key] = t(($) =>
            key === "email"
              ? $.auth.invalidEmail
              : key === "phone"
                ? $.profile.phoneInvalid
                : key === "lossReason"
                  ? $.leads.lossRequired
                  : $.leads.required,
          );
        }
        setErrors(fields);
      } else if (error instanceof BackendError && error.code === "VERSION_CONFLICT") {
        form.setFieldValue("draft", (value) => ({ ...value, reviewed: false }));
        invalid(t(($) => $.leads.sourceChanged));
        return;
      }
      invalid(t(($) => $.leads.validationFailed));
    } finally {
      actionRef.current = false;
      setPreparing(false);
    }
  }
  async function applyActivity(
    row: Awaited<ReturnType<typeof readLeadActivities>>["items"][number],
    source: LeadDetail,
  ) {
    if (!row.values.kind) throw new Error("ACTIVITY_SOURCE_UNAVAILABLE");
    setActivity(row);
    setMode("activity");
    setError("");
    setErrors({});
    const draft = await activityDraft(source, row, timezone, activityAction);
    form.setFieldValue(
      "draft",
      activityAction === "complete" ? { ...draft, kind: "outcome", outcome: "" } : draft,
    );
  }
  async function editActivity(id: string) {
    if (locked || command.state !== "ready") return;
    const row = history.data?.items.find((item) => item.id === id);
    if (!row || !before || !row.values.kind) return;
    setPreparing(true);
    try {
      await applyActivity(row, before);
    } catch {
      invalid(t(($) => $.leads.readFailed));
    } finally {
      setPreparing(false);
    }
  }
  const personFields = (
    <div className="flex flex-col gap-3">
      {!personCreated && access.canCreatePerson && (
        <ToggleGroup
          aria-label={t(($) => $.leads.personMode)}
          variant="outline"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={new Set([personKind])}
          isDisabled={locked || command.state !== "ready"}
          onSelectionChange={(keys) => {
            const next = [...keys][0];
            if (typeof next === "string") {
              setPersonKind(next);
              setSelected(null);
            }
          }}
        >
          <ToggleGroupItem id="new">{t(($) => $.leads.newPerson)}</ToggleGroupItem>
          <ToggleGroupItem id="existing">{t(($) => $.leads.existingPerson)}</ToggleGroupItem>
        </ToggleGroup>
      )}
      {selected ? (
        <Alert>
          <AlertDescription>
            {selected.display_name} ·{" "}
            {personCreated ? t(($) => $.leads.personCreated) : t(($) => $.leads.personSelected)}
          </AlertDescription>
        </Alert>
      ) : personKind === "existing" ? (
        <LeadPersonPicker
          scope={scope}
          selected={selected}
          onSelect={setSelected}
          disabled={locked || command.state !== "ready"}
        />
      ) : (
        <FieldGroup className="grid grid-cols-2 gap-x-4 gap-y-3">
          {(["name", "email", "phone"] as const).map((key) => (
            <Field
              key={key}
              className={key === "name" ? "col-span-full gap-1" : "min-w-0 gap-1"}
              data-invalid={Boolean(errors[key])}
            >
              <FieldLabel htmlFor={`lead-person-${key}`}>
                {t(($) =>
                  key === "name"
                    ? $.people.fullName
                    : key === "email"
                      ? $.auth.email
                      : $.profile.contactPhone,
                )}
              </FieldLabel>
              <Input
                id={`lead-person-${key}`}
                className="rounded-lg border-(--control-outline-border)"
                name={key}
                autoComplete={key === "name" ? "name" : key === "email" ? "email" : "tel"}
                type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
                required={key === "name"}
                value={personDraft[key]}
                disabled={locked || command.state !== "ready"}
                aria-invalid={Boolean(errors[key])}
                aria-describedby={`lead-person-${key}-error`}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  form.setFieldValue("person", (previous) => ({ ...previous, [key]: value }));
                  setErrors({ ...errors, [key]: undefined });
                }}
              />
              <FieldError id={`lead-person-${key}-error`}>{errors[key]}</FieldError>
            </Field>
          ))}
        </FieldGroup>
      )}
    </div>
  );
  const historyRows = (history.isError ? [] : (history.data?.items ?? [])).map((row) => ({
    id: row.id,
    name: target?.name ?? selected?.display_name ?? "",
    kind: t(($) => $.leads.activityKinds[row.values.kind ?? "contact"]),
    note: row.values.note ?? null,
    due: row.values.due_at
      ? displayDateTime("tr-TR", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: timezone,
        }).format(new Date(row.values.due_at))
      : null,
    outcome: row.values.outcome ?? null,
    owner: before?.values.assigned_to ? t(($) => $.leads.assignmentPreserved) : null,
  }));
  if (before && (mode === "offer" || mode === "confirm"))
    return (
      <LeadTrialEditor
        key={`${before.id}:${mode}`}
        scope={scope}
        lead={before}
        mode={mode}
        name={target?.name}
        timezone={timezone}
        onClose={onClose}
        onSaved={onSaved}
        onLockChange={onLockChange}
      />
    );
  return (
    <LeadSheet
      mode={mode}
      activityAction={activityAction}
      followupDue={activity?.values.due_at}
      followupOwner={owners.find((owner) => owner.id === before?.values.assigned_to)?.name}
      timeZone={timezone}
      advanced={advanced}
      name={before ? (target?.name ?? selected?.display_name) : undefined}
      draft={draft}
      onDraft={(value) => {
        if (!locked && command.state === "ready") {
          if (value.due !== draft.due) setOffsets([]);
          form.setFieldValue("draft", value);
          setErrors({});
          setError("");
        }
      }}
      stages={catalog?.stages ?? []}
      tags={catalog?.tags ?? []}
      owners={
        before?.values.assigned_to && !owners.some((row) => row.id === before.values.assigned_to)
          ? [
              {
                id: before.values.assigned_to,
                name:
                  assigneeName(before.values.assigned_to) ?? t(($) => $.leads.assignmentPreserved),
              },
              ...owners,
            ]
          : owners
      }
      assignmentWritable={assignmentWritable}
      canConvert={access.canConvert}
      products={[]}
      sessions={[]}
      offers={[]}
      offsets={offsets}
      personPicker={
        !before ? (
          <>
            {personFields}
            {access.manages && (
              <PreparationPicker
                scope={scope}
                kind="crm"
                disabled={locked || readError || command.state !== "ready"}
                onApply={(preparation) => {
                  if (preparation.kind !== "crm") return;
                  const { source, interest } = preparation.defaults;
                  form.setFieldValue("draft", (current) => ({
                    ...current,
                    source,
                    interest,
                    reviewed: false,
                  }));
                  setErrors({});
                  setError("");
                }}
              />
            )}
          </>
        ) : undefined
      }
      details={before ? <p>{target?.name}</p> : undefined}
      disabled={locked}
      pending={preparing || command.busy}
      readOnly={
        !command.busy &&
        (readError ||
          command.state !== "ready" ||
          unavailableFollowup ||
          !canWork ||
          Boolean(before && before.state !== "open") ||
          mode === "offer" ||
          mode === "confirm")
      }
      errors={errors}
      onSubmit={canSubmit ? () => void form.handleSubmit() : undefined}
      submitLabel={
        !before && !selected
          ? t(($) => $.leads.createPersonContinue)
          : activityAction === "complete"
            ? t(($) => $.leads.completeFollowup)
            : activityAction === "reschedule"
              ? t(($) => $.leads.postponeFollowup)
              : t(($) => $.leads.save)
      }
      onClose={() => {
        if (!locked) onClose();
      }}
      onMode={(mode) => {
        if (locked || (!advanced && mode !== "activity")) return;
        command.reset();
        setActivity(undefined);
        setMode(mode);
        form.setFieldValue("draft", { ...leadDraft(before), kind: "contact" });
        setErrors({});
        setError("");
      }}
      history={
        <>
          <LeadActivitiesView
            rows={historyRows}
            disabled={locked || !canWork || command.state !== "ready"}
            onOpen={(id) => {
              void editActivity(id);
            }}
          />
          {history.isError && (
            <Button variant="outline" onPress={() => void history.refetch()}>
              {t(($) => $.auth.retry)}
            </Button>
          )}
          {history.data?.next_cursor && (
            <LeadsPagination
              label={t(($) => $.leads.recordPagination)}
              busy={locked || history.isFetching}
              onNext={() => setActivityCursor(history.data?.next_cursor ?? undefined)}
            />
          )}
        </>
      }
      recovery={
        <>
          {before && !access.manages && before.state === "open" && !canWork && (
            <Alert>
              <AlertDescription role="status">
                {assignee
                  ? t(($) => $.leads.assignedToOther, {
                      name: assigneeName(assignee) ?? t(($) => $.leads.unknownPerson),
                    })
                  : t(($) => $.leads.readOnly)}
              </AlertDescription>
            </Alert>
          )}
          {claimable && mode !== "activity" && command.state === "ready" && (
            <Alert>
              <AlertDescription>
                <p>{t(($) => $.leads.claimHint)}</p>
                {mode === "edit" && (
                  <Button
                    className="mt-2"
                    variant="outline"
                    size="sm"
                    isDisabled={locked || readError}
                    onPress={() => void claim()}
                  >
                    {t(($) => $.leads.claim)}
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
          {unavailableFollowup && (
            <Alert>
              <AlertDescription>{t(($) => $.leads.followupAlreadyClosed)}</AlertDescription>
            </Alert>
          )}
          {readError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.leads.readFailed)}{" "}
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={locked}
                  onPress={() => void reload()}
                >
                  {t(($) => $.leads.reload)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert ref={errorRef} tabIndex={-1} variant="destructive">
              <AlertDescription>
                {error}{" "}
                {before && (
                  <Button
                    variant="outline"
                    size="sm"
                    isDisabled={locked}
                    onPress={() => void reload()}
                  >
                    {t(($) => $.leads.reload)}
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
          {(mode === "offer" || mode === "confirm") && (
            <Alert>
              <AlertDescription>{t(($) => $.leads.trialSourceMissing)}</AlertDescription>
            </Alert>
          )}
          <LeadCommandNotice
            command={command}
            onReload={() => {
              void reload();
            }}
          />
        </>
      }
    />
  );
}

async function activityDraft(
  source: LeadDetail,
  row: Awaited<ReturnType<typeof readLeadActivities>>["items"][number],
  timezone: string,
  action?: LeadTarget["activityAction"],
): Promise<LeadDraft> {
  if (!row.values.kind) throw new Error("ACTIVITY_SOURCE_UNAVAILABLE");
  return {
    ...leadDraft(source),
    kind: row.values.kind,
    note: row.values.note ?? "",
    outcome: row.values.outcome ?? "",
    ...(await followupDateDraft(row.values.due_at ?? null, timezone, action === "reschedule")),
  };
}
