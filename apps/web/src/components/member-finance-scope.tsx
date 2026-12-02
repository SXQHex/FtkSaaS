import { useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@ftksaas/ui/components/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";

const financeScope = z.object({ currency: z.string().regex(/^[A-Z]{3}$/) });

export function MemberFinanceScope({
  currency,
  disabled,
  onRead,
}: {
  currency: string;
  disabled: boolean;
  onRead: (currency: string) => void;
}) {
  const { t } = useTranslation();
  const form = useForm({
    defaultValues: { currency },
    validators: { onSubmit: financeScope },
    onSubmit: ({ value }) => {
      if (!disabled) onRead(value.currency);
    },
  });

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>{t(($) => $.memberProfile.financeScope)}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          method="post"
          aria-label={t(($) => $.memberProfile.financeScope)}
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <FieldGroup className="flex-row flex-wrap items-start gap-3">
            <form.Field name="currency">
              {(field) => {
                const invalid = field.state.meta.errors.length > 0;
                return (
                  <Field className="max-w-56" data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor="member-finance-currency">
                      {t(($) => $.finance.currency)}
                    </FieldLabel>
                    <Input
                      id="member-finance-currency"
                      name={field.name}
                      value={field.state.value}
                      autoComplete="off"
                      disabled={disabled}
                      aria-invalid={invalid || undefined}
                      aria-describedby={invalid ? "member-currency-error" : undefined}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.currentTarget.value)}
                    />
                    {invalid && (
                      <FieldError id="member-currency-error">
                        {t(($) => $.memberProfile.currencyInvalid)}
                      </FieldError>
                    )}
                  </Field>
                );
              }}
            </form.Field>
            <Button type="submit" className="mt-6" isDisabled={disabled}>
              {t(($) => $.finance.read)}
            </Button>
          </FieldGroup>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">
          {t(($) => $.memberProfile.currencyHint)}
        </p>
      </CardContent>
    </Card>
  );
}
