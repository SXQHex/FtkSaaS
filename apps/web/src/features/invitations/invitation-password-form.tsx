import { useRef, useState } from "react";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@ftksaas/ui/components/input-group";
import { BackendError } from "../../lib/backend";
import { setInvitationPassword } from "./invitation-password";

export function InvitationPasswordForm({ email }: { email: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  const [failure, setFailure] = useState<"weak" | "retry">();
  const passwordSchema = z
    .string()
    .min(
      8,
      t(($) => $.invitation.passwordNeedsLength),
    )
    .regex(
      /[A-Z]/,
      t(($) => $.invitation.passwordNeedsUppercase),
    )
    .regex(
      /[a-z]/,
      t(($) => $.invitation.passwordNeedsLowercase),
    )
    .regex(
      /[0-9]/,
      t(($) => $.invitation.passwordNeedsNumber),
    );
  const form = useForm({
    defaultValues: { password: "" },
    validators: { onChange: z.object({ password: passwordSchema }) },
    onSubmitInvalid: () => {
      requestAnimationFrame(() => input.current?.focus());
    },
    onSubmit: async ({ value }) => {
      setFailure(undefined);
      try {
        await setInvitationPassword(value.password);
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
        if (code === "weak_password") {
          setFailure("weak");
          requestAnimationFrame(() => input.current?.focus());
          return;
        }
        setFailure("retry");
        // The link closed, or this address got an account meanwhile: show the current step.
        if (
          error instanceof BackendError &&
          ["INVITATION_UNAVAILABLE", "INVALID_STATE_TRANSITION"].includes(error.code)
        )
          await router.invalidate();
      }
    },
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <Field className="gap-1">
          <FieldLabel htmlFor="invite-email">{t(($) => $.invitation.email)}</FieldLabel>
          <Input
            id="invite-email"
            name="email"
            type="email"
            autoComplete="username"
            value={email}
            readOnly
          />
        </Field>
        <form.Field name="password">
          {(field) => {
            const weak = failure === "weak";
            // The rules stay neutral until the person leaves the field, then name what is missing.
            const missing = passwordSchema.safeParse(field.state.value).error?.issues ?? [];
            const invalid = weak || (field.state.meta.isBlurred && missing.length > 0);
            return (
              <Field className="gap-1" data-invalid={invalid}>
                <FieldLabel htmlFor="invite-password">{t(($) => $.auth.password)}</FieldLabel>
                <InputGroup variant="outline-subtle" className="h-9">
                  <InputGroupInput
                    ref={input}
                    id="invite-password"
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="done"
                    required
                    value={field.state.value}
                    onChange={(event) => {
                      setFailure(undefined);
                      field.handleChange(event.target.value);
                    }}
                    onBlur={field.handleBlur}
                    onKeyDown={(event) => {
                      // A passive button also blocks Enter; answer it with what is missing.
                      if (event.key === "Enter") field.handleBlur();
                    }}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? "invite-password-error" : "invite-password-rules"}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      className="text-foreground"
                      aria-controls="invite-password"
                      onPress={() => setVisible((value) => !value)}
                    >
                      {visible
                        ? t(($) => $.invitation.hidePassword)
                        : t(($) => $.invitation.showPassword)}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {!invalid && (
                  <p
                    id="invite-password-rules"
                    className="text-[0.8125rem]/normal text-muted-foreground"
                  >
                    {t(($) => $.auth.signupPasswordRules)}
                  </p>
                )}
                <FieldError
                  id="invite-password-error"
                  className="text-[0.8125rem]/normal"
                  errors={invalid ? missing : []}
                >
                  {weak ? t(($) => $.auth.signupWeakPassword) : undefined}
                </FieldError>
              </Field>
            );
          }}
        </form.Field>
        {failure === "retry" && (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.invitation.passwordError)}</AlertDescription>
          </Alert>
        )}
        <form.Subscribe selector={(state) => [state.isSubmitting, state.values.password] as const}>
          {([pending, password]) => (
            <Button
              type="submit"
              isDisabled={pending || !passwordSchema.safeParse(password).success}
            >
              {pending
                ? t(($) => $.invitation.passwordPending)
                : t(($) => $.invitation.passwordSubmit)}
            </Button>
          )}
        </form.Subscribe>
      </FieldGroup>
    </form>
  );
}
