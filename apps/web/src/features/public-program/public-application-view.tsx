import { useRef, type ReactNode } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Card, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertTitle, AlertDescription } from "@ftksaas/ui/components/alert";
import type { DiscoveredPublicForm } from "./public-discovery";

function fieldAria(id: string, invalid: boolean, description?: string) {
  return {
    "aria-invalid": invalid || undefined,
    "aria-describedby":
      [description, invalid ? `${id}-error` : undefined].filter(Boolean).join(" ") || undefined,
  };
}

export function PublicApplicationView({
  form,
  locked = false,
  focusName = false,
  interests,
  onSubmit,
  botWidget,
  notice,
}: {
  form?: DiscoveredPublicForm;
  locked?: boolean;
  focusName?: boolean;
  interests: { id: string; name: string }[];
  onSubmit?: (data: FormData) => Promise<void>;
  botWidget?: ReactNode;
  notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const formElement = useRef<HTMLFormElement>(null);
  const disabled = locked || !onSubmit || !form || !botWidget;
  const required = new Set(form?.required_fields);
  const contact = form?.contact_requirement ?? "either";
  const draftSchema = z
    .object({
      display_name: z
        .string()
        .trim()
        .refine(
          (name) => name.length >= 3 && name.includes(" "),
          t(($) => $.publicApplication.nameError),
        ),
      email: z
        .string()
        .trim()
        .refine(
          (email) => !email || z.email().safeParse(email).success,
          t(($) => $.publicApplication.emailError),
        ),
      phone: z
        .string()
        .trim()
        .refine(
          (phone) => !phone || phone.replace(/\D/g, "").length >= 10,
          t(($) => $.publicApplication.phoneError),
        ),
      interest: z.string().trim(),
      message: z.string().trim(),
      partner_name: z.string().trim(),
      mode: z.string().trim(),
      level: z.string().trim(),
      consents: z.array(z.boolean()),
    })
    .superRefine((values, context) => {
      const addError = (path: (string | number)[], message: string) =>
        context.addIssue({ code: "custom", path, message });
      if (contact === "phone" && !values.phone)
        addError(
          ["phone"],
          t(($) => $.publicApplication.phoneRequired),
        );
      if (contact === "email" && !values.email)
        addError(
          ["email"],
          t(($) => $.publicApplication.emailRequired),
        );
      if (contact === "either" && !values.email && !values.phone)
        addError(
          ["email"],
          t(($) => $.publicApplication.contactError),
        );
      for (const field of required) {
        if (!values[field])
          addError(
            [field],
            t(($) => $.publicApplication.fieldRequired),
          );
      }
      form?.consents.forEach((consent, index) => {
        if (consent.required && !values.consents[index])
          addError(
            ["consents", index],
            t(($) => $.publicApplication.consentError),
          );
      });
    });
  const draft = useForm({
    defaultValues: {
      display_name: "",
      email: "",
      phone: "",
      interest: "",
      message: "",
      partner_name: "",
      mode: "",
      level: "",
      consents: form?.consents.map(() => false) ?? [],
    },
    onSubmitMeta: undefined as FormData | undefined,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: draftSchema },
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ meta }) => {
      if (meta && !disabled) await onSubmit?.(meta);
    },
  });
  const identity = [
    {
      name: "display_name",
      id: "public-name",
      label: t(($) => $.publicApplication.nameLabel),
      type: "text",
      autoComplete: "name",
      maxLength: 200,
      required: true,
    },
    {
      name: "email",
      id: "public-email",
      label: t(($) => $.publicApplication.email),
      type: "email",
      autoComplete: "email",
      maxLength: 320,
      required: contact === "email",
    },
    {
      name: "phone",
      id: "public-phone",
      label: t(($) => $.publicApplication.phone),
      type: "tel",
      autoComplete: "tel",
      maxLength: 40,
      required: contact === "phone",
    },
  ] as const;

  return (
    <>
      {(!form || !onSubmit || !botWidget) && (
        <Alert>
          <AlertTitle>{t(($) => $.publicApplication.unavailable)}</AlertTitle>
          <AlertDescription>{t(($) => $.publicApplication.unavailableHint)}</AlertDescription>
        </Alert>
      )}
      {notice}
      <form
        ref={formElement}
        className="[--input:var(--control-outline-border)]"
        method="post"
        noValidate
        aria-labelledby="public-apply-title"
        aria-busy={locked}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) void draft.handleSubmit(new FormData(event.currentTarget));
        }}
      >
        <Card className="gap-0 rounded-xl border py-0 shadow-xs ring-0">
          <CardContent className="px-5 pt-3.5 pb-4">
            <FieldGroup className="grid grid-cols-2 items-start gap-x-4 gap-y-3">
              {identity.map(({ name, id, label, type, autoComplete, maxLength, required }) => (
                <draft.Field key={name} name={name}>
                  {(field) => {
                    const invalid = !field.state.meta.isValid;
                    return (
                      <Field
                        className={name === "display_name" ? "col-span-2 gap-1" : "gap-1"}
                        data-disabled={disabled}
                        data-invalid={invalid}
                      >
                        <FieldLabel htmlFor={id}>{label}</FieldLabel>
                        <Input
                          id={id}
                          name={name}
                          className="rounded-lg"
                          type={type}
                          aria-label={
                            name === "display_name" ? t(($) => $.publicApplication.name) : undefined
                          }
                          autoComplete={autoComplete}
                          autoFocus={name === "display_name" && focusName}
                          autoCapitalize={type === "email" ? "none" : undefined}
                          spellCheck={type === "email" ? false : undefined}
                          inputMode={type === "text" ? undefined : type}
                          maxLength={maxLength}
                          required={required}
                          disabled={disabled}
                          value={field.state.value}
                          onChange={(event) => field.handleChange(event.target.value)}
                          onBlur={field.handleBlur}
                          {...fieldAria(
                            id,
                            invalid,
                            name === "display_name" ? undefined : "public-contact-hint",
                          )}
                        />
                        <FieldError
                          id={`${id}-error`}
                          className="text-xs"
                          errors={field.state.meta.errors}
                        />
                      </Field>
                    );
                  }}
                </draft.Field>
              ))}
              <FieldDescription
                id="public-contact-hint"
                className="col-span-2 leading-[1.125rem]"
                variant="hint"
              >
                {contact === "phone"
                  ? t(($) => $.publicApplication.phoneRequired)
                  : contact === "email"
                    ? t(($) => $.publicApplication.emailRequired)
                    : t(($) => $.publicApplication.contactHint)}
              </FieldDescription>
              <draft.Field name="interest">
                {(field) => {
                  const invalid = !field.state.meta.isValid;
                  const inputProps = {
                    id: "public-interest",
                    name: field.name,
                    required: required.has("interest"),
                    disabled,
                    value: field.state.value,
                    onBlur: field.handleBlur,
                    ...fieldAria("public-interest", invalid),
                  };
                  return (
                    <Field
                      className="col-span-2 gap-1"
                      data-disabled={disabled}
                      data-invalid={invalid}
                    >
                      <FieldLabel htmlFor={inputProps.id}>
                        {t(($) => $.publicApplication.interest)}
                      </FieldLabel>
                      {interests.length ? (
                        <NativeSelect
                          {...inputProps}
                          className="w-full *:data-[slot=native-select]:rounded-lg *:data-[slot=native-select]:pl-3"
                          onChange={(event) => field.handleChange(event.target.value)}
                        >
                          {interests.map((interest) => (
                            <NativeSelectOption key={interest.id} value={interest.name}>
                              {interest.name}
                            </NativeSelectOption>
                          ))}
                          <NativeSelectOption value="">
                            {t(($) => $.publicApplication.unsure)}
                          </NativeSelectOption>
                        </NativeSelect>
                      ) : (
                        <Input
                          {...inputProps}
                          maxLength={1000}
                          className="rounded-lg"
                          onChange={(event) => field.handleChange(event.target.value)}
                        />
                      )}
                      <FieldError
                        id="public-interest-error"
                        className="text-xs"
                        errors={field.state.meta.errors}
                      />
                    </Field>
                  );
                }}
              </draft.Field>
              <draft.Field name="message">
                {(field) => {
                  const invalid = !field.state.meta.isValid;
                  return (
                    <Field
                      className="col-span-2 gap-1"
                      data-disabled={disabled}
                      data-invalid={invalid}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel htmlFor="public-message">
                          {t(($) => $.publicApplication.message)}
                        </FieldLabel>
                        <span
                          id="public-message-count"
                          className="text-xs text-muted-foreground tabular-nums"
                        >
                          {t(($) => $.publicApplication.messageCount, {
                            length: field.state.value.length,
                          })}
                        </span>
                      </div>
                      <Textarea
                        id="public-message"
                        name={field.name}
                        className="field-sizing-fixed resize-y rounded-lg border-input bg-transparent px-3 py-2 text-sm leading-[normal] shadow-xs"
                        rows={3}
                        maxLength={500}
                        required={required.has("message")}
                        disabled={disabled}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        onBlur={field.handleBlur}
                        placeholder={t(($) => $.publicApplication.messagePlaceholder)}
                        {...fieldAria("public-message", invalid, "public-message-count")}
                      />
                      <FieldError
                        id="public-message-error"
                        className="text-xs"
                        errors={field.state.meta.errors}
                      />
                    </Field>
                  );
                }}
              </draft.Field>
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="public-website">{t(($) => $.publicApplication.website)}</label>
                <Input
                  id="public-website"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  disabled={disabled}
                />
              </div>
              {(["partner_name", "mode", "level"] as const)
                .filter((name) => required.has(name))
                .map((name) => (
                  <draft.Field name={name} key={name}>
                    {(field) => {
                      const id = `public-${name}`;
                      const invalid = !field.state.meta.isValid;
                      return (
                        <Field
                          className="col-span-2 gap-1"
                          data-disabled={disabled}
                          data-invalid={invalid}
                        >
                          <FieldLabel htmlFor={id}>
                            {t(($) => $.publicApplication[name])}
                          </FieldLabel>
                          <Input
                            id={id}
                            name={name}
                            required
                            maxLength={200}
                            className="rounded-lg"
                            disabled={disabled}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                            onBlur={field.handleBlur}
                            {...fieldAria(id, invalid)}
                          />
                          <FieldError
                            id={`${id}-error`}
                            className="text-xs"
                            errors={field.state.meta.errors}
                          />
                        </Field>
                      );
                    }}
                  </draft.Field>
                ))}
              {!form && (
                <Field orientation="horizontal" className="col-span-2" data-disabled>
                  <Checkbox
                    id="public-consent"
                    name="consent"
                    isDisabled
                    aria-label={t(($) => $.publicApplication.consentUnavailable)}
                  />
                  <FieldLabel htmlFor="public-consent">
                    {t(($) => $.publicApplication.consentUnavailable)}
                  </FieldLabel>
                </Field>
              )}
              {form?.consents.map((consent, index) => (
                <draft.Field
                  name={`consents[${index}]`}
                  key={`${consent.purpose}:${consent.version}`}
                >
                  {(field) => {
                    const id = `public-consent-${index}`;
                    const textId = `public-consent-text-${index}`;
                    const invalid = !field.state.meta.isValid;
                    return (
                      <Field
                        className="col-span-2 min-w-0 gap-1"
                        data-disabled={disabled}
                        data-invalid={invalid}
                      >
                        <p
                          role="region"
                          aria-label={consent.content.name}
                          id={textId}
                          lang={consent.content.language}
                          className="max-h-48 overflow-y-auto text-xs leading-normal whitespace-pre-wrap text-muted-foreground wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          tabIndex={0}
                        >
                          {consent.content.text}
                        </p>
                        <div className="flex items-start gap-2.5 rounded-md border px-3 py-2.5 has-data-selected:border-foreground">
                          <Checkbox
                            id={id}
                            name={`consent-${index}`}
                            className="mt-[3px] size-[13px] rounded-xs border-muted-foreground bg-transparent"
                            isDisabled={disabled}
                            isRequired={consent.required}
                            isInvalid={invalid}
                            isSelected={field.state.value}
                            onChange={field.handleChange}
                            aria-label={consent.content.name}
                            {...fieldAria(id, invalid, textId)}
                          />
                          <div className="min-w-0 wrap-anywhere">
                            <FieldLabel htmlFor={id} className="inline cursor-pointer">
                              {consent.content.name}
                              {consent.required
                                ? t(($) => $.publicApplication.required)
                                : t(($) => $.publicApplication.optional)}
                            </FieldLabel>
                            <FieldDescription variant="hint">
                              {t(($) => $.publicApplication.consentHint)}
                            </FieldDescription>
                          </div>
                        </div>
                        <FieldError
                          id={`${id}-error`}
                          className="text-xs"
                          errors={field.state.meta.errors}
                        />
                      </Field>
                    );
                  }}
                </draft.Field>
              ))}
            </FieldGroup>
            {botWidget}
          </CardContent>
          <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 rounded-b-xl bg-muted/50 px-5 py-2.5">
            <draft.Subscribe selector={(state) => state.submissionAttempts > 0 && !state.isValid}>
              {(invalid) => (
                <p className="min-w-0 text-[0.8125rem] text-muted-foreground">
                  {invalid
                    ? t(($) => $.publicApplication.validationHint)
                    : t(($) => $.publicApplication.submitHint)}
                </p>
              )}
            </draft.Subscribe>
            <Button type="submit" isDisabled={disabled}>
              {t(($) => $.publicApplication.submit)}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </>
  );
}
