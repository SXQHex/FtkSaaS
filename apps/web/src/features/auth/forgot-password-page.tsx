import { Link as AriaLink } from "react-aria-components";
import { useRef, useState } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { AuthLayout } from "./auth-layout";
import { requestPasswordReset } from "./password-recovery";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const form = useForm({
    defaultValues: { email: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    onSubmitInvalid: () => {
      requestAnimationFrame(() => emailInput.current?.focus());
    },
    onSubmit: async ({ value }) => {
      setFailed(false);
      try {
        await requestPasswordReset(value.email);
        setSent(true);
        form.reset();
        requestAnimationFrame(() => resultHeading.current?.focus());
      } catch {
        setFailed(true);
      }
    },
  });
  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <div>
          <h1 ref={resultHeading} tabIndex={sent ? -1 : undefined}>
            {sent ? t(($) => $.auth.checkEmail) : t(($) => $.auth.forgotTitle)}
          </h1>
          <p className="mt-1 text-muted-foreground" role={sent ? "status" : undefined}>
            {sent
              ? `${t(($) => $.auth.recoveryNotice)} ${t(($) => $.auth.recoveryLinkExpiry)}`
              : t(($) => $.auth.forgotDescription)}
          </p>
        </div>
        {!sent && (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <FieldGroup className="gap-4">
              <form.Field
                name="email"
                validators={{ onDynamic: z.email(t(($) => $.auth.invalidEmail)) }}
              >
                {(field) => (
                  <Field
                    className="gap-1 pb-1 has-[>[data-slot=field-error]]:pb-0"
                    data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                  >
                    <FieldLabel htmlFor="recovery-email">{t(($) => $.auth.email)}</FieldLabel>
                    <Input
                      ref={emailInput}
                      id="recovery-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                      aria-describedby={
                        field.state.meta.errors.length ? "recovery-email-error" : undefined
                      }
                    />
                    <FieldError
                      id="recovery-email-error"
                      className="text-[0.8125rem]/normal"
                      errors={field.state.meta.isTouched ? field.state.meta.errors : []}
                    />
                  </Field>
                )}
              </form.Field>
              {failed && (
                <Alert variant="destructive">
                  <AlertDescription>{t(($) => $.auth.recoveryError)}</AlertDescription>
                </Alert>
              )}
              <form.Subscribe selector={(state) => state.isSubmitting}>
                {(pending) => (
                  <Button type="submit" isDisabled={pending}>
                    {t(($) => $.auth.sendLink)}
                  </Button>
                )}
              </form.Subscribe>
            </FieldGroup>
          </form>
        )}
        {sent ? (
          <LinkButton href="/login" variant="outline" className="self-start">
            {t(($) => $.auth.backLogin)}
          </LinkButton>
        ) : (
          <p>
            <AriaLink href="/login">{t(($) => $.auth.backLogin)}</AriaLink>
          </p>
        )}
      </div>
    </AuthLayout>
  );
}
