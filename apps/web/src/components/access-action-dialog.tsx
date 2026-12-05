import { type ReactNode, useEffect, useRef } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { Text } from "react-aria-components";
import { z } from "zod";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@ftksaas/ui/components/alert-dialog";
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
          .min(selection.kind === "unlink" ? 1 : 0),
      }),
    },
    onSubmitInvalid: () => {
      requestAnimationFrame(() => reasonInput.current?.focus());
    },
    onSubmit: ({ value }) => onConfirm?.(value.reason.trim()),
  });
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
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          {t(($) => $.access.actionTitles[selection.kind], { name })}
        </AlertDialogTitle>
        <p className="max-w-full text-sm break-words">{name}</p>
        <Text slot="description" elementType="div">
          <AlertDialogDescription>
            {t(($) => $.access.actionDescriptions[selection.kind])}
          </AlertDialogDescription>
        </Text>
      </AlertDialogHeader>
      <form
        id="access-action"
        aria-label={t(($) => $.access.actionTitles[selection.kind], { name })}
        aria-busy={busy || reading}
        method="post"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !locked && onConfirm) void form.handleSubmit();
        }}
      >
        {selection.kind === "unlink" && (
          <FieldGroup>
            <form.Field name="reason">
              {(field) => {
                const invalid = field.state.meta.errors.length > 0;
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="access-action-reason">
                      {t(($) => $.access.reason)} <span aria-hidden="true">*</span>
                    </FieldLabel>
                    <Textarea
                      ref={reasonInput}
                      id="access-action-reason"
                      className="max-h-48 resize-y! rounded-md border-input! bg-transparent!"
                      name={field.name}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.currentTarget.value)}
                      onBlur={field.handleBlur}
                      readOnly={readOnly}
                      required
                      disabled={busy || locked}
                      aria-invalid={invalid || undefined}
                      aria-describedby={invalid ? "access-action-error" : undefined}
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
      {recoveryActions}
      <AlertDialogFooter>
        <AlertDialogCancel autoFocus isDisabled={busy || locked} onPress={onClose}>
          {t(($) => $.people.cancel)}
        </AlertDialogCancel>
        <AlertDialogAction
          slot={null}
          type="submit"
          form="access-action"
          variant={
            selection.kind === "cancel" || selection.kind === "unlink" ? "destructive" : "default"
          }
          isDisabled={busy || locked || !onConfirm}
        >
          {t(($) => $.access.actionLabels[selection.kind])}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialog>
  );
}
