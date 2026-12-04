import { Link as AriaLink } from "react-aria-components";
import { useRef, useState } from "react";
import { useLoaderData, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { AuthLayout } from "./auth-layout";
import { continueAfterMfa, verifyTotp } from "./mfa";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";

export function MfaPage() {
  const factors = useLoaderData({ from: "/mfa" });
  const { next } = useSearch({ from: "/mfa" });
  const { t } = useTranslation();
  const navigate = useNavigate();
  const formElement = useRef<HTMLFormElement>(null);
  const [failed, setFailed] = useState(false);
  const [verified, setVerified] = useState(false);
  const [reading, setReading] = useState(false);
  async function continueToAccount() {
    setReading(true);
    setFailed(false);
    try {
      const to = await continueAfterMfa();
      if (to === "/account" && next) await navigate({ href: next, replace: true });
      else if (to === "/account")
        await navigate({
          to,
          replace: true,
          state: (current) => ({ ...current, chooseWorkspace: true }),
        });
      else await navigate({ to, replace: true });
    } catch {
      setFailed(true);
    } finally {
      setReading(false);
    }
  }
  const form = useForm({
    defaultValues: { code: "", factorId: factors.length === 1 ? factors[0].id : "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ value }) => {
      setFailed(false);
      try {
        await verifyTotp(value.factorId, value.code);
      } catch {
        setFailed(true);
        requestAnimationFrame(() =>
          formElement.current?.querySelector<HTMLInputElement>("#mfa-code")?.focus(),
        );
        return;
      }
      setVerified(true);
      form.reset();
      await continueToAccount();
    },
  });
  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <div>
          <h1 id="mfa-title">{t(($) => $.auth.mfaTitle)}</h1>
          <p className="mt-1 text-muted-foreground">{t(($) => $.auth.mfaDescription)}</p>
        </div>
        {factors.length === 0 ? (
          <Alert>
            <AlertDescription>{t(($) => $.auth.mfaNoFactor)}</AlertDescription>
          </Alert>
        ) : verified ? (
          <div className="flex flex-col gap-4">
            {failed && (
              <Alert variant="destructive">
                <AlertDescription>{t(($) => $.auth.mfaReadError)}</AlertDescription>
              </Alert>
            )}
            <Button
              isDisabled={reading}
              onPress={() => {
                void continueToAccount();
              }}
            >
              {t(($) => $.auth.retry)}
            </Button>
          </div>
        ) : (
          <form
            ref={formElement}
            aria-labelledby="mfa-title"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <FieldGroup className="gap-4">
              {factors.length > 1 && (
                <form.Field
                  name="factorId"
                  validators={{
                    onDynamic: z.string().min(
                      1,
                      t(($) => $.auth.mfaChooseFactor),
                    ),
                  }}
                >
                  {(field) => (
                    <Field
                      className="gap-1"
                      data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                    >
                      <FieldLabel htmlFor="mfa-factor">{t(($) => $.auth.mfaFactor)}</FieldLabel>
                      <NativeSelect
                        id="mfa-factor"
                        name="factorId"
                        required
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        onBlur={field.handleBlur}
                        aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                        aria-describedby={
                          field.state.meta.errors.length ? "mfa-factor-error" : undefined
                        }
                      >
                        <NativeSelectOption value="">
                          {t(($) => $.auth.mfaChooseFactor)}
                        </NativeSelectOption>
                        {factors.map((factor, index) => (
                          <NativeSelectOption key={factor.id} value={factor.id}>
                            {factor.friendly_name ||
                              t(($) => $.auth.mfaFactorNumber, { number: index + 1 })}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <FieldError
                        id="mfa-factor-error"
                        errors={field.state.meta.isTouched ? field.state.meta.errors : []}
                      />
                    </Field>
                  )}
                </form.Field>
              )}
              <form.Field
                name="code"
                validators={{
                  onDynamic: z.string().regex(
                    /^\d{6}$/,
                    t(($) => $.auth.mfaCodeInvalid),
                  ),
                }}
              >
                {(field) => {
                  const invalid =
                    failed || (field.state.meta.isTouched && !field.state.meta.isValid);
                  return (
                    <Field className="gap-1" data-invalid={invalid}>
                      <FieldLabel htmlFor="mfa-code">{t(($) => $.auth.mfaCode)}</FieldLabel>
                      <Input
                        id="mfa-code"
                        name="code"
                        className="tabular-nums"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        required
                        value={field.state.value}
                        onChange={(event) => {
                          setFailed(false);
                          field.handleChange(event.target.value);
                        }}
                        onBlur={field.handleBlur}
                        aria-invalid={invalid}
                        aria-describedby={invalid ? "mfa-code-error" : undefined}
                      />
                      <FieldError
                        id="mfa-code-error"
                        className="text-[0.8125rem]/normal"
                        errors={invalid ? field.state.meta.errors : []}
                      >
                        {failed ? t(($) => $.auth.mfaError) : undefined}
                      </FieldError>
                    </Field>
                  );
                }}
              </form.Field>
              <form.Subscribe selector={(state) => state.isSubmitting}>
                {(pending) => (
                  <Button type="submit" isDisabled={pending}>
                    {t(($) => $.auth.verify)}
                  </Button>
                )}
              </form.Subscribe>
            </FieldGroup>
          </form>
        )}
        <div className="flex min-h-8 justify-end">
          <AriaLink href="/login">{t(($) => $.auth.backLogin)}</AriaLink>
        </div>
      </div>
    </AuthLayout>
  );
}

export function MfaErrorPage() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <h1>{t(($) => $.auth.mfaTitle)}</h1>
        <Alert variant="destructive">
          <AlertDescription>{t(($) => $.auth.mfaLoadError)}</AlertDescription>
        </Alert>
        <Button
          onPress={() => {
            void router.invalidate();
          }}
        >
          {t(($) => $.auth.retry)}
        </Button>
        <AriaLink href="/login">{t(($) => $.auth.backLogin)}</AriaLink>
      </div>
    </AuthLayout>
  );
}
