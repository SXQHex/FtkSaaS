import { useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { PencilIcon, PlayIcon } from "lucide-react";
import { Field, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { Button } from "@ftksaas/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { CardContent, CardFooter } from "@ftksaas/ui/components/card";
import {
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
  ItemGroup,
} from "@ftksaas/ui/components/item";
import type { AttendanceResult, EventState } from "@ftksaas/api-contracts";
import { EventPersonAvatar } from "./event-detail-view";

export interface EventAttendanceRow {
  id: string;
  name: string;
  result: AttendanceResult;
  ineligible: boolean;
}
type Mark = "attended" | "no_show";
export type EventAttendanceAction =
  | "record_start"
  | "correct_start"
  | "clear_start"
  | "close_attendance"
  | "correct_attendance";

export function EventAttendanceView({
  planned,
  actual,
  previousReason,
  rows,
  state,
  closed,
  practice,
  startsTodayOrEarlier,
  dayLabel,
  onMark,
  onAction,
  enabledActions,
  allowMark = true,
  locked = false,
}: {
  planned: string;
  actual: string;
  previousReason: string;
  rows: EventAttendanceRow[] | null;
  state: EventState;
  closed: boolean;
  practice: boolean;
  startsTodayOrEarlier: boolean;
  dayLabel: string;
  onMark: (id: string, value: Mark) => void;
  onAction: (action: EventAttendanceAction, values?: { actual: string; reason: string }) => void;
  enabledActions: EventAttendanceAction[];
  allowMark?: boolean;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const allowed = (action: EventAttendanceAction) => enabledActions.includes(action);
  const actualClock = actual.slice(11, 16);
  const plannedClock = planned.slice(11, 16);
  const initialClock = actualClock || plannedClock;
  const localDate = (actual || planned).slice(0, 10);
  const canStart = allowed("record_start");
  const canChangeStart = allowed("correct_start");
  const canMark =
    allowMark &&
    !locked &&
    !closed &&
    Boolean(actualClock) &&
    (state === "published" || state === "occurred");
  const disableTime = locked || !startsTodayOrEarlier || !(canStart || canChangeStart);
  const status = rows?.reduce(
    (counts, row) => {
      counts[row.result] += 1;
      return counts;
    },
    { attended: 0, no_show: 0, blocked: 0, unmarked: 0 },
  );
  const schema = z
    .object({
      actualStart: z.union([z.literal(""), z.iso.datetime({ local: true, precision: -1 })]),
      reason: z.string(),
    })
    .refine(
      ({ actualStart, reason }) =>
        !actualStart || actualStart.slice(11, 16) === initialClock || Boolean(reason.trim()),
      { path: ["reason"] },
    );
  const form = useForm({
    defaultValues: { actualStart: actual || planned, reason: "" },
    validators: { onSubmit: schema },
    onSubmit: ({ value }) => {
      if (disableTime) return;
      if (actualClock && !value.actualStart && allowed("clear_start")) {
        onAction("clear_start", { actual: "", reason: value.reason });
      } else if (value.actualStart && (canStart || canChangeStart)) {
        onAction(canStart ? "record_start" : "correct_start", {
          actual: value.actualStart,
          reason: value.reason,
        });
      }
    },
  });

  return (
    <div className="min-w-0 leading-normal">
      <form
        id="event-actual-start-form"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <CardContent className="border-b py-4">
          <FieldGroup className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="event-planned-start">
                {t(($) => $.eventDetail.planned)}
              </FieldLabel>
              <Input
                id="event-planned-start"
                name="planned_start"
                value={plannedClock}
                readOnly
                className="border-(--control-outline-border) tabular-nums"
              />
            </Field>
            <form.Field name="actualStart">
              {(field) => (
                <Field
                  className="gap-1"
                  data-invalid={field.state.meta.errors.length > 0 || undefined}
                >
                  <FieldLabel htmlFor="event-actual-start">
                    {t(($) => $.eventDetail.actual)}
                  </FieldLabel>
                  <Input
                    id="event-actual-start"
                    name="actual_start_time"
                    type="time"
                    value={field.state.value.slice(11, 16)}
                    disabled={disableTime}
                    aria-invalid={field.state.meta.errors.length > 0 || undefined}
                    onBlur={field.handleBlur}
                    onChange={(event) => {
                      const value = event.target.value;
                      field.handleChange(value ? `${localDate}T${value}` : "");
                    }}
                    className="border-(--control-outline-border) tabular-nums"
                  />
                  <input type="hidden" name="actual_start" value={field.state.value} />
                </Field>
              )}
            </form.Field>
            <form.Subscribe selector={(formState) => formState.values.actualStart.slice(11, 16)}>
              {(time) =>
                ((time && time !== plannedClock) || previousReason) && (
                  <form.Field name="reason">
                    {(field) => (
                      <Field className="col-span-2 gap-1">
                        <FieldLabel htmlFor="event-start-reason" className="justify-between">
                          <span id="event-start-reason-label">
                            {t(($) => $.eventDetail.reason)}
                          </span>
                          <span
                            aria-hidden="true"
                            className="text-xs font-normal text-muted-foreground"
                          >
                            {t(($) => $.eventDetail.drawing.required)}
                          </span>
                        </FieldLabel>
                        <Textarea
                          id="event-start-reason"
                          aria-labelledby="event-start-reason-label"
                          name={field.name}
                          value={
                            field.state.meta.isDirty
                              ? field.state.value
                              : time === initialClock
                                ? previousReason
                                : ""
                          }
                          disabled={disableTime}
                          onBlur={field.handleBlur}
                          onChange={(event) => field.handleChange(event.target.value)}
                          rows={2}
                          placeholder={t(($) => $.eventDetail.drawing.reasonPlaceholder)}
                          className="min-h-16 border-(--control-outline-border)"
                        />
                      </Field>
                    )}
                  </form.Field>
                )
              }
            </form.Subscribe>
          </FieldGroup>
        </CardContent>
      </form>
      <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3 text-[0.8125rem] text-muted-foreground">
        <span>
          {state === "draft"
            ? t(($) => $.eventDetail.drawing.attendanceDraft)
            : state === "cancelled"
              ? t(($) => $.events.cancelledRow)
              : !startsTodayOrEarlier
                ? t(($) => $.eventDetail.drawing.attendanceOnDay, { day: dayLabel })
                : closed
                  ? t(($) => $.eventDetail.drawing.attendanceClosed)
                  : actualClock
                    ? t(($) => $.eventDetail.drawing.attendanceStarted, { time: actualClock })
                    : t(($) => $.eventDetail.drawing.attendanceStartHint)}
        </span>
        {actualClock && status && (
          <span className="tabular-nums">
            {t(($) => $.eventDetail.drawing.attendanceTotals, {
              attended: status.attended,
              missed: status.no_show,
              unmarked: status.unmarked,
            })}
          </span>
        )}
      </CardContent>
      <CardContent className="pb-2">
        {rows === null ? (
          <p role="status">{t(($) => $.eventDetail.unread)}</p>
        ) : (
          <ItemGroup className="gap-0 has-data-[size=sm]:gap-0 has-data-[size=xs]:gap-0">
            {rows.map((row) => (
              <Item
                key={row.id}
                variant="outline"
                role="listitem"
                className="min-w-0 items-center gap-3 rounded-none border-0 border-t px-0 py-2"
              >
                <ItemContent className="flex min-w-0 flex-row items-center gap-2.5">
                  <EventPersonAvatar name={row.name} />
                  <div className="grid min-w-0">
                    <ItemTitle className="leading-[1.3] font-normal wrap-anywhere">
                      {row.name}
                    </ItemTitle>
                    {row.result === "blocked" && !row.ineligible && (
                      <ItemDescription className="text-xs leading-[1.3] text-muted-foreground">
                        {t(($) => $.eventDetail.results.blocked)}
                      </ItemDescription>
                    )}
                    {row.ineligible && (
                      <ItemDescription className="text-xs leading-[1.3] text-destructive">
                        {t(($) => $.eventDetail.drawing.eligibilityWarning)}
                      </ItemDescription>
                    )}
                  </div>
                </ItemContent>
                <ItemActions>
                  <ToggleGroup
                    selectionMode="single"
                    disallowEmptySelection
                    aria-label={t(($) => $.eventDetail.markFor, { name: row.name })}
                    selectedKeys={
                      row.result === "attended" || row.result === "no_show" ? [row.result] : []
                    }
                    onSelectionChange={(keys) => {
                      const result = [...keys][0];
                      if (result === "attended" || result === "no_show") onMark(row.id, result);
                    }}
                    variant="segmented"
                    size="segmented"
                    spacing={0.5}
                    className="rounded-md"
                  >
                    {(["attended", "no_show"] as const).map((result) => (
                      <ToggleGroupItem
                        key={result}
                        id={result}
                        isDisabled={!canMark}
                        className={
                          result === "attended"
                            ? "h-6.5 rounded-sm px-2.5 text-[0.8125rem] data-selected:text-(--success)"
                            : "h-6.5 rounded-sm px-2.5 text-[0.8125rem] data-selected:text-destructive"
                        }
                      >
                        {t(($) => $.eventDetail.results[result])}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-2 text-[0.8125rem] text-muted-foreground [.border-t]:pt-2.5">
        <span>
          {practice
            ? t(($) => $.eventDetail.drawing.practiceAttendance)
            : t(($) => $.eventDetail.drawing.workshopAttendance)}
        </span>
        <div className="flex flex-wrap gap-2">
          <form.Subscribe selector={(formState) => formState.values}>
            {({ actualStart, reason }) => {
              const time = actualStart.slice(11, 16);
              const changed = time !== initialClock;
              if (canStart)
                return (
                  <Button
                    type="submit"
                    form="event-actual-start-form"
                    isDisabled={disableTime || !time || (changed && !reason.trim())}
                    className="has-data-[icon=inline-start]:pl-4"
                  >
                    <PlayIcon data-icon="inline-start" />
                    {t(($) => $.eventDetail.drawing.startAttendance)}
                  </Button>
                );
              if (canChangeStart && changed)
                return (
                  <Button
                    type="submit"
                    form="event-actual-start-form"
                    variant="outline-subtle"
                    isDisabled={disableTime || Boolean(time && !reason.trim())}
                  >
                    {!time
                      ? t(($) => $.eventDetail.attendanceActions.clear_start)
                      : t(($) => $.eventDetail.attendanceActions.correct_start)}
                  </Button>
                );
              return null;
            }}
          </form.Subscribe>
          {actualClock && allowed("close_attendance") && (
            <Button
              isDisabled={locked || !rows?.length || !status || status.unmarked > 0}
              onPress={() => onAction("close_attendance")}
            >
              {t(($) => $.eventDetail.attendanceActions.close_attendance)}
            </Button>
          )}
          {allowed("correct_attendance") && (
            <Button
              variant="outline-subtle"
              isDisabled={locked}
              onPress={() => onAction("correct_attendance")}
              className="has-data-[icon=inline-start]:pl-4"
            >
              <PencilIcon data-icon="inline-start" />
              {t(($) => $.eventDetail.attendanceActions.correct_attendance)}
            </Button>
          )}
        </div>
      </CardFooter>
    </div>
  );
}

export function EventActualDateTimeField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field>
      <FieldLabel htmlFor="event-confirm-start">
        {t(($) => $.eventDetail.drawing.confirmActual)}
      </FieldLabel>
      <Input
        id="event-confirm-start"
        name="confirm_actual_start"
        type="datetime-local"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
