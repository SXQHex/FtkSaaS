import { useForm } from "@tanstack/react-form";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@ftksaas/ui/components/button";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";

const financeScope = z.object({ currency: z.string().regex(/^[A-Z]{3}$/) });

export function MemberFinanceScope({
  personLabel,
  currencies,
  onClose,
  onSelect,
}: {
  personLabel: string;
  currencies: string[];
  onClose: () => void;
  onSelect: (currency: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const form = useForm({
    defaultValues: { currency: "" },
    validators: { onSubmit: financeScope },
    onSubmit: ({ value }) => onSelect(value.currency),
  });

  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetHeader>
        <SheetTitle>{t(($) => $.memberProfile.actions.collect)}</SheetTitle>
        <SheetDescription>{personLabel}</SheetDescription>
      </SheetHeader>
      <form
        className="flex flex-col gap-4 px-4"
        method="post"
        aria-label={t(($) => $.finance.currency)}
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.Field name="currency">
            {(field) => {
              const invalid = field.state.meta.errors.length > 0;
              return (
                <Field data-invalid={invalid || undefined}>
                  <FieldLabel htmlFor={id}>{t(($) => $.finance.currency)}</FieldLabel>
                  <Input
                    id={id}
                    name={field.name}
                    value={field.state.value}
                    autoComplete="off"
                    list={currencies.length ? id + "-currencies" : undefined}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? id + "-error" : undefined}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.currentTarget.value)}
                  />
                  {!!currencies.length && (
                    <datalist id={id + "-currencies"}>
                      {currencies.map((currency) => (
                        <option key={currency} value={currency} />
                      ))}
                    </datalist>
                  )}
                  {invalid && (
                    <FieldError id={id + "-error"}>
                      {t(($) => $.memberProfile.currencyInvalid)}
                    </FieldError>
                  )}
                </Field>
              );
            }}
          </form.Field>
        </FieldGroup>
        <SheetFooter className="px-0">
          <Button variant="outline" onPress={onClose}>
            {t(($) => $.memberProfile.close)}
          </Button>
          <Button type="submit">{t(($) => $.finance.read)}</Button>
        </SheetFooter>
      </form>
    </Sheet>
  );
}
