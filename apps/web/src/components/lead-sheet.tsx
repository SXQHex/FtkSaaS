import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import { cn } from "@ftksaas/ui/lib/utils";
import { FollowupFields } from "./followup-fields";
import type { CrmPipelineStage, CrmTag } from "@ftksaas/api-contracts";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from "@ftksaas/ui/components/sheet";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "./completion-notice";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import type { LeadActivityAction, LeadMode, LeadDraft } from "@/features/leads/lead-draft";
export function LeadSheet({
  mode,
  activityAction,
  followupDue,
  candidateFollowupDue,
  followupOwner,
  timeZone,
  advanced = true,
  name,
  draft,
  onDraft,
  stages,
  tags,
  owners,
  products,
  sessions,
  offers,
  personPicker,
  details,
  history,
  recovery,
  errors,
  disabled = false,
  pending = false,
  readOnly = false,
  onClose,
  onSubmit,
  onMode,
  canConvert = true,
  offsets = [],
  submitLabel,
  assignmentWritable = false,
  sessionContent,
  trialContent,
}: {
  mode: LeadMode;
  activityAction?: LeadActivityAction;
  followupDue?: string | null;
  candidateFollowupDue?: string | null;
  followupOwner?: string | null;
  timeZone?: string;
  advanced?: boolean;
  offsets?: { id: string; label: string }[];
  submitLabel?: string;
  assignmentWritable?: boolean;
  sessionContent?: ReactNode;
  trialContent?: ReactNode;
  name?: string;
  draft: LeadDraft;
  onDraft?: (draft: LeadDraft) => void;
  stages: CrmPipelineStage[];
  tags: CrmTag[];
  owners: { id: string; name: string }[];
  products: { id: string; name: string }[];
  sessions: { id: string; name: string }[];
  offers: { id: string; name: string }[];
  personPicker?: ReactNode;
  details?: ReactNode;
  history?: ReactNode;
  recovery?: ReactNode;
  errors?: Partial<Record<keyof LeadDraft, string>>;
  disabled?: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  readOnly?: boolean;
  onClose: () => void;
  onSubmit?: () => void;
  onMode?: (mode: LeadMode) => void;
  canConvert?: boolean;
}) {
  const { t } = useTranslation(),
    locked = disabled || readOnly;
  const set = <K extends keyof LeadDraft>(key: K, value: LeadDraft[K]) =>
    onDraft?.({ ...draft, [key]: value });
  const title =
    activityAction === "add"
      ? t(($) => $.leads.addFollowup)
      : activityAction === "complete"
        ? t(($) => $.leads.completeFollowupTitle)
        : activityAction === "reschedule"
          ? t(($) => $.leads.postponeFollowupTitle)
          : mode === "edit"
            ? (name ?? t(($) => $.leads.add))
            : t(($) => $.leads.modes[mode]);
  const stage = stages.find((stage) => stage.key === draft.stageKey);
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !disabled) onClose();
      }}
      isDismissable={!disabled}
      isKeyboardDismissDisabled={disabled}
      showCloseButton={!activityAction && !disabled}
    >
      <SheetHeader className={cn(activityAction && "pr-16")}>
        <SheetTitle className={cn(activityAction && "leading-[1.4] tracking-[-0.01em]")}>
          {title}
        </SheetTitle>
        <SheetDescription className={cn(activityAction && "text-[0.8125rem] leading-normal")}>
          {activityAction === "add"
            ? t(($) => $.leads.addFollowupHint)
            : activityAction && name
              ? name
              : t(($) => $.leads.sheetDescription)}
        </SheetDescription>
      </SheetHeader>
      {activityAction && !disabled && (
        <SheetClose
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.leads.close)}
          className="absolute right-5 top-4 rounded-lg"
        >
          <XIcon />
        </SheetClose>
      )}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5",
          activityAction ? "py-4" : "py-5",
        )}
      >
        <form
          id="lead-form"
          method="post"
          aria-label={activityAction ? title : t(($) => $.leads.modes[mode])}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.();
          }}
        >
          {mode === "edit" && (
            <>
              <FieldGroup className="grid grid-cols-2 gap-x-4 gap-y-3">
                <div className="col-span-full min-w-0">{personPicker ?? details}</div>
                <Field className="min-w-0 gap-1">
                  <FieldLabel htmlFor="lead-source">{t(($) => $.leads.source)}</FieldLabel>
                  <NativeSelect
                    id="lead-source"
                    className="[&_select]:rounded-lg [&_select]:border-(--control-outline-border)"
                    name="lead-source"
                    value={draft.source}
                    disabled={locked}
                    onChange={(event) => set("source", event.target.value)}
                  >
                    {!["manual", "phone", "whatsapp"].includes(draft.source) && (
                      <NativeSelectOption value={draft.source}>{draft.source}</NativeSelectOption>
                    )}
                    {(["manual", "phone", "whatsapp"] as const).map((source) => (
                      <NativeSelectOption key={source} value={source}>
                        {t(($) => $.leads.sources[source])}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field className="min-w-0 gap-1" data-invalid={Boolean(errors?.interest)}>
                  <FieldLabel htmlFor="lead-interest">{t(($) => $.leads.interest)}</FieldLabel>
                  <Input
                    id="lead-interest"
                    className="rounded-lg border-(--control-outline-border)"
                    name="interest"
                    required
                    value={draft.interest}
                    disabled={locked}
                    onChange={(event) => set("interest", event.target.value)}
                    aria-invalid={Boolean(errors?.interest)}
                    aria-describedby={errors?.interest ? "lead-interest-error" : undefined}
                  />
                  <FieldError id="lead-interest-error">{errors?.interest}</FieldError>
                </Field>
                <Field className="col-span-full gap-1">
                  <FieldLabel htmlFor="lead-owner">{t(($) => $.leads.owner)}</FieldLabel>
                  <NativeSelect
                    id="lead-owner"
                    className="[&_select]:rounded-lg [&_select]:border-(--control-outline-border)"
                    name="lead-owner"
                    value={draft.assignedTo}
                    disabled={locked || !assignmentWritable}
                    onChange={(event) => set("assignedTo", event.target.value)}
                  >
                    <NativeSelectOption value="">{t(($) => $.leads.unassigned)}</NativeSelectOption>
                    {owners.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              </FieldGroup>
              <Alert>
                <AlertDescription>{t(($) => $.leads.noSideEffects)}</AlertDescription>
              </Alert>
            </>
          )}
          {(mode === "edit" || mode === "stage") && (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="lead-stage">{t(($) => $.leads.stage)}</FieldLabel>
                <NativeSelect
                  id="lead-stage"
                  name="lead-stage"
                  value={draft.stageKey}
                  disabled={locked || !stages.length}
                  onChange={(event) =>
                    onDraft?.({
                      ...draft,
                      stageKey: event.target.value,
                      lossReason: "",
                      reviewed: false,
                    })
                  }
                >
                  <NativeSelectOption value="">{t(($) => $.leads.noStage)}</NativeSelectOption>
                  {stages.map((stage) => (
                    <NativeSelectOption key={stage.key} value={stage.key}>
                      {stage.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              {tags.length > 0 && (
                <Field>
                  <FieldLabel>{t(($) => $.leads.tags)}</FieldLabel>
                  {tags.map((tag) => (
                    <Field key={tag.key} orientation="horizontal" className="gap-2">
                      <Checkbox
                        id={`lead-tag-${tag.key}`}
                        aria-labelledby={`lead-tag-${tag.key}-label`}
                        isDisabled={locked}
                        isSelected={draft.tagKeys.includes(tag.key)}
                        onChange={(selected) =>
                          set(
                            "tagKeys",
                            selected
                              ? [...draft.tagKeys, tag.key]
                              : draft.tagKeys.filter((key) => key !== tag.key),
                          )
                        }
                      />
                      <FieldLabel id={`lead-tag-${tag.key}-label`} htmlFor={`lead-tag-${tag.key}`}>
                        {tag.name}
                      </FieldLabel>
                    </Field>
                  ))}
                </Field>
              )}
              {stage?.kind === "lost" && (
                <Field data-invalid={Boolean(errors?.lossReason)}>
                  <FieldLabel htmlFor="lead-loss">{t(($) => $.leads.lossReason)}</FieldLabel>
                  <NativeSelect
                    id="lead-loss"
                    name="lead-loss"
                    value={draft.lossReason}
                    required
                    disabled={locked}
                    aria-invalid={Boolean(errors?.lossReason)}
                    aria-describedby={errors?.lossReason ? "lead-loss-error" : undefined}
                    onChange={(event) => set("lossReason", event.target.value)}
                  >
                    <NativeSelectOption value="">{t(($) => $.leads.choose)}</NativeSelectOption>
                    {(["unreachable", "timing", "price", "alternative", "other"] as const).map(
                      (reason) => (
                        <NativeSelectOption key={reason} value={reason}>
                          {t(($) => $.leads.lossReasons[reason])}
                        </NativeSelectOption>
                      ),
                    )}
                  </NativeSelect>
                  <FieldError id="lead-loss-error">{errors?.lossReason}</FieldError>
                </Field>
              )}
              <FieldDescription>{t(($) => $.leads.stageOnly)}</FieldDescription>
            </FieldGroup>
          )}
          {mode === "activity" && activityAction && (
            <FollowupFields
              action={activityAction}
              personPicker={personPicker}
              draft={draft}
              disabled={locked}
              previousDue={followupDue}
              candidateDue={candidateFollowupDue}
              timeZone={timeZone}
              owner={followupOwner}
              offsets={offsets}
              errors={errors}
              onDraft={onDraft}
            />
          )}
          {mode === "activity" && !activityAction && (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="lead-kind">{t(($) => $.leads.activityKind)}</FieldLabel>
                <NativeSelect
                  id="lead-kind"
                  name="lead-kind"
                  value={draft.kind}
                  disabled={locked}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "contact" || value === "followup" || value === "outcome")
                      set("kind", value);
                  }}
                >
                  {(["contact", "followup", "outcome"] as const).map((kind) => (
                    <NativeSelectOption key={kind} value={kind}>
                      {t(($) => $.leads.activityKinds[kind])}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field data-invalid={Boolean(errors?.due)}>
                <FieldLabel htmlFor="lead-due">{t(($) => $.leads.when)}</FieldLabel>
                <Input
                  id="lead-due"
                  name="lead-due"
                  type="datetime-local"
                  value={draft.due}
                  disabled={locked}
                  onChange={(event) =>
                    onDraft?.({
                      ...draft,
                      due: event.currentTarget.value,
                      dueOffset: "",
                      reviewed: false,
                    })
                  }
                  aria-invalid={Boolean(errors?.due)}
                  aria-describedby={errors?.due ? "lead-due-hint lead-due-error" : "lead-due-hint"}
                />
                <FieldDescription id="lead-due-hint" className="sr-only">
                  {t(($) => $.leads.timezoneHint)}
                </FieldDescription>
                <FieldError id="lead-due-error">{errors?.due}</FieldError>
              </Field>
              {offsets.length > 0 && (
                <Field>
                  <FieldLabel htmlFor="lead-offset">{t(($) => $.leads.offset)}</FieldLabel>
                  <NativeSelect
                    id="lead-offset"
                    name="lead-offset"
                    value={draft.dueOffset}
                    disabled={locked}
                    onChange={(event) => set("dueOffset", event.target.value)}
                  >
                    <NativeSelectOption value="">{t(($) => $.leads.choose)}</NativeSelectOption>
                    {offsets.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              <Field data-invalid={Boolean(errors?.note)}>
                <FieldLabel htmlFor="lead-note">{t(($) => $.leads.note)}</FieldLabel>
                <Textarea
                  id="lead-note"
                  name="lead-note"
                  value={draft.note}
                  disabled={locked}
                  aria-invalid={Boolean(errors?.note)}
                  aria-describedby={errors?.note ? "lead-note-error" : undefined}
                  onChange={(event) => set("note", event.currentTarget.value)}
                />
                <FieldError id="lead-note-error">{errors?.note}</FieldError>
              </Field>
              <Field data-invalid={Boolean(errors?.outcome)}>
                <FieldLabel htmlFor="lead-outcome">{t(($) => $.leads.outcome)}</FieldLabel>
                <Input
                  id="lead-outcome"
                  name="lead-outcome"
                  value={draft.outcome}
                  disabled={locked}
                  aria-invalid={Boolean(errors?.outcome)}
                  aria-describedby={errors?.outcome ? "lead-outcome-error" : undefined}
                  onChange={(event) => set("outcome", event.currentTarget.value)}
                />
                <FieldError id="lead-outcome-error">{errors?.outcome}</FieldError>
              </Field>
            </FieldGroup>
          )}
          {mode === "offer" && (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="lead-product">{t(($) => $.leads.trialProduct)}</FieldLabel>
                <NativeSelect
                  id="lead-product"
                  name="lead-product"
                  value={draft.productVersionId}
                  disabled={locked || !products.length}
                  onChange={(event) => set("productVersionId", event.target.value)}
                >
                  <NativeSelectOption value="">{t(($) => $.leads.choose)}</NativeSelectOption>
                  {products.map((row) => (
                    <NativeSelectOption key={row.id} value={row.id}>
                      {row.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldError>{errors?.productVersionId}</FieldError>
              </Field>
              {sessionContent}
              <Field>
                <FieldLabel htmlFor="lead-session">{t(($) => $.leads.trialSession)}</FieldLabel>
                <NativeSelect
                  id="lead-session"
                  name="lead-session"
                  value={draft.sessionId}
                  disabled={locked || !sessions.length}
                  onChange={(event) => set("sessionId", event.target.value)}
                >
                  <NativeSelectOption value="">{t(($) => $.leads.noSession)}</NativeSelectOption>
                  {sessions.map((row) => (
                    <NativeSelectOption key={row.id} value={row.id}>
                      {row.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel>{t(($) => $.leads.trialTerms)}</FieldLabel>
                <FieldDescription>{t(($) => $.leads.trialTermsHint)}</FieldDescription>
                {trialContent}
              </Field>
            </FieldGroup>
          )}
          {mode === "confirm" && (
            <Field>
              <FieldLabel htmlFor="lead-offer">{t(($) => $.leads.selectedOffer)}</FieldLabel>
              <NativeSelect
                id="lead-offer"
                name="lead-offer"
                value={draft.offerId}
                disabled={locked || !offers.length}
                onChange={(event) => set("offerId", event.target.value)}
              >
                <NativeSelectOption value="">{t(($) => $.leads.choose)}</NativeSelectOption>
                {offers.map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {row.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldError>{errors?.offerId}</FieldError>
              <FieldDescription>{t(($) => $.leads.confirmHint)}</FieldDescription>
              {trialContent}
            </Field>
          )}
          {mode === "convert" && (
            <Alert>
              <AlertDescription>{t(($) => $.leads.convertHint)}</AlertDescription>
            </Alert>
          )}
          {mode !== "edit" && (
            <Field
              orientation="horizontal"
              className="items-start gap-2.5 rounded-lg border px-3 py-2.5"
            >
              <Checkbox
                id="lead-reviewed"
                isRequired
                isDisabled={locked}
                isSelected={draft.reviewed}
                className="mt-0.5 border-muted-foreground/75 bg-transparent"
                onChange={(value) => set("reviewed", value)}
              />
              <FieldLabel htmlFor="lead-reviewed">{t(($) => $.leads.review)}</FieldLabel>
            </Field>
          )}
        </form>
        {(mode === "offer" || mode === "confirm") && history}
        {mode === "edit" && name && (
          <>
            <div className="flex flex-wrap gap-2">
              {(["stage", "activity", "offer", "confirm", "convert"] as const)
                .filter(
                  (action) =>
                    (advanced || action === "activity") && (canConvert || action !== "convert"),
                )
                .map((action) => (
                  <Button
                    key={action}
                    variant="outline"
                    size="sm"
                    isDisabled={locked || !onMode}
                    onPress={() => onMode?.(action)}
                  >
                    {t(($) => $.leads.modes[action])}
                  </Button>
                ))}
            </div>
            {history}
          </>
        )}
        {recovery}
      </div>
      <SheetFooter className="flex-wrap">
        <Button
          variant={activityAction ? "outline-subtle" : "outline"}
          className={cn(activityAction && "rounded-lg")}
          autoFocus={mode === "convert"}
          isDisabled={disabled}
          onPress={onClose}
        >
          {t(($) => (activityAction ? $.leads.cancelFollowup : $.leads.close))}
        </Button>
        {!readOnly && (
          <PendingButton
            type="submit"
            form="lead-form"
            pending={pending}
            className={cn(activityAction && "rounded-lg")}
            isDisabled={
              disabled ||
              !onSubmit ||
              (mode !== "edit" && !draft.reviewed) ||
              (activityAction === "add" && (!draft.note.trim() || !draft.due)) ||
              (activityAction === "complete" && !draft.outcome.trim()) ||
              (activityAction === "reschedule" && !draft.due.split("T")[0])
            }
          >
            {submitLabel ?? t(($) => $.leads.save)}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
