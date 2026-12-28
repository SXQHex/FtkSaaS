import { useRef } from "react";
import { useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ftksaas/ui/components/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { availabilityDatesSchema, type AvailabilityDates } from "./availability-edit";

export function AvailabilityPeriodDialog({
  initial,
  onClose,
  onApply,
}: {
  initial: AvailabilityDates;
  onClose: () => void;
  onApply: (dates: AvailabilityDates) => void;
}) {
  const { t } = useTranslation();
  const formElement = useRef<HTMLFormElement>(null);
  const form = useForm({
    defaultValues: initial,
    validators: { onChange: availabilityDatesSchema },
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: ({ value }) => onApply(availabilityDatesSchema.parse(value)),
  });
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      showCloseButton={false}
    >
      <DialogHeader>
        <DialogTitle>{t(($) => $.studio.newAvailabilityPeriod)}</DialogTitle>
        <DialogDescription>{t(($) => $.studio.availabilityBoundaryHint)}</DialogDescription>
      </DialogHeader>
      <form
        ref={formElement}
        id="availability-period-draft"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          {(["validFrom", "validUntil"] as const).map((name) => (
            <form.Field key={name} name={name}>
              {(field) => {
                const from = name === "validFrom";
                const inputId = from ? "availability-valid-from" : "availability-valid-until";
                const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
                return (
                  <Field data-invalid={invalid} className="gap-1">
                    <FieldLabel htmlFor={inputId}>
                      {from ? t(($) => $.studio.validFrom) : t(($) => $.studio.validUntil)}
                    </FieldLabel>
                    <Input
                      id={inputId}
                      placeholder="YYYY-AA-GG"
                      autoComplete="off"
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.target.value)}
                      onBlur={field.handleBlur}
                      required={from}
                      aria-invalid={invalid}
                      aria-describedby={invalid ? inputId + "-error" : undefined}
                    />
                    {invalid && (
                      <FieldError id={inputId + "-error"}>
                        {from
                          ? t(($) => $.studio.availabilityStartInvalid)
                          : t(($) => $.studio.availabilityEndInvalid)}
                      </FieldError>
                    )}
                  </Field>
                );
              }}
            </form.Field>
          ))}
        </FieldGroup>
      </form>
      <DialogFooter>
        <Button variant="outline" onPress={onClose}>
          {t(($) => $.studio.cancel)}
        </Button>
        <Button type="submit" form="availability-period-draft">
          {t(($) => $.studio.availabilitySetHours)}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
