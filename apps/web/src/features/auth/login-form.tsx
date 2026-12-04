import { Link as AriaLink } from "react-aria-components";
// Adapted from @shadcn/login-02 (aria-rhea), installed with shadcn 4.23.0.
import { useRef, useState } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { isAuthError } from "@supabase/supabase-js";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@ftksaas/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@ftksaas/ui/components/field";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Input } from "@ftksaas/ui/components/input";

export function LoginForm({
  onPassword,
  onGoogle,
}: {
  onPassword: (values: { email: string; password: string }) => Promise<void>;
  onGoogle: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const requestActive = useRef(false);
  const formElement = useRef<HTMLFormElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const [failure, setFailure] = useState<"credentials" | "retry">();
  const [googlePending, setGooglePending] = useState(false);
  const fieldSpacing =
    failure === "credentials" ? "gap-1" : "gap-1 pb-1 has-[>[data-slot=field-error]]:pb-0";
  const form = useForm({
    defaultValues: { email: "", password: "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ value }) => {
      if (requestActive.current) return;
      requestActive.current = true;
      setFailure(undefined);
      try {
        await onPassword(value);
      } catch (error) {
        if (isAuthError(error) && error.code === "invalid_credentials") {
          setFailure("credentials");
          requestAnimationFrame(() => passwordInput.current?.select());
        } else {
          setFailure("retry");
        }
      } finally {
        requestActive.current = false;
      }
    },
  });
  async function googleLogin() {
    if (requestActive.current) return;
    requestActive.current = true;
    setFailure(undefined);
    setGooglePending(true);
    try {
      await onGoogle();
    } catch {
      setFailure("retry");
    } finally {
      requestActive.current = false;
      setGooglePending(false);
    }
  }
  return (
    <form
      ref={formElement}
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-4">
        <div>
          <h1>{t(($) => $.auth.loginTitle)}</h1>
          <p className="mt-1 text-muted-foreground">{t(($) => $.auth.loginDescription)}</p>
        </div>
        <form.Field name="email" validators={{ onDynamic: z.email(t(($) => $.auth.invalidEmail)) }}>
          {(field) => (
            <Field
              data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
              className={fieldSpacing}
            >
              <FieldLabel htmlFor="email">{t(($) => $.auth.email)}</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                placeholder="ad@ornek.test"
                spellCheck={false}
                enterKeyHint="next"
                required
                value={field.state.value}
                onChange={(e) => {
                  setFailure(undefined);
                  field.handleChange(e.target.value);
                }}
                onBlur={field.handleBlur}
                aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                aria-describedby={field.state.meta.errors.length ? "email-error" : undefined}
              />
              <FieldError
                id="email-error"
                className="text-[0.8125rem]/normal"
                errors={field.state.meta.isTouched ? field.state.meta.errors : []}
              />
            </Field>
          )}
        </form.Field>
        <form.Field
          name="password"
          validators={{
            onDynamic: z.string().min(
              1,
              t(($) => $.auth.requiredPassword),
            ),
          }}
        >
          {(field) => (
            <Field
              data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
              className={fieldSpacing}
            >
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="password">{t(($) => $.auth.password)}</FieldLabel>
                <AriaLink href="/forgot-password">{t(($) => $.auth.forgot)}</AriaLink>
              </div>
              <Input
                ref={passwordInput}
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                enterKeyHint="go"
                required
                value={field.state.value}
                onChange={(e) => {
                  setFailure(undefined);
                  field.handleChange(e.target.value);
                }}
                onBlur={field.handleBlur}
                aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                aria-describedby={field.state.meta.errors.length ? "password-error" : undefined}
              />
              <FieldError
                id="password-error"
                className="text-[0.8125rem]/normal"
                errors={field.state.meta.isTouched ? field.state.meta.errors : []}
              />
            </Field>
          )}
        </form.Field>
        {failure === "credentials" ? (
          <p role="alert" className="text-[0.8125rem]/normal text-destructive">
            {t(($) => $.auth.invalidCredentials)}
          </p>
        ) : failure === "retry" ? (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.auth.loginError)}</AlertDescription>
          </Alert>
        ) : null}
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <Button type="submit" isDisabled={pending || googlePending}>
              {pending ? t(($) => $.auth.pending) : t(($) => $.auth.login)}
            </Button>
          )}
        </form.Subscribe>
        <FieldSeparator className="h-[1.21875rem]">{t(($) => $.auth.or)}</FieldSeparator>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <Button
              variant="outline"
              type="button"
              isDisabled={pending || googlePending}
              onPress={() => {
                void googleLogin();
              }}
            >
              {t(($) => $.auth.google)}
            </Button>
          )}
        </form.Subscribe>
        <FieldDescription className="text-center">
          {t(($) => $.auth.noAccount)} <AriaLink href="/signup">{t(($) => $.auth.signup)}</AriaLink>
        </FieldDescription>
      </FieldGroup>
    </form>
  );
}
