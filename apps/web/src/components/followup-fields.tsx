import { useDisplayTimeZone } from "../lib/display-time-zone";
import { createDisplayDateTimeFormat } from "../lib/display-date-time";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { skipToken, useQuery } from "@tanstack/react-query";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Textarea } from "@ftksaas/ui/components/textarea";
import {
  resolveLeadActivityDue,
  type LeadActivityAction,
  type LeadDraft,
} from "@/features/leads/lead-draft";
import { FollowupSummaryList, type FollowupSummaryEntry } from "./followup-summary-list";

function shortDay(value: Date, timeZone?: string) {
  if (Number.isNaN(value.valueOf())) return null;
  const parts = createDisplayDateTimeFormat("tr-TR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).formatToParts(value);
  return ["weekday", "day", "month", "year"]
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join(" ");
}

export function FollowupFields({
  action,
  personPicker,
  draft,
  disabled,
  previousDue,
  candidateDue,
  timeZone,
  owner,
  offsets,
  errors,
  onDraft,
}: {
  action: LeadActivityAction;
  personPicker?: ReactNode;
  draft: LeadDraft;
  disabled: boolean;
  previousDue?: string | null;
  candidateDue?: string | null;
  timeZone?: string;
  owner?: string | null;
  offsets: { id: string; label: string }[];
  errors?: Partial<Record<keyof LeadDraft, string>>;
  onDraft?: (draft: LeadDraft) => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const { t } = useTranslation();
  const [chosenDay, time] = draft.due.split("T");
  const complete = action === "complete";
  const dateOnly = action === "reschedule";
  const candidateCard = action === "add" && candidateDue !== undefined;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (complete) return;
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [complete]);
  const proposed = useQuery({
    queryKey: ["lead-followup-draft-instant", timeZone, draft.due, draft.dueOffset],
    queryFn:
      timeZone && draft.due && !complete
        ? () => resolveLeadActivityDue(timeZone, draft.due, draft.dueOffset)
        : skipToken,
    staleTime: Infinity,
    retry: false,
  });
  const previousDay = previousDue
    ? shortDay(new Date(previousDue), displayTimeZone ?? timeZone)
    : null;
  const proposedDay = chosenDay ? shortDay(new Date(`${chosenDay}T12:00:00Z`), "UTC") : null;
  const proposedInstant = proposed.data ? Date.parse(proposed.data) : null;
  const validProposedDate = proposedInstant !== null && proposedInstant > now;
  const centerDay =
    dateOnly && timeZone && previousDue && validProposedDate
      ? new Intl.DateTimeFormat("sv-SE", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          timeZone,
        })
      : null;
  const closesDelay =
    centerDay && previousDue && centerDay.format(new Date(previousDue)) < centerDay.format(now);
  const candidateDay = candidateDue
    ? shortDay(new Date(candidateDue), displayTimeZone ?? timeZone)
    : null;
  const becomesNext =
    proposedInstant !== null &&
    (candidateDue === null || (candidateDue && proposedInstant < Date.parse(candidateDue)));
  const effect = complete
    ? {
        id: "complete",
        label: t(($) => $.leads.activityKinds.followup),
        value: t(($) => $.leads.followupEffect.completed),
        detail: t(($) => $.leads.followupEffect.completedDetail),
      }
    : dateOnly
      ? {
          id: "move",
          label: t(($) => $.leads.activityKinds.followup),
          value: [previousDay, proposedDay ?? "—"].filter(Boolean).join(" → "),
          detail: t(($) =>
            closesDelay ? $.leads.followupEffect.closesDelay : $.leads.followupEffect.sameOwner,
          ),
        }
      : {
          id: "add",
          label: t(($) => $.leads.activityKinds.followup),
          value:
            validProposedDate && draft.note.trim() && proposedDay
              ? `${draft.note.trim()} · ${proposedDay}`
              : "-",
          detail: owner ? t(($) => $.leads.followupEffect.owner, { name: owner }) : undefined,
        };
  const effects: FollowupSummaryEntry[] = [effect];
  if (candidateCard)
    effects.push({
      id: "candidate",
      label: t(($) => $.leads.followupEffect.candidateCard),
      value: validProposedDate
        ? t(($) =>
            becomesNext ? $.leads.followupEffect.becomesNext : $.leads.followupEffect.nextUnchanged,
          )
        : "-",
      detail:
        validProposedDate && becomesNext && proposedDay
          ? t(($) => $.leads.followupEffect.cardDate, { date: proposedDay })
          : candidateDay
            ? t(($) => $.leads.followupEffect.earlierFollowup, { date: candidateDay })
            : undefined,
    });
  if (complete)
    effects.push({
      id: "next",
      label: t(($) => $.leads.followupEffect.nextFollowup),
      value: t(($) => $.leads.followupEffect.unplanned),
    });
  return (
    <>
      {complete ? (
        <div className="grid gap-3 pt-2">
          <FollowupSummaryList
            entries={[
              {
                id: "current",
                label: draft.note || t(($) => $.leads.activityKinds.followup),
                value: previousDay,
                detail: [t(($) => $.leads.activityKinds.followup), owner]
                  .filter(Boolean)
                  .join(" · "),
              },
            ]}
          />
          <Field className="gap-1" data-invalid={Boolean(errors?.outcome)}>
            <div className="flex items-baseline justify-between gap-2">
              <FieldLabel htmlFor="lead-outcome" className="font-medium">
                {t(($) => $.leads.outcome)}
              </FieldLabel>
              <FieldDescription id="lead-outcome-hint" className="text-xs">
                {t(($) => $.leads.followupOutcomeHint)}
              </FieldDescription>
            </div>
            <Textarea
              id="lead-outcome"
              name="lead-outcome"
              rows={2}
              className="resize-y rounded-lg border-input bg-transparent px-3 text-sm shadow-xs"
              required
              autoFocus={!disabled}
              placeholder={t(($) => $.leads.followupOutcomePlaceholder)}
              aria-invalid={Boolean(errors?.outcome)}
              aria-describedby={
                errors?.outcome ? "lead-outcome-hint lead-outcome-error" : "lead-outcome-hint"
              }
              value={draft.outcome}
              disabled={disabled}
              onChange={(event) =>
                onDraft?.({ ...draft, outcome: event.currentTarget.value, reviewed: false })
              }
            />
            <FieldError id="lead-outcome-error">{errors?.outcome}</FieldError>
          </Field>
        </div>
      ) : (
        <FieldGroup className="gap-4">
          {personPicker}
          {action === "add" && (
            <Field className="gap-1" data-invalid={Boolean(errors?.note)}>
              <FieldLabel htmlFor="lead-note" className="font-medium">
                {t(($) => $.leads.followupWork)}
              </FieldLabel>
              <Input
                id="lead-note"
                name="lead-note"
                className="rounded-lg border-input bg-transparent px-3 text-sm shadow-xs"
                required
                autoFocus={!disabled && !personPicker}
                autoComplete="off"
                placeholder={t(($) => $.leads.followupWorkPlaceholder)}
                aria-invalid={Boolean(errors?.note)}
                aria-describedby={errors?.note ? "lead-note-error" : undefined}
                value={draft.note}
                disabled={disabled}
                onChange={(event) =>
                  onDraft?.({ ...draft, note: event.currentTarget.value, reviewed: false })
                }
              />
              <FieldError id="lead-note-error">{errors?.note}</FieldError>
            </Field>
          )}
          <Field
            className={dateOnly ? "max-w-[calc((100%-1rem)/2)] gap-1" : "gap-1"}
            data-invalid={Boolean(errors?.due)}
          >
            <FieldLabel htmlFor="lead-due" className="font-medium">
              {dateOnly ? t(($) => $.leads.newFollowupDate) : t(($) => $.leads.when)}
            </FieldLabel>
            <Input
              id="lead-due"
              name="lead-due"
              type={dateOnly ? "date" : "datetime-local"}
              className="rounded-lg border-input bg-transparent px-3 text-sm tabular-nums shadow-xs"
              required
              autoFocus={dateOnly && !disabled}
              value={dateOnly ? chosenDay : draft.due}
              disabled={disabled || (dateOnly && !time)}
              onChange={(event) => {
                const value = event.currentTarget.value;
                onDraft?.({
                  ...draft,
                  due: dateOnly ? `${value}T${time}` : value,
                  dueOffset: "",
                  reviewed: false,
                });
              }}
              aria-invalid={Boolean(errors?.due)}
              aria-describedby={errors?.due ? "lead-due-hint lead-due-error" : "lead-due-hint"}
            />
            <FieldDescription id="lead-due-hint" className="sr-only">
              {dateOnly ? t(($) => $.leads.followupTimePreserved) : t(($) => $.leads.timezoneHint)}
            </FieldDescription>
            <FieldError id="lead-due-error">{errors?.due}</FieldError>
          </Field>
          {offsets.length > 0 && (
            <Field>
              <FieldLabel htmlFor="lead-offset">{t(($) => $.leads.offset)}</FieldLabel>
              <NativeSelect
                id="lead-offset"
                name="lead-offset"
                value={draft.dueOffset}
                disabled={disabled}
                onChange={(event) =>
                  onDraft?.({ ...draft, dueOffset: event.currentTarget.value, reviewed: false })
                }
              >
                <NativeSelectOption value="">{t(($) => $.leads.choose)}</NativeSelectOption>
                {offsets.map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {row.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
        </FieldGroup>
      )}
      <div className="flex flex-col gap-2">
        <p className="text-[0.8125rem] font-medium">{t(($) => $.leads.followupEffect.title)}</p>
        <FollowupSummaryList entries={effects} emphasizeValue />
      </div>
    </>
  );
}
