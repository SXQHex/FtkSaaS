import { Link as AriaLink } from "react-aria-components";
import { useRef, useState } from "react";
import { revalidateLogic, useForm, useStore } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";

const minimumPasswordLength = 8;

function hasRequiredPasswordCharacters(value: string) {
  return /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value);
}

function SignupPasswordHints({ value }: { value: string }) {
  const { t } = useTranslation();
  const rules = [
    {
      label: t(($) => $.auth.signupPasswordLength, { length: minimumPasswordLength }),
      met: value.length >= minimumPasswordLength,
    },
    {
      label: t(($) => $.auth.signupPasswordCharacters),
      met: hasRequiredPasswordCharacters(value),
    },
  ];
  return (
    <ul
      id="signup-password-rules"
      role="list"
      className="grid list-none gap-1 text-[0.8125rem]/normal text-muted-foreground"
    >
      {rules.map(({ label, met }) => (
        <li key={label} data-met={met} className="data-[met=true]:text-foreground">
          <span aria-hidden="true">{met ? "● " : "○ "}</span>
          {label}
          {met && <span className="sr-only"> {t(($) => $.auth.signupPasswordRuleMet)}</span>}
        </li>
      ))}
    </ul>
  );
}

export function SignupForm({
  onPassword,
  onGoogle,
}: {
  onPassword: (values: { name: string; email: string; password: string }) => Promise<void>;
  onGoogle: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const formElement = useRef<HTMLFormElement>(null);
  const requestActive = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [googlePending, setGooglePending] = useState(false);
  const fields = [
    {
      name: "name",
      id: "name",
      label: t(($) => $.auth.signupName),
      type: "text",
      autoComplete: "name",
    },
    {
      name: "email",
      id: "email",
      label: t(($) => $.auth.email),
      type: "email",
      autoComplete: "email",
    },
    {
      name: "password",
      id: "password",
      label: t(($) => $.auth.password),
      type: "password",
      autoComplete: "new-password",
    },
    {
      name: "confirmation",
      id: "confirm-password",
      label: t(($) => $.auth.signupConfirmPassword),
      type: "password",
      autoComplete: "new-password",
    },
  ] as const;
  const schema = z
    .object({
      name: z
        .string()
        .trim()
        .min(
          1,
          t(($) => $.auth.signupRequiredName),
        ),
      email: z
        .string()
        .trim()
        .pipe(z.email(t(($) => $.auth.invalidEmail))),
      password: z.string().refine(
        (value) => value.length >= minimumPasswordLength && hasRequiredPasswordCharacters(value),
        t(($) => $.auth.signupPasswordRules),
      ),
      confirmation: z.string().min(
        1,
        t(($) => $.auth.signupConfirmDescription),
      ),
    })
    .refine(({ password, confirmation }) => !confirmation || password === confirmation, {
      path: ["confirmation"],
      message: t(($) => $.auth.signupPasswordMismatch),
    });
  const form = useForm({
    defaultValues: { name: "", email: "", password: "", confirmation: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ value }) => {
      if (requestActive.current) return;
      requestActive.current = true;
      setFailure(null);
      try {
        await onPassword({
          name: value.name.trim(),
          email: value.email.trim(),
          password: value.password,
        });
      } catch (error) {
        const weak =
          error && typeof error === "object" && "code" in error && error.code === "weak_password";
        setFailure(
          error instanceof Error && error.message === "ACCOUNT_EXISTS"
            ? t(($) => $.auth.signupExisting)
            : weak
              ? t(($) => $.auth.signupWeakPassword)
              : t(($) => $.auth.signupError),
        );
      } finally {
        requestActive.current = false;
      }
    },
  });
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  const busy = submitting || googlePending;

  async function googleSignup() {
    if (requestActive.current) return;
    requestActive.current = true;
    setGooglePending(true);
    setFailure(null);
    try {
      await onGoogle();
    } catch {
      setFailure(t(($) => $.auth.loginError));
    } finally {
      requestActive.current = false;
      setGooglePending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1>{t(($) => $.auth.signupTitle)}</h1>
        <p className="mt-1 text-muted-foreground">{t(($) => $.auth.signupDescription)}</p>
      </div>
      <form
        ref={formElement}
        noValidate
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup className="gap-4">
          {fields.map(({ name, id, label, type, autoComplete }) => (
            <form.Field key={name} name={name}>
              {(field) => {
                const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
                const errorId = `${id}-error`;
                const showRules = name === "password";
                const describedBy = [invalid && errorId, showRules && "signup-password-rules"]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <Field
                    className={
                      showRules ? "gap-1" : "gap-1 pb-1 has-[>[data-slot=field-error]]:pb-0"
                    }
                    data-invalid={invalid}
                  >
                    <FieldLabel htmlFor={id}>{label}</FieldLabel>
                    <Input
                      ref={(element) => {
                        element?.setCustomValidity(
                          invalid ? (field.state.meta.errors[0]?.message ?? "") : "",
                        );
                      }}
                      id={id}
                      name={name}
                      type={type}
                      autoComplete={autoComplete}
                      enterKeyHint={name === "confirmation" ? "go" : "next"}
                      spellCheck={type === "email" ? false : undefined}
                      required
                      readOnly={busy}
                      value={field.state.value}
                      onChange={(event) => {
                        setFailure(null);
                        field.handleChange(event.target.value);
                      }}
                      onBlur={field.handleBlur}
                      aria-invalid={invalid}
                      aria-describedby={describedBy || undefined}
                    />
                    {showRules && <SignupPasswordHints value={field.state.value} />}
                    <FieldError
                      id={errorId}
                      className="text-[0.8125rem]/normal"
                      errors={invalid ? field.state.meta.errors : []}
                    />
                  </Field>
                );
              }}
            </form.Field>
          ))}
          {failure && (
            <Alert variant="destructive">
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" isDisabled={busy}>
            {submitting ? t(($) => $.auth.signupPending) : t(($) => $.auth.signupSubmit)}
          </Button>
        </FieldGroup>
      </form>
      <FieldSeparator>{t(($) => $.auth.signupOr)}</FieldSeparator>
      <Button variant="outline" isDisabled={busy} onPress={() => void googleSignup()}>
        <img src="/google.svg" alt="" className="size-4" />
        {t(($) => $.auth.signupGoogle)}
      </Button>
      <FieldDescription className="text-center">
        {t(($) => $.auth.signupHaveAccount)}{" "}
        <AriaLink href="/login">{t(($) => $.auth.login)}</AriaLink>
      </FieldDescription>
    </div>
  );
}
