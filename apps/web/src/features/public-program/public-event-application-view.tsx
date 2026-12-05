import { type FormEventHandler, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Field, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import type { PublicProgramRow } from "./public-calendar-view";

export function PublicEventApplicationView({
  event,
  inline = false,
  locked,
  onSubmit,
  botWidget,
  notice,
}: {
  event: PublicProgramRow;
  inline?: boolean;
  locked: boolean;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  botWidget?: ReactNode;
  notice: ReactNode;
}) {
  const { t } = useTranslation();
  const fields = (
    <FieldGroup className={inline ? "gap-2" : "gap-4"}>
      <Field>
        <FieldLabel htmlFor={event.id + "-email"}>
          {t(($) => $.publicApplication.eventEmail)}
        </FieldLabel>
        <Input
          id={event.id + "-email"}
          name="email"
          type="email"
          required
          maxLength={320}
          autoComplete="email"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={locked || !onSubmit}
          className={inline ? "rounded-lg [--input:var(--control-outline-border)]" : undefined}
        />
      </Field>
      {botWidget}
    </FieldGroup>
  );
  const submit = (
    <Button type="submit" size={inline ? "sm" : "default"} isDisabled={locked || !onSubmit}>
      {t(($) => (inline ? $.publicApplication.eventSubmit : $.publicApplication.submit))}
    </Button>
  );
  return (
    <>
      {!inline && (
        <div>
          <h1 id="public-event-title" className="text-3xl font-semibold wrap-anywhere">
            {event.title}
          </h1>
          <p className="mt-1 text-muted-foreground wrap-anywhere">
            {[event.dayLabel, `${event.start} – ${event.end}`, event.venue, event.fee]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {event.conditions && <p className="mt-1 wrap-anywhere">{event.conditions}</p>}
        </div>
      )}
      {!onSubmit && (
        <Alert>
          <AlertTitle>{t(($) => $.publicApplication.unavailable)}</AlertTitle>
          <AlertDescription>{t(($) => $.publicApplication.unavailableHint)}</AlertDescription>
        </Alert>
      )}
      {notice}
      <form
        className={inline ? "grid justify-items-start gap-2" : undefined}
        method="post"
        aria-label={inline ? event.title : undefined}
        aria-labelledby={inline ? undefined : "public-event-title"}
        onSubmit={(submission) => {
          submission.preventDefault();
          if (!locked) onSubmit?.(submission);
        }}
      >
        {inline ? (
          <>
            {fields}
            {submit}
          </>
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-4">
              <p>{t(($) => $.publicApplication.eventDescription)}</p>
              {fields}
            </CardContent>
            <CardFooter>{submit}</CardFooter>
          </Card>
        )}
      </form>
    </>
  );
}
