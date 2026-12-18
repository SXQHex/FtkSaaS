import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { firstWeekday } from "../../i18n/week";
import { SchedulePanelField as Field } from "./schedule-panel-field";

interface TimingFieldProps {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
}

const durations = ["30", "45", "60", "75", "90", "120"];

export function ScheduleEditDay({
  originalDate,
  value,
  disabled,
  onChange,
  ...validation
}: TimingFieldProps & { originalDate: string }) {
  const { t, i18n } = useTranslation();
  const [custom, setCustom] = useState(false);
  const anchor = new Date(`${originalDate}T12:00:00Z`);
  const weekday = firstWeekday(i18n.language) % 7;
  const daysSinceWeekStart = (anchor.getUTCDay() + 7 - weekday) % 7;
  const weekdayFormat = new Intl.DateTimeFormat(i18n.language, {
    weekday: "short",
    timeZone: "UTC",
  });
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(anchor);
    day.setUTCDate(day.getUTCDate() - daysSinceWeekStart + index);
    return { date: day.toISOString().slice(0, 10), label: weekdayFormat.format(day) };
  });
  const showCustom = custom || !days.some(({ date }) => date === value);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Field>
        <FieldLabel htmlFor="schedule-session-day">{t(($) => $.schedule.day)}</FieldLabel>
        <NativeSelect
          {...(!showCustom ? validation : {})}
          id="schedule-session-day"
          value={showCustom ? "custom" : value}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            setCustom(next === "custom");
            if (next !== "custom") onChange(next);
          }}
        >
          {days.map(({ date, label }) => (
            <NativeSelectOption key={date} value={date}>
              {label}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value="custom">{t(($) => $.schedule.otherDate)}</NativeSelectOption>
        </NativeSelect>
      </Field>
      {showCustom && (
        <Field>
          <FieldLabel htmlFor="schedule-session-date">{t(($) => $.schedule.date)}</FieldLabel>
          <Input
            {...validation}
            id="schedule-session-date"
            name="date"
            type="date"
            required
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      )}
    </div>
  );
}

export function ScheduleEditDuration({
  value,
  disabled,
  onChange,
  ...validation
}: TimingFieldProps) {
  const { t } = useTranslation();
  const [custom, setCustom] = useState(false);
  const showCustom = custom || !durations.includes(value);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Field>
        <FieldLabel htmlFor="schedule-session-duration">{t(($) => $.schedule.duration)}</FieldLabel>
        <NativeSelect
          {...(!showCustom ? validation : {})}
          id="schedule-session-duration"
          value={showCustom ? "custom" : value}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            setCustom(next === "custom");
            if (next !== "custom") onChange(next);
          }}
        >
          {durations.map((duration) => (
            <NativeSelectOption key={duration} value={duration}>
              {t(($) => $.schedule.durationMinutes, { count: Number(duration) })}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value="custom">
            {t(($) => $.schedule.otherDuration)}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
      {showCustom && (
        <Field>
          <FieldLabel htmlFor="schedule-session-duration-custom">
            {t(($) => $.schedule.minutes)}
          </FieldLabel>
          <Input
            {...validation}
            id="schedule-session-duration-custom"
            name="duration"
            type="number"
            min={1}
            required
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      )}
    </div>
  );
}
