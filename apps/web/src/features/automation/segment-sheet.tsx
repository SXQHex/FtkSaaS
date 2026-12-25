import { useId, useEffect, useRef, type ReactNode } from "react";
import { v7 as uuidv7 } from "uuid";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Field, FieldGroup, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { XIcon } from "lucide-react";
import type { SegmentDraft, SegmentConditionKind } from "./automation-draft";
/** Target CONDS defaults: a new condition starts usable (2 credits, 30 days, credits kind). */
const conditionDefaults: Record<SegmentConditionKind, string> = {
  remaining: "2",
  ending: "30",
  debt: "",
  noNext: "",
  kind: "credits",
};
export function SegmentSheet({
  draft,
  onDraft,
  editing,
  match,
  notice,
  error,
  nameError,
  onSave,
  onClose,
  onDelete,
  canDelete = false,
  supported,
  validConditions,
  locked = false,
  pending = false,
  readOnly = false,
}: {
  draft: SegmentDraft;
  onDraft: (value: SegmentDraft) => void;
  editing: boolean;
  match: ReactNode;
  notice?: ReactNode;
  error?: string;
  nameError?: string;
  onSave: () => void;
  onClose: () => void;
  onDelete?: () => void;
  canDelete?: boolean;
  supported: SegmentConditionKind[];
  validConditions: boolean;
  locked?: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  readOnly?: boolean;
}) {
  const { t } = useTranslation(),
    formId = useId(),
    name = useRef<HTMLInputElement>(null),
    alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (nameError) name.current?.focus();
    else if (error) alert.current?.focus();
  }, [nameError, error]);
  const guidance = !draft.name.trim()
    ? t(($) => $.automation.segmentNameRequired)
    : !draft.conditions.length
      ? t(($) => $.automation.segmentConditionRequired)
      : undefined;
  const change = (value: SegmentDraft) => {
    if (!locked) onDraft(value);
  };
  return (
    <Sheet
      closeLabel={t(($) => $.automation.close)}
      closeButtonStyle="ghost"
      isOpen
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <SheetHeader>
        <SheetTitle>
          {editing ? t(($) => $.automation.editSegment) : t(($) => $.automation.addSegment)}
        </SheetTitle>
        <SheetDescription>
          {editing ? draft.name : t(($) => $.automation.segmentDescription)}
        </SheetDescription>
      </SheetHeader>
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!locked) onSave();
        }}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4"
      >
        {notice}
        <FieldGroup className="gap-4 [&>[data-slot=field]]:gap-1 [&_select:not(:focus-visible)]:border-border">
          <Field data-invalid={!!nameError}>
            <FieldLabel htmlFor="segment-name">{t(($) => $.automation.segmentName)}</FieldLabel>
            <Input
              ref={name}
              id="segment-name"
              name="name"
              value={draft.name}
              required
              autoComplete="off"
              placeholder={t(($) => $.automation.segmentNamePlaceholder)}
              autoFocus
              disabled={locked || readOnly}
              onChange={(event) => change({ ...draft, name: event.target.value })}
              aria-invalid={!!nameError}
              aria-describedby={nameError ? "segment-name-error" : undefined}
            />
            <FieldError
              id="segment-name-error"
              errors={nameError ? [{ message: nameError }] : []}
            />
          </Field>
          <Field>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <FieldLabel>{t(($) => $.automation.columns.conditions)}</FieldLabel>
              <span className="text-xs text-muted-foreground">
                {t(($) => $.automation.allConditions)}
              </span>
            </div>
            <FieldGroup className="gap-2">
              {draft.conditions.length === 0 && (
                <p className="text-[0.8125rem] text-muted-foreground">
                  {t(($) => $.automation.noConditions)}
                </p>
              )}
              {draft.conditions.map((condition) => (
                <div key={condition.id} className="flex items-center gap-2">
                  {condition.kind === "remaining" ||
                  condition.kind === "ending" ||
                  condition.kind === "kind" ? (
                    <FieldLabel
                      className="min-w-0 flex-1 font-normal"
                      htmlFor={`segment-condition-${condition.id}`}
                    >
                      {t(($) => $.automation.conditions[condition.kind])}
                    </FieldLabel>
                  ) : (
                    <p className="min-w-0 flex-1 text-sm">
                      {t(($) => $.automation.conditions[condition.kind])}
                    </p>
                  )}
                  {condition.kind === "remaining" || condition.kind === "ending" ? (
                    <>
                      <Input
                        className="h-8 w-18 shrink-0 border-border tabular-nums"
                        id={`segment-condition-${condition.id}`}
                        name={`condition_${condition.id}`}
                        inputMode="numeric"
                        value={condition.value}
                        disabled={locked || readOnly || !supported.includes(condition.kind)}
                        onChange={(event) =>
                          change({
                            ...draft,
                            conditions: draft.conditions.map((row) =>
                              row.id === condition.id ? { ...row, value: event.target.value } : row,
                            ),
                          })
                        }
                      />
                      <span className="min-w-0 flex-[1.4] text-[0.8125rem] text-muted-foreground">
                        {condition.kind === "remaining"
                          ? t(($) => $.automation.creditsOrLess)
                          : t(($) => $.automation.daysOrLess)}
                      </span>
                    </>
                  ) : condition.kind === "kind" ? (
                    <NativeSelect
                      className="w-auto"
                      id={`segment-condition-${condition.id}`}
                      name={`condition_${condition.id}`}
                      value={condition.value}
                      disabled={locked || readOnly || !supported.includes(condition.kind)}
                      onChange={(event) =>
                        change({
                          ...draft,
                          conditions: draft.conditions.map((row) =>
                            row.id === condition.id ? { ...row, value: event.target.value } : row,
                          ),
                        })
                      }
                    >
                      <NativeSelectOption value="">
                        {t(($) => $.automation.choose)}
                      </NativeSelectOption>
                      <NativeSelectOption value="credits">
                        {t(($) => $.automation.credits)}
                      </NativeSelectOption>
                      <NativeSelectOption value="timed">
                        {t(($) => $.automation.timed)}
                      </NativeSelectOption>
                    </NativeSelect>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    className="ms-auto shrink-0"
                    isDisabled={locked || readOnly}
                    onPress={() =>
                      change({
                        ...draft,
                        conditions: draft.conditions.filter((row) => row.id !== condition.id),
                      })
                    }
                    aria-label={t(($) => $.automation.removeCondition, {
                      name: t(($) => $.automation.conditions[condition.kind]),
                    })}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              ))}
            </FieldGroup>
            <NativeSelect
              aria-label={t(($) => $.automation.addCondition)}
              className="mt-1"
              value=""
              disabled={locked || readOnly}
              onChange={(event) => {
                const kind = event.target.value as SegmentConditionKind;
                if (!supported.includes(kind) || draft.conditions.some((row) => row.kind === kind))
                  return;
                change({
                  ...draft,
                  conditions: [
                    ...draft.conditions,
                    { id: uuidv7(), kind, value: conditionDefaults[kind] },
                  ],
                });
              }}
            >
              <NativeSelectOption value="">
                {t(($) => $.automation.addCondition)}
              </NativeSelectOption>
              {(["remaining", "ending", "debt", "noNext", "kind"] as const)
                .filter(
                  (key) =>
                    supported.includes(key) && !draft.conditions.some((row) => row.kind === key),
                )
                .map((key) => (
                  <NativeSelectOption key={key} value={key}>
                    {t(($) => $.automation.conditions[key])}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel>{t(($) => $.automation.matches)}</FieldLabel>
            {match}
          </Field>
        </FieldGroup>
        {(error || guidance) && (
          <Alert ref={alert} tabIndex={-1} variant="inline-destructive">
            <AlertDescription>{error || guidance}</AlertDescription>
          </Alert>
        )}
      </form>
      <SheetFooter className="flex-wrap">
        {editing && (
          <Button
            variant="ghost"
            type="button"
            className="me-auto"
            isDisabled={locked || readOnly || !canDelete}
            onPress={onDelete}
          >
            {t(($) => $.automation.deleteSegment)}
          </Button>
        )}
        <Button variant="outline-subtle" type="button" isDisabled={locked} onPress={onClose}>
          {t(($) => $.automation.cancel)}
        </Button>
        <PendingButton
          type="submit"
          form={formId}
          pending={pending}
          isDisabled={locked || readOnly || !draft.name.trim() || !validConditions}
        >
          {t(($) => $.automation.save)}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
