import { useId, useRef, type ReactNode } from "react";
import { useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "./completion-notice";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ftksaas/ui/components/dialog";
import { Field, FieldError, FieldLabel } from "@ftksaas/ui/components/field";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { attendanceCorrectionRequestReason } from "../features/session-detail/session-attendance";

export function AttendanceCorrectionRequestDialog({
  locked,
  pending,
  notice,
  recovery,
  onClose,
  onSubmit,
}: {
  locked: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending: boolean;
  notice: ReactNode;
  recovery: ReactNode;
  onClose: () => void;
  onSubmit?: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const reason = useRef<HTMLTextAreaElement>(null);
  const form = useForm({
    defaultValues: { reason: "" },
    validators: { onSubmit: z.object({ reason: attendanceCorrectionRequestReason }) },
    onSubmitInvalid: () => requestAnimationFrame(() => reason.current?.focus()),
    onSubmit: async ({ value }) => {
      if (!locked) await onSubmit?.(value.reason);
    },
  });
  return (
    <Dialog
      isOpen
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
      overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t(($) => $.sessionDetail.openCorrectionRequest)}</DialogTitle>
        <DialogDescription>{t(($) => $.sessionDetail.requestDescription)}</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="reason">
          {(field) => {
            const invalid = field.state.meta.errors.length > 0;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor={id}>{t(($) => $.sessionDetail.reason)}</FieldLabel>
                <Textarea
                  id={id}
                  ref={reason}
                  autoFocus
                  className="min-h-20 rounded-lg border-border bg-background dark:bg-background"
                  rows={3}
                  maxLength={1000}
                  disabled={locked}
                  value={field.state.value}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? `${id}-error` : undefined}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                {invalid && (
                  <FieldError id={`${id}-error`}>
                    {t(($) => $.sessionDetail.invalidCorrectionReason)}
                  </FieldError>
                )}
              </Field>
            );
          }}
        </form.Field>
        {notice}
        {recovery}
        <DialogFooter className="flex-row flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" isDisabled={locked} onPress={onClose}>
            {t(($) => $.sessionDetail.cancel)}
          </Button>
          <PendingButton type="submit" pending={pending} isDisabled={locked || !onSubmit}>
            {t(($) => $.sessionDetail.sendCorrectionRequest)}
          </PendingButton>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
