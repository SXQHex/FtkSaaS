import { type ReactNode, useEffect, useRef } from "react";
import { revalidateLogic, useForm, useStore } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { Text } from "react-aria-components";
import { z } from "zod";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@ftksaas/ui/components/alert-dialog";
import { PendingButton } from "./completion-notice";
import { Field, FieldGroup, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import type { AccessAction } from "./access-view";

export function AccessActionDialog({
  selection,
  onClose,
  onConfirm,
  draftVersion,
  busy = false,
  locked = false,
  notice,
  recoveryActions,
  reading = false,
  readOnly = false,
}: {
  selection: AccessAction;
  onClose: () => void;
  onConfirm?: (reason: string) => void;
  draftVersion: number;
  busy?: boolean;
  locked?: boolean;
  notice?: string;
  recoveryActions?: ReactNode;
  reading?: boolean;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const unlink = selection.kind === "unlink";
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const form = useForm({
    formId: "access-action",
    defaultValues: { reason: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: z.object({
        reason: z
          .string()
          .trim()
          .min(unlink ? 1 : 0),
      }),
    },
    onSubmitInvalid: () => {
      requestAnimationFrame(() => reasonInput.current?.focus());
    },
    onSubmit: ({ value }) => onConfirm?.(value.reason.trim()),
  });
  const reasonMissing = useStore(form.store, (state) => !state.values.reason.trim());
  useEffect(() => {
    form.reset();
  }, [form, draftVersion]);
  const name =
    "account" in selection
      ? selection.account.name
      : (selection.invitation.email ??
        selection.invitation.personName ??
        t(($) => $.access.contactUnavailable));
  return (
    <AlertDialog
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy && !locked) onClose();
      }}
      isDismissable={!busy && !locked}
      isKeyboardDismissDisabled={busy || locked}
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] gap-0 overflow-y-auto rounded-[0.75rem] border border-border bg-card p-0 text-card-foreground shadow-[0_1rem_3rem_oklch(0_0_0/25%)] ring-0 data-[size=default]:max-w-104 data-[size=default]:sm:max-w-104 dark:ring-0 [[data-slot=alert-dialog-overlay]:has(&)]:bg-black/45 [[data-slot=alert-dialog-overlay]:has(&)]:backdrop-blur-none"
    >
      <AlertDialogHeader className="block px-5 pt-4 text-left">
        <AlertDialogTitle className="w-full text-left text-base leading-[1.4] font-semibold wrap-break-word tracking-[-0.01em]">
          {t(($) => $.access.actionTitles[selection.kind], { name })}
        </AlertDialogTitle>
        {!unlink && <p className="mt-0.5 text-sm wrap-break-word">{name}</p>}
        <Text slot="description" elementType="div" className="pt-3.5">
          <AlertDialogDescription className="text-wrap">
            <p>{t(($) => $.access.actionDescriptions[selection.kind])}</p>
            {unlink && <p>{t(($) => $.access.relinkNotice)}</p>}
          </AlertDialogDescription>
        </Text>
      </AlertDialogHeader>
      <form
        id="access-action"
        className="px-5 pb-4"
        aria-label={t(($) => $.access.actionTitles[selection.kind], { name })}
        aria-busy={busy || reading}
        method="post"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !locked && onConfirm) void form.handleSubmit();
        }}
      >
        {unlink && (
          <FieldGroup className="pt-3">
            <form.Field name="reason">
              {(field) => {
                const invalid = field.state.meta.errors.length > 0;
                return (
                  <Field className="gap-1" data-invalid={invalid || undefined}>
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <FieldLabel htmlFor="access-action-reason">
                        {t(($) => $.access.reason)}
                      </FieldLabel>
                      <span id="access-action-hint" className="text-xs text-muted-foreground">
                        {t(($) => $.access.reasonHint)}
                      </span>
                    </div>
                    <Textarea
                      ref={reasonInput}
                      id="access-action-reason"
                      className="field-sizing-fixed max-h-48 resize-y rounded-[0.5rem] border-(--control-outline-border,var(--input)) bg-transparent px-3 text-sm shadow-xs focus-visible:ring-ring/40"
                      name={field.name}
                      rows={2}
                      placeholder={t(($) => $.access.reasonPlaceholder)}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.currentTarget.value)}
                      onBlur={field.handleBlur}
                      readOnly={readOnly}
                      required
                      autoFocus
                      disabled={busy || locked}
                      aria-invalid={invalid || undefined}
                      aria-describedby={
                        invalid ? "access-action-hint access-action-error" : "access-action-hint"
                      }
                    />
                    {invalid && (
                      <FieldError id="access-action-error">
                        {t(($) => $.access.reasonRequired)}
                      </FieldError>
                    )}
                  </Field>
                );
              }}
            </form.Field>
          </FieldGroup>
        )}
        {notice && (
          <Alert id="access-action-notice" role="status" tabIndex={-1} className="mt-3">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
      </form>
      {recoveryActions && <div className="px-5 pb-4">{recoveryActions}</div>}
      <AlertDialogFooter className="flex-row flex-wrap justify-end gap-x-3 border-t border-border bg-muted/50 px-5 py-2.5">
        <AlertDialogCancel
          autoFocus={!unlink}
          variant="outline-subtle"
          className="rounded-[0.5rem]"
          isDisabled={busy || locked}
          onPress={onClose}
        >
          {t(($) => $.people.cancel)}
        </AlertDialogCancel>
        <PendingButton
          slot={null}
          pending={busy}
          type="submit"
          form="access-action"
          className="rounded-[0.5rem]"
          variant={selection.kind === "cancel" || unlink ? "destructive-outline-subtle" : "default"}
          isDisabled={busy || locked || !onConfirm || (unlink && reasonMissing)}
        >
          {t(($) => $.access.actionLabels[selection.kind])}
        </PendingButton>
      </AlertDialogFooter>
    </AlertDialog>
  );
}
