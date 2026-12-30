import { isoWeekdays } from "../../lib/iso-weekdays";
import { useEffect, useState, type ReactNode } from "react";
import { lateAppearance } from "../../lib/late-appearance";
import { useTranslation } from "react-i18next";
import { PendingButton } from "../../components/completion-notice";
import { PlusIcon, XIcon } from "lucide-react";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@ftksaas/ui/components/native-select";
import { Input } from "@ftksaas/ui/components/input";
import { Switch } from "@ftksaas/ui/components/switch";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import type { StudioInstructor, StudioRoom } from "./studio-view";

type Interval = { id: number | string; from: string; to: string };
type DayDraft = { enabled: boolean; intervals: Interval[]; fullDayRuleId?: string };
export interface AvailabilityDraft {
  days: DayDraft[];
  validFrom: string;
  validUntil: string;
}
const emptyWeek = (): DayDraft[] => isoWeekdays.map(() => ({ enabled: false, intervals: [] }));

export function AvailabilityPanel({
  instructors,
  rooms,
  baseline,
  readOnly = false,
  loading = false,
  reading = false,
  pending = false,
  onSelectResource,
  notice,
  periodControl,
  valuesKnown = true,
  selectedResourceKey,
  locked = false,
  onSave,
  footerContent,
  onDirtyChange,
}: {
  instructors: StudioInstructor[];
  rooms: Pick<StudioRoom, "id" | "name" | "active">[];
  baseline?: AvailabilityDraft;
  readOnly?: boolean;
  loading?: boolean;
  /** The hours themselves are being read; a save keeps its own wording. */
  reading?: boolean;
  pending?: boolean;
  onSelectResource: (key: string) => void;
  notice?: string;
  periodControl?: ReactNode;
  valuesKnown?: boolean;
  selectedResourceKey: string;
  locked?: boolean;
  onSave?: (draft: AvailabilityDraft) => void;
  footerContent?: ReactNode;
  onDirtyChange?: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const [edited, setEdited] = useState<AvailabilityDraft>();
  const [sequence, setSequence] = useState(0);
  const dirty = Boolean(edited);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const week = edited?.days ?? baseline?.days ?? emptyWeek();
  const validFrom = baseline?.validFrom ?? "";
  const validUntil = baseline?.validUntil ?? "";
  const resource =
    instructors.find((item) => item.id === selectedResourceKey) ??
    rooms.find((item) => `room:${item.id}` === selectedResourceKey);
  const enabled = Boolean(resource?.active) && !readOnly && !loading && !locked;
  const setWeek = (update: (current: DayDraft[]) => DayDraft[]) =>
    setEdited({ days: update(week), validFrom, validUntil });
  const changeDay = (index: number, next: DayDraft) => {
    setWeek((current) => current.map((day, i) => (i === index ? next : day)));
  };
  return (
    <form
      aria-label={t(($) => $.studio.weeklyAvailability)}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (enabled && event.currentTarget.reportValidity())
          onSave?.({ days: week, validFrom, validUntil });
      }}
    >
      <Card className="pt-3">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div>
            <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
              {t(($) => $.studio.weeklyAvailability)}
            </h2>
            <p className="text-[0.8125rem] leading-normal text-muted-foreground">
              {t(($) =>
                rooms.length > 0
                  ? $.studio.roomAvailabilityDescription
                  : $.studio.availabilityDescription,
              )}
            </p>
          </div>
          <Field className="w-48 max-w-full gap-1">
            <FieldLabel className="sr-only" htmlFor="availability-instructor">
              {t(($) => $.studio.availabilityResource)}
            </FieldLabel>
            <NativeSelect
              id="availability-instructor"
              name="resource"
              className="w-full"
              value={selectedResourceKey}
              disabled={dirty || locked}
              onChange={(event) => {
                onSelectResource(event.target.value);
                setEdited(undefined);
              }}
            >
              <NativeSelectOption value="">
                {instructors.length > 0 && rooms.length > 0
                  ? t(($) => $.studio.chooseAvailabilityResource)
                  : t(($) => $.studio.choose)}
              </NativeSelectOption>
              {instructors.length > 0 && (
                <NativeSelectOptGroup label={t(($) => $.studio.instructors)}>
                  {instructors.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelectOptGroup>
              )}
              {rooms.length > 0 && (
                <NativeSelectOptGroup label={t(($) => $.studio.rooms)}>
                  {rooms.map((item) => (
                    <NativeSelectOption key={item.id} value={`room:${item.id}`}>
                      {item.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelectOptGroup>
              )}
            </NativeSelect>
          </Field>
        </CardHeader>
        {periodControl}
        <CardContent className="flex flex-col gap-4">
          {resource && !resource.active && (
            <Alert>
              <AlertDescription>{t(($) => $.studio.inactiveAvailability)}</AlertDescription>
            </Alert>
          )}
          {notice && (
            <Alert role="status">
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col divide-y divide-border">
            {isoWeekdays.map((day, index) => {
              const draft = week[index]!;
              function addInterval() {
                const id =
                  !draft.intervals.length && draft.fullDayRuleId ? draft.fullDayRuleId : sequence;
                setSequence(sequence + 1);
                changeDay(index, {
                  ...draft,
                  intervals: [...draft.intervals, { id, from: "", to: "" }],
                });
              }

              function removeInterval(interval: Interval) {
                const intervals = draft.intervals.filter((item) => item.id !== interval.id);
                changeDay(index, {
                  ...draft,
                  intervals,
                  fullDayRuleId:
                    !intervals.length && typeof interval.id === "string"
                      ? interval.id
                      : draft.fullDayRuleId,
                });
              }

              const add = (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(($) => $.studio.addInterval)}
                  isDisabled={!enabled}
                  onPress={addInterval}
                >
                  <PlusIcon />
                </Button>
              );
              return (
                <div
                  key={day}
                  className="grid min-w-0 grid-cols-[7rem_3rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-2 max-[560px]:grid-cols-[5.5rem_2rem_minmax(0,1fr)] max-[560px]:gap-x-2"
                >
                  <span id={`availability-${day}`}>{t(($) => $.studio.days[day])}</span>
                  <Switch
                    aria-labelledby={`availability-${day}`}
                    isDisabled={
                      !enabled ||
                      (!selectedResourceKey.startsWith("room:") &&
                        !baseline?.days[index]?.fullDayRuleId &&
                        !baseline?.days[index]?.intervals.length)
                    }
                    isSelected={draft.enabled}
                    onChange={(value) => changeDay(index, { ...draft, enabled: value })}
                  />
                  <div
                    className={
                      draft.enabled ? "min-w-0 space-y-2 max-[560px]:col-span-3" : "min-w-0"
                    }
                  >
                    {!draft.enabled ? (
                      <span className="leading-normal text-muted-foreground">
                        {valuesKnown ? t(($) => $.studio.notAvailable) : "—"}
                      </span>
                    ) : draft.intervals.length === 0 ? (
                      <div className="flex min-h-8 items-center gap-2">
                        <span className="text-muted-foreground">
                          {t(($) => $.studio.availabilityAllDay)}
                        </span>
                        {add}
                      </div>
                    ) : (
                      draft.intervals.map((interval, intervalIndex) => (
                        <div
                          key={interval.id}
                          className="grid min-w-0 grid-cols-[repeat(2,minmax(0,7rem))_3.75rem] items-center justify-start gap-2 max-[560px]:grid-cols-[repeat(2,minmax(0,1fr))_3.75rem]"
                        >
                          {(["from", "to"] as const).map((part) => {
                            const id = `availability-${day}-${interval.id}-${part}`;
                            return (
                              <Field key={part} className="min-w-0 gap-1">
                                <FieldLabel htmlFor={id} className="sr-only">
                                  {t(($) => $.studio.days[day])}{" "}
                                  {part === "from"
                                    ? t(($) => $.studio.start)
                                    : t(($) => $.studio.end)}
                                </FieldLabel>
                                <Input
                                  id={id}
                                  type="text"
                                  className="min-w-0 px-2 tabular-nums"
                                  placeholder="SS:DD"
                                  pattern={
                                    part === "from"
                                      ? "([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?"
                                      : "(([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)"
                                  }
                                  aria-describedby={
                                    onSave && valuesKnown ? "availability-time-help" : undefined
                                  }
                                  required
                                  value={
                                    /^\d{2}:\d{2}:\d{2}$/.test(interval[part])
                                      ? interval[part].slice(0, 5)
                                      : interval[part]
                                  }
                                  disabled={!enabled}
                                  onChange={(event) =>
                                    changeDay(index, {
                                      ...draft,
                                      intervals: draft.intervals.map((item) =>
                                        item.id === interval.id
                                          ? { ...item, [part]: event.target.value }
                                          : item,
                                      ),
                                    })
                                  }
                                />
                              </Field>
                            );
                          })}
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t(($) => $.studio.removeInterval, {
                                day: t(($) => $.studio.days[day]),
                              })}
                              isDisabled={!enabled}
                              onPress={() => removeInterval(interval)}
                            >
                              <XIcon />
                            </Button>
                            {intervalIndex === draft.intervals.length - 1 && add}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {onSave && valuesKnown && (
            <p id="availability-time-help" className="text-xs text-muted-foreground">
              {t(($) => $.studio.availabilityTimeHint)}
            </p>
          )}
          <div>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={!enabled || !week[0]?.enabled}
              onPress={() => {
                setWeek((current) =>
                  current.map((day, index) =>
                    index > 0 && index < 5
                      ? {
                          ...current[0]!,
                          intervals: current[0]!.intervals.map((item) => ({ ...item })),
                        }
                      : day,
                  ),
                );
              }}
            >
              {t(($) => $.studio.copyMonday)}
            </Button>
          </div>
        </CardContent>
        <CardFooter className="pt-2.5! flex-wrap justify-between gap-3">
          <span className="text-[0.8125rem] leading-normal text-muted-foreground">
            {reading ? (
              <span role="status" className={lateAppearance}>
                {t(($) => $.studio.loading)}
              </span>
            ) : dirty ? (
              t(($) => $.studio.unsaved)
            ) : (
              t(($) => $.studio.unchanged)
            )}
          </span>
          {footerContent}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              isDisabled={!dirty || locked}
              onPress={() => {
                setEdited(undefined);
              }}
            >
              {t(($) => $.studio.undo)}
            </Button>
            <PendingButton
              pending={pending}
              type="submit"
              size="sm"
              isDisabled={!dirty || !onSave || !enabled}
            >
              {t(($) => $.studio.save)}
            </PendingButton>
          </div>
        </CardFooter>
      </Card>
    </form>
  );
}
