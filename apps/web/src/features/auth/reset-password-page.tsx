import { useRef, useState } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { AuthLayout } from "./auth-layout";
import { saveRecoveredPassword } from "./password-recovery";
import { accountQuery } from "./account-query";
import { queryClient } from "../../lib/query-client";
import { PasswordAdvice } from "../../components/password-advice";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const formElement = useRef<HTMLFormElement>(null);
  const [result, setResult] = useState<"editing" | "expired" | "saved" | "saved-read-error">(
    "editing",
  );
  const [failure, setFailure] = useState<"weak" | "retry">();
  const schema = z
    .object({
      password: z.string().min(
        1,
        t(($) => $.auth.requiredPassword),
      ),
      confirm: z.string().min(
        1,
        t(($) => $.auth.requiredPasswordConfirmation),
      ),
    })
    .refine(({ password, confirm }) => !password || !confirm || password === confirm, {
      path: ["confirm"],
      message: t(($) => $.auth.passwordMismatch),
    });
  const form = useForm({
    defaultValues: { password: "", confirm: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ value }) => {
      setFailure(undefined);
      let nativeUserId: string;
      try {
        nativeUserId = await saveRecoveredPassword(value.password);
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
        if (
          (error instanceof Error && error.message === "RECOVERY_REQUIRED") ||
          isAuthSessionMissingError(error) ||
          code === "session_expired" ||
          code === "session_not_found"
        ) {
          form.reset();
          setResult("expired");
        } else if (code === "weak_password") {
          setFailure("weak");
          requestAnimationFrame(() =>
            formElement.current?.querySelector<HTMLInputElement>("#new-password")?.focus(),
          );
        } else {
          setFailure("retry");
        }
        return;
      }
      setResult("saved");
      form.reset();
      try {
        await queryClient.query({
          ...accountQuery(nativeUserId),
          staleTime: 0,
          networkMode: "always",
        });
      } catch {
        setResult("saved-read-error");
      }
    },
  });
  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <div>
          <h1>{t(($) => $.auth.resetTitle)}</h1>
          <p className="mt-1 text-muted-foreground">{t(($) => $.auth.resetDescription)}</p>
        </div>
        {result === "editing" ? (
          <form
            ref={formElement}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void form.handleSubmit();
            }}
          >
            <FieldGroup className="gap-4">
              <form.Field name="password">
                {(field) => {
                  const weak = failure === "weak";
                  const invalid = weak || (field.state.meta.isTouched && !field.state.meta.isValid);
                  return (
                    <Field className="gap-1" data-invalid={invalid}>
                      <FieldLabel htmlFor="new-password">{t(($) => $.auth.newPassword)}</FieldLabel>
                      <Input
                        id="new-password"
                        name="password"
                        type="password"
                        autoComplete="new-password"
                        required
                        value={field.state.value}
                        onChange={(event) => {
                          setFailure(undefined);
                          field.handleChange(event.target.value);
                        }}
                        onBlur={field.handleBlur}
                        aria-invalid={invalid}
                        aria-describedby={
                          invalid ? "new-password-error new-password-advice" : "new-password-advice"
                        }
                      />
                      <PasswordAdvice id="new-password-advice" password={field.state.value} />
                      <FieldError
                        id="new-password-error"
                        className="text-[0.8125rem]/normal"
                        errors={invalid ? field.state.meta.errors : []}
                      >
                        {weak ? t(($) => $.auth.signupWeakPassword) : undefined}
                      </FieldError>
                    </Field>
                  );
                }}
              </form.Field>
              <form.Field name="confirm">
                {(field) => (
                  <Field
                    className="gap-1 pb-1 has-[>[data-slot=field-error]]:pb-0"
                    data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                  >
                    <FieldLabel htmlFor="confirm-password">
                      {t(($) => $.auth.confirmPassword)}
                    </FieldLabel>
                    <Input
                      id="confirm-password"
                      name="confirm"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                      aria-describedby={
                        field.state.meta.errors.length ? "confirm-password-error" : undefined
                      }
                    />
                    <FieldError
                      id="confirm-password-error"
                      className="text-[0.8125rem]/normal"
                      errors={field.state.meta.isTouched ? field.state.meta.errors : []}
                    />
                  </Field>
                )}
              </form.Field>
              {failure === "retry" && (
                <Alert variant="destructive">
                  <AlertDescription>{t(($) => $.auth.passwordError)}</AlertDescription>
                </Alert>
              )}
              <form.Subscribe selector={(state) => state.isSubmitting}>
                {(pending) => (
                  <Button type="submit" isDisabled={pending}>
                    {t(($) => $.auth.savePassword)}
                  </Button>
                )}
              </form.Subscribe>
            </FieldGroup>
          </form>
        ) : result === "expired" ? (
          <>
            <Alert variant="destructive">
              <AlertDescription>{t(($) => $.auth.recoveryExpired)}</AlertDescription>
            </Alert>
            <LinkButton href="/forgot-password">
              {t(($) => $.auth.requestNewRecoveryLink)}
            </LinkButton>
          </>
        ) : (
          <>
            <Alert role="status">
              <AlertDescription>
                {result === "saved"
                  ? t(($) => $.auth.passwordSaved)
                  : t(($) => $.auth.passwordSavedReadError)}
              </AlertDescription>
            </Alert>
            <LinkButton href="/account">{t(($) => $.auth.account)}</LinkButton>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
