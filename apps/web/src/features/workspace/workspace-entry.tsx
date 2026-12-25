import { useEffect, useId, useRef } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@ftksaas/ui/components/button";
import { FieldLegend, FieldSet } from "@ftksaas/ui/components/field";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import "./workspace-entry.css";

interface WorkspaceEntryOption {
  id: string;
  name: string;
  disabled?: boolean;
  detail?: string;
}

export function WorkspaceEntry({
  step,
  platform = false,
  options,
  initialChoice,
  onChoose,
  onBack,
  onAccount,
}: {
  step: "organization" | "center";
  platform?: boolean;
  options: WorkspaceEntryOption[];
  initialChoice?: string;
  onChoose: (id: string) => void | Promise<void>;
  onBack?: () => void;
  onAccount: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const organization = step === "organization";
  const valid = (choice: string) =>
    options.some((option) => option.id === choice && !option.disabled);
  const form = useForm({
    defaultValues: { choice: initialChoice ?? "" },
    validators: { onSubmit: z.object({ choice: z.string().refine(valid) }) },
    onSubmit: ({ value }) => onChoose(value.choice),
  });
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  const groupLabel = t(($) =>
    platform
      ? $.workspace.entry.platformLabel
      : organization
        ? $.workspace.entry.organizationLabel
        : $.workspace.entry.centerLabel,
  );
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className="grid w-full max-w-88 gap-4" aria-labelledby={id}>
      <div>
        <h1 id={id} ref={heading} tabIndex={-1} className="text-balance outline-none">
          {t(($) =>
            platform
              ? $.workspace.entry.platform
              : organization
                ? $.workspace.entry.organization
                : $.workspace.entry.center,
          )}
        </h1>
        <p className="mt-1 text-muted-foreground">
          {t(($) =>
            platform
              ? $.workspace.entry.platformHint
              : organization
                ? $.workspace.entry.organizationHint
                : $.workspace.entry.centerHint,
          )}
        </p>
      </div>
      <form
        aria-labelledby={id}
        aria-busy={submitting}
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldSet>
          <FieldLegend id={`${id}-group`} variant="label" className="mb-2">
            {groupLabel}
          </FieldLegend>
          <form.Field name="choice">
            {(choice) => (
              <RadioGroup
                aria-labelledby={`${id}-group`}
                name={choice.name}
                value={choice.state.value}
                onChange={choice.handleChange}
                isDisabled={submitting}
                className="gap-2"
              >
                {options.map((option, index) => {
                  const optionId = `${id}-option-${index}`;
                  const detail = option.disabled
                    ? t(($) => $.workspace.entry.closed)
                    : option.detail;
                  return (
                    <RadioGroupItem
                      key={option.id}
                      value={option.id}
                      isDisabled={option.disabled}
                      aria-labelledby={`${optionId}-name`}
                      aria-describedby={detail ? `${optionId}-detail` : undefined}
                      className="workspace-entry-option"
                    >
                      <span className="grid min-w-0 wrap-anywhere">
                        <span id={`${optionId}-name`} className="font-medium">
                          {option.name}
                        </span>
                        {detail && (
                          <span
                            id={`${optionId}-detail`}
                            className="text-xs/normal font-normal text-muted-foreground"
                          >
                            {detail}
                          </span>
                        )}
                      </span>
                    </RadioGroupItem>
                  );
                })}
              </RadioGroup>
            )}
          </form.Field>
        </FieldSet>
        <div className={organization ? "grid gap-2" : "flex flex-wrap gap-2"}>
          {onBack && (
            <Button
              type="button"
              variant="outline"
              aria-label={t(($) => $.workspace.entry.backFromCenter)}
              isDisabled={submitting}
              onPress={onBack}
            >
              {t(($) => $.workspace.entry.backAction)}
            </Button>
          )}
          <form.Subscribe selector={(state) => state.values.choice}>
            {(choice) => (
              <Button type="submit" isDisabled={submitting || !valid(choice)}>
                {t(($) =>
                  organization ? $.workspace.entry.continue : $.workspace.entry.openCenter,
                )}
              </Button>
            )}
          </form.Subscribe>
        </div>
        <Button
          type="button"
          variant="ghost"
          isDisabled={submitting}
          onPress={onAccount}
          className="justify-self-start"
        >
          {t(($) => $.workspace.entry.account)}
        </Button>
      </form>
    </section>
  );
}
