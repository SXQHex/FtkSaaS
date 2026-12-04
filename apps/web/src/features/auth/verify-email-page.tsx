import { Link as AriaLink } from "react-aria-components";
import { useRef, useState } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useLoaderData } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { AuthLayout } from "./auth-layout";
import { resendVerification } from "./verification";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function VerifyEmailPage() {
  const { t } = useTranslation();
  const confirmed = useLoaderData({ from: "/verify-email" });
  return (
    <AuthLayout>
      {confirmed ? (
        <div className="flex flex-col gap-4">
          <div>
            <h1>{t(($) => $.auth.verifiedEmailTitle)}</h1>
            <p className="mt-1 text-muted-foreground">
              {t(($) => $.auth.verifiedEmailDescription)}
            </p>
          </div>
          <LinkButton className="self-start" href="/account">
            {t(($) => $.auth.account)}
          </LinkButton>
        </div>
      ) : (
        <PendingVerification />
      )}
    </AuthLayout>
  );
}

function PendingVerification() {
  const { t } = useTranslation();
  const [requesting, setRequesting] = useState(false);
  const [result, setResult] = useState<"idle" | "sent" | "failed">("idle");
  const emailInput = useRef<HTMLInputElement>(null);
  const form = useForm({
    defaultValues: { email: "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    onSubmitInvalid: () => {
      requestAnimationFrame(() => emailInput.current?.focus());
    },
    onSubmit: async ({ value }) => {
      setResult("idle");
      try {
        await resendVerification(value.email);
        setResult("sent");
      } catch {
        setResult("failed");
      }
    },
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1>{t(($) => $.auth.verifyEmailTitle)}</h1>
        <p className="mt-1 text-muted-foreground">{t(($) => $.auth.verifyEmailDescription)}</p>
      </div>
      <div className="flex flex-col gap-3">
        {!requesting ? (
          <div className="flex justify-end">
            <Button variant="outline" onPress={() => setRequesting(true)}>
              {t(($) => $.auth.resend)}
            </Button>
          </div>
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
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
                    <FieldLabel htmlFor="verify-email">{t(($) => $.auth.email)}</FieldLabel>
                    <Input
                      ref={emailInput}
                      id="verify-email"
                      autoFocus
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                      aria-describedby={
                        field.state.meta.errors.length ? "verify-email-error" : undefined
                      }
                    />
                    <FieldError
                      id="verify-email-error"
                      className="text-[0.8125rem]/normal"
                      errors={field.state.meta.isTouched ? field.state.meta.errors : []}
                    />
                  </Field>
                )}
              </form.Field>
              <form.Subscribe selector={(state) => state.isSubmitting}>
                {(pending) => (
                  <Button variant="outline" type="submit" isDisabled={pending}>
                    {t(($) => $.auth.resend)}
                  </Button>
                )}
              </form.Subscribe>
            </FieldGroup>
          </form>
        )}
        {result === "sent" && (
          <p role="status" className="text-[0.8125rem]/normal text-muted-foreground">
            {t(($) => $.auth.verificationNotice)}
          </p>
        )}
        {result === "failed" && (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.auth.recoveryError)}</AlertDescription>
          </Alert>
        )}
        <p>
          <AriaLink href="/login">{t(($) => $.auth.backLogin)}</AriaLink>
        </p>
      </div>
    </div>
  );
}
