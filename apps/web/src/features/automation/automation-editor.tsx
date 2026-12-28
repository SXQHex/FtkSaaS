import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import { BackendError } from "../../lib/backend";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { EventCommandNotice } from "../events/event-command-notice";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldLabel, FieldDescription } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@ftksaas/ui/components/alert-dialog";
import { Text } from "react-aria-components";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { AutomationSheet } from "./automation-sheet";
import { useAutomationDelete } from "./automation-command";
import { automationAssigneesQuery, automationTemplatesQuery } from "./automation-query";
import { SegmentSheet } from "./segment-sheet";
import { SegmentMatchPreview } from "./segment-preview";
import {
  automationDraft,
  automationDefinition,
  draftForTrigger,
  segmentDraft,
  segmentDefinition,
} from "./automation-form";
import {
  automationIntent,
  segmentIntent,
  segmentDeleteIntent,
  writeAutomation,
  readAutomationReceipt,
  readAutomationResult,
  readSegments,
  segmentPageQuery,
  readAutomationPreparations,
  resolveAutomationPreparation,
  segmentTriggerKinds,
  workAlertTriggerKinds,
  type AutomationRecord,
  type SegmentRecord,
} from "./automation";
import {
  automationDiscoveryKey,
  quietHoursEnd,
  readSegmentDiscovery,
} from "./automation-discovery";
import type { AutomationDraft, SegmentDraft } from "./automation-draft";
export interface AutomationEditorProps {
  scope: ClientScope;
  selection:
    | { kind: "automation"; before?: AutomationRecord }
    | { kind: "segment"; before?: SegmentRecord };
  ownPersonId?: string;
  onSaved: () => Promise<void>;
  /** After a confirmed delete readback: close the drawer and report "Otomasyon silindi". */
  onDeleted?: (name: string) => void;
  onClose: () => void;
  onReload: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
}
export function AutomationEditor(props: AutomationEditorProps) {
  const displayTimeZone = useDisplayTimeZone();
  const { t } = useTranslation(),
    { scope, selection, onAccessLost, onLockChange } = props;
  const [autoOverride, setAuto] = useState<AutomationDraft | undefined>(() =>
      selection.kind === "automation" && selection.before
        ? automationDraft(selection.before)
        : undefined,
    ),
    [segment, setSegment] = useState<SegmentDraft>(
      () =>
        (selection.kind === "segment" ? segmentDraft(selection.before) : undefined) ?? {
          name: "",
          conditions: [],
        },
    ),
    [reviewed, setReviewed] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    [nameError, setNameError] = useState<string>(),
    [preset, setPreset] = useState(""),
    [prepared, setPrepared] = useState<Awaited<ReturnType<typeof resolveAutomationPreparation>>>();
  const running = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useMemberCommand({
    write: writeAutomation,
    readReceipt: readAutomationReceipt,
    readResult: readAutomationResult,
    onRefresh: async () => {
      await props.onSaved();
    },
    onAccessLost,
  });
  const removal = useAutomationDelete(scope, { onAccessLost });
  const [confirmDelete, setConfirmDelete] = useState(false),
    [segmentDeleting, setSegmentDeleting] = useState(false);
  const locked = preparing || command.locked || removal.locked;
  const deleted = removal.deleted,
    onDeleted = props.onDeleted;
  useEffect(() => {
    if (deleted) onDeleted?.(deleted.name);
  }, [deleted, onDeleted]);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  const firstChoice = useQuery({
    ...segmentPageQuery(scope),
    enabled: selection.kind === "automation",
  });
  const firstCursor = !firstChoice.isError
    ? (firstChoice.data?.next_cursor ?? undefined)
    : undefined;
  const choices = useInfiniteQuery({
    queryKey: [
      "automation-segment-choices",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      firstCursor,
    ],
    queryFn: (context) => readSegments(scope, undefined, context.pageParam, context),
    initialPageParam: firstCursor,
    getNextPageParam: (page, _pages, _last, pageParams) =>
      page.next_cursor && !pageParams.includes(page.next_cursor) ? page.next_cursor : undefined,
    enabled: false,
    retry: false,
  });
  const templates = useQuery({
    queryKey: ["automation-preparations", scope.accountId, scope.orgId, scope.centerId],
    queryFn: (context) => readAutomationPreparations(scope, context),
    enabled: selection.kind === "automation",
    retry: false,
  });
  const emailTemplates = useQuery({
    ...automationTemplatesQuery(scope),
    enabled: selection.kind === "automation",
  });
  const assignees = useInfiniteQuery({
    ...automationAssigneesQuery(scope),
    enabled: selection.kind === "automation",
  });
  useEffect(() => {
    for (const cause of [
      firstChoice.error,
      choices.error,
      templates.error,
      emailTemplates.error,
      assignees.error,
    ])
      if (cause) onAccessLost(cause);
  }, [
    firstChoice.error,
    choices.error,
    templates.error,
    emailTemplates.error,
    assignees.error,
    onAccessLost,
  ]);
  const emailTemplateRows = emailTemplates.isError ? [] : (emailTemplates.data ?? []);
  const auto = autoOverride ?? {
    ...automationDraft(),
    segmentId: firstChoice.isError
      ? ""
      : (firstChoice.data?.items.find((row) => row.state === "active")?.id ?? ""),
    trigger: "weekly",
    action: "email",
    template: emailTemplateRows[0]?.template_key ?? "",
  };
  const emailAudience = useQuery({
    queryKey: [...automationDiscoveryKey(scope), "email-audience", auto.segmentId],
    queryFn: (context) =>
      readSegmentDiscovery(scope, auto.segmentId, "matches", undefined, context, {
        includeEmailEffect: true,
      }),
    enabled:
      selection.kind === "automation" &&
      auto.action === "email" &&
      z.uuid().safeParse(auto.segmentId).success,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (emailAudience.error) onAccessLost(emailAudience.error);
  }, [emailAudience.error, onAccessLost]);
  const segmentTrigger = segmentTriggerKinds.has(auto.trigger as never);
  const legacyTrigger =
    selection.kind === "automation" &&
    !!selection.before &&
    !segmentTriggerKinds.has(selection.before.definition.trigger.kind);
  const requiresSeparateReview = auto.trigger !== "" && !segmentTrigger;
  const showEventTriggers = legacyTrigger || !!prepared || requiresSeparateReview;
  useCompletion(
    command.state === "saved"
      ? selection.kind === "segment"
        ? t(($) =>
            segmentDeleting
              ? $.automation.completed.segmentDeleted
              : $.automation.completed.segment,
          )
        : t(($) =>
            auto.enabled ? $.automation.completed.enabled : $.automation.completed.disabled,
          )
      : undefined,
    props.onClose,
  );
  const assigneeRows = assignees.isError
    ? []
    : (assignees.data?.pages.flatMap((page) => page.items) ?? []);
  function failure(cause: unknown) {
    if (!mounted.current || onAccessLost(cause)) return;
    setError(
      cause instanceof BackendError
        ? scheduleBackendError(cause.code, t)
        : t(($) => $.automation.invalid),
    );
  }
  async function save() {
    if (running.current || locked || command.state !== "ready") return;
    const name = selection.kind === "automation" ? auto.name : segment.name;
    if (!name.trim()) {
      setNameError(t(($) => $.automation.invalidName));
      return;
    }
    if (requiresSeparateReview && !reviewed) {
      setError(t(($) => $.automation.reviewRequired));
      return;
    }
    running.current = true;
    setPreparing(true);
    setError(undefined);
    try {
      const intent =
        selection.kind === "automation"
          ? await automationIntent(
              scope,
              automationDefinition(
                scope,
                auto,
                selection.before,
                prepared?.defaults.action.kind === "send_reminder"
                  ? prepared.defaults.action.template_key
                  : undefined,
                {
                  ...(emailTemplates.isSuccess
                    ? { templateKeys: emailTemplateRows.map((row) => row.template_key) }
                    : {}),
                  ...(assignees.isSuccess && !assignees.hasNextPage
                    ? { assigneeIds: assigneeRows.map((row) => row.id) }
                    : {}),
                },
              ),
              !requiresSeparateReview || reviewed,
              selection.before,
            )
          : await segmentIntent(
              scope,
              segment.name,
              segmentDefinition(segment, selection.before),
              !requiresSeparateReview || reviewed,
              selection.before,
            );
      if (mounted.current) await command.start(intent);
    } catch (cause) {
      failure(cause);
    } finally {
      running.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  async function choosePreset(key: string) {
    if (running.current || locked) return;
    setPreset(key);
    setPrepared(undefined);
    setReviewed(false);
    if (!key) return;
    const row = templates.data?.find(
      (value) => `${value.source.scope}:${value.source.key}` === key,
    );
    if (!row) return;
    running.current = true;
    setPreparing(true);
    setError(undefined);
    try {
      const result = await resolveAutomationPreparation(scope, row.source);
      if (!mounted.current) return;
      setPrepared(result);
      setAuto((value) => ({
        ...(value ?? auto),
        ...(workAlertTriggerKinds.has(result.defaults.trigger.kind)
          ? { segmentId: "__none__" }
          : {}),
        trigger: result.defaults.trigger.kind,
        offsetDays: String(result.defaults.trigger.offset_days),
        action: result.defaults.action.kind === "create_followup" ? "followup" : "inbox",
        text:
          result.defaults.action.kind === "create_followup"
            ? result.defaults.action.template_key
            : "",
        template:
          result.defaults.action.kind === "send_reminder"
            ? result.defaults.action.template_key
            : "",
        recipients: [...(result.defaults.trigger.recipient_person_ids ?? [])],
      }));
    } catch (cause) {
      failure(cause);
    } finally {
      running.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const commandNotice = <EventCommandNotice command={command} onReload={props.onReload} />;
  if (selection.kind === "segment") {
    const before = selection.before;
    const definition = previewDefinition(segment, before);
    const canDelete = before?.summary?.usingAutomations === 0;
    async function deleteSegment() {
      if (!before || !canDelete || locked || running.current) return;
      running.current = true;
      setPreparing(true);
      setError(undefined);
      try {
        const intent = await segmentDeleteIntent(scope, before);
        setSegmentDeleting(true);
        if (mounted.current) await command.start(intent);
      } catch (cause) {
        failure(cause);
      } finally {
        running.current = false;
        if (mounted.current) setPreparing(false);
      }
    }
    return (
      <SegmentSheet
        draft={segment}
        onDraft={(value) => {
          if (!locked) {
            setSegment(value);
            setNameError(undefined);
            setError(undefined);
          }
        }}
        editing={!!selection.before}
        validConditions={!!definition}
        supported={["remaining", "ending", "debt", "noNext", "kind"]}
        match={
          <SegmentMatchPreview
            scope={scope}
            definition={
              definition ??
              (!selection.before && !segment.conditions.length
                ? { all: [{ field: "active_student", operator: "eq", value: true }] }
                : undefined)
            }
            onAccessLost={onAccessLost}
          />
        }
        notice={
          <>
            {commandNotice}
            {confirmDelete && before && (
              <AlertDialog
                isOpen
                onOpenChange={(open) => {
                  if (!open) setConfirmDelete(false);
                }}
              >
                <AlertDialogHeader>
                  <AlertDialogTitle>{t(($) => $.automation.deleteSegment)}</AlertDialogTitle>
                  <Text slot="description" elementType="div">
                    <AlertDialogDescription>
                      {t(($) => $.automation.segmentDeleteBody, { name: before.name })}
                    </AlertDialogDescription>
                  </Text>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel autoFocus onPress={() => setConfirmDelete(false)}>
                    {t(($) => $.automation.cancel)}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    onPress={() => {
                      setConfirmDelete(false);
                      void deleteSegment();
                    }}
                  >
                    {t(($) => $.automation.deleteSegment)}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialog>
            )}
          </>
        }
        canDelete={canDelete}
        onDelete={() => setConfirmDelete(true)}
        error={error}
        nameError={nameError}
        onClose={props.onClose}
        onSave={() => {
          void save();
        }}
        locked={locked}
        pending={(preparing || command.busy) && !segmentDeleting}
        readOnly={command.state !== "ready"}
      />
    );
  }
  const workAlert = workAlertTriggerKinds.has(auto.trigger as never);
  const segments =
    firstChoice.isError || choices.isError
      ? []
      : [
          ...(firstChoice.data?.items ?? []),
          ...(choices.data?.pages.flatMap((page) => page.items) ?? []),
        ];
  const nextSegmentCursor = choices.data?.pages.at(-1)?.next_cursor;
  const segmentCursorLoop =
    nextSegmentCursor && choices.data?.pageParams.includes(nextSegmentCursor);
  const options = segments
    .filter((row) => row.state === "active")
    .map((row) => ({ id: row.id, name: row.name, disabled: workAlert }));
  if (
    selection.before?.definition.segment_id &&
    !options.some((row) => row.id === selection.before!.definition.segment_id)
  )
    options.push({
      id: selection.before.definition.segment_id,
      name: t(($) => $.automation.existingSegment),
      disabled: workAlert,
    });
  const segmentMatchCount = segments.find((row) => row.id === auto.segmentId)?.summary
    ?.matchedCount;
  const recipientIds = [
    ...new Set([
      ...(props.ownPersonId ? [props.ownPersonId] : []),
      ...(selection.before?.definition.trigger.recipient_person_ids ?? []),
      ...auto.recipients,
    ]),
  ];
  return (
    <AutomationSheet
      nativeMode
      workAlert={workAlert}
      draft={auto}
      onDraft={(value) => {
        if (!locked) {
          if (value.action !== auto.action) {
            value = {
              ...value,
              text: "",
              template: value.action === "email" ? (emailTemplateRows[0]?.template_key ?? "") : "",
            };
            setPrepared(undefined);
            setPreset("");
          }
          value = draftForTrigger(auto, value);
          setAuto(value);
          setNameError(undefined);
          setError(undefined);
        }
      }}
      editing={!!selection.before}
      segments={options}
      triggers={
        showEventTriggers
          ? (
              [
                "entitlement_expiring",
                "student_inactive",
                "lead_followup_due",
                "pending_request",
                "unclosed_attendance",
              ] as const
            ).map((kind) => ({ id: kind, name: t(($) => $.automation.triggers[kind]) }))
          : []
      }
      segmentTrigger={segmentTrigger}
      templates={emailTemplateRows.map((row) => ({ id: row.template_key, name: row.title }))}
      assignees={assigneeRows}
      recipients={(workAlert ? recipientIds : []).map((id, index) => ({
        id,
        name:
          id === props.ownPersonId
            ? t(($) => $.automation.me)
            : t(($) => $.automation.existingRecipient, { count: index + 1 }),
        disabled: id !== props.ownPersonId,
      }))}
      preparationPicker={
        (auto.action === "inbox" || !!prepared) && (
          <>
            <Field>
              <FieldLabel htmlFor="automation-preparation">
                {t(($) => $.automation.preparation)}
              </FieldLabel>
              <NativeSelect
                id="automation-preparation"
                value={preset}
                disabled={locked || templates.isFetching || templates.isError}
                onChange={(event) => {
                  void choosePreset(event.target.value);
                }}
              >
                <NativeSelectOption value="">{t(($) => $.automation.choose)}</NativeSelectOption>
                {templates.data?.map((row) => (
                  <NativeSelectOption
                    key={`${row.source.scope}:${row.source.key}`}
                    value={`${row.source.scope}:${row.source.key}`}
                  >
                    {row.template.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>{t(($) => $.automation.preparationHint)}</FieldDescription>
            </Field>
            {templates.isError && (
              <Button
                variant="outline"
                isDisabled={locked}
                onPress={() => {
                  void templates.refetch();
                }}
              >
                {t(($) => $.auth.retry)}
              </Button>
            )}
          </>
        )
      }
      segmentControls={
        <>
          {firstCursor && (!choices.data || choices.hasNextPage) && !choices.isError && (
            <Button
              variant="outline"
              isDisabled={locked || choices.isFetching}
              onPress={() => {
                void choices.fetchNextPage();
              }}
            >
              {t(($) => $.automation.moreSegments)}
            </Button>
          )}
          {(firstChoice.isError || choices.isError || segmentCursorLoop) && (
            <Button
              variant="outline"
              isDisabled={locked}
              onPress={() => {
                if (firstChoice.isError) void firstChoice.refetch();
                else void choices.refetch();
              }}
            >
              {t(($) => $.auth.retry)}
            </Button>
          )}
        </>
      }
      effect={[
        ...(segmentMatchCount == null
          ? []
          : [t(($) => $.automation.effectMatchCount, { count: segmentMatchCount })]),
        auto.action === "followup"
          ? t(($) => $.automation.followupHint)
          : auto.action === "email"
            ? t(($) => $.automation.emailHint)
            : t(($) => $.automation.inAppHint),
        ...(auto.action === "email"
          ? [
              t(($) => $.automation.quietHoursHint),
              ...(emailAudience.isSuccess ? emailAudience.data.items : []).flatMap((row) => {
                const quiet = quietHoursEnd(row.emailEffect, displayTimeZone);
                return quiet
                  ? [
                      t(($) => $.automation.recipientQuietUntil, {
                        name: row.name,
                        until: quiet.until,
                      }),
                    ]
                  : [];
              }),
            ]
          : []),
        ...(auto.trigger === "weekly" || auto.trigger === "segment_entry"
          ? [t(($) => $.automation.weeklyEffect)]
          : []),
        t(($) => $.automation.automaticRetryHint),
      ]}
      notice={
        <>
          {commandNotice}
          {(["unknown", "pending"].includes(removal.command.state) ||
            (removal.command.state === "saved-unread" && !removal.command.busy)) && (
            <EventCommandNotice command={removal.command} onReload={props.onReload} />
          )}
          {removal.error && (
            <Alert variant="destructive">
              <AlertDescription>
                <p role="alert">
                  <PlanLimitMessage
                    limit={removal.error.kind === "plan" ? removal.command.planLimit : undefined}
                    fallback={t(($) => $.automation.commandErrors[removal.error!.kind])}
                  />
                </p>
                <Button variant="outline" size="sm" isDisabled={locked} onPress={props.onReload}>
                  {t(($) => $.profile.loadCurrent)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {confirmDelete && selection.before && (
            <AlertDialog
              isOpen
              onOpenChange={(open) => {
                if (!open) setConfirmDelete(false);
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>{t(($) => $.automation.deleteAutomation)}</AlertDialogTitle>
                <Text slot="description" elementType="div">
                  <AlertDialogDescription>
                    {t(($) => $.automation.deleteDialog.body, {
                      name: selection.before.definition.name,
                    })}
                  </AlertDialogDescription>
                </Text>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel autoFocus onPress={() => setConfirmDelete(false)}>
                  {t(($) => $.automation.cancel)}
                </AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onPress={() => {
                    setConfirmDelete(false);
                    removal.remove(selection.before!);
                  }}
                >
                  {t(($) => $.automation.deleteAutomation)}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialog>
          )}
        </>
      }
      error={error}
      nameError={nameError}
      onSave={() => {
        void save();
      }}
      onDelete={
        selection.before
          ? () => {
              if (!locked) {
                removal.dismiss();
                setConfirmDelete(true);
              }
            }
          : undefined
      }
      canDelete={!!selection.before}
      onClose={props.onClose}
      review={requiresSeparateReview ? { checked: reviewed, onChange: setReviewed } : undefined}
      locked={locked}
      pending={preparing || command.busy}
      readOnly={command.state !== "ready"}
    />
  );
}
/** The preview reads only a definition that would save; an incomplete draft shows no count. */
function previewDefinition(draft: SegmentDraft, before?: SegmentRecord) {
  try {
    return segmentDefinition(draft, before);
  } catch {
    return undefined;
  }
}
