import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PendingButton } from "../../components/completion-notice";
import { PlusIcon, XIcon } from "lucide-react";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@ftksaas/ui/components/native-select";
import { Input } from "@ftksaas/ui/components/input";
import { Switch } from "@ftksaas/ui/components/switch";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import type { StudioInstructor, StudioRoom } from "./studio-view";

const weekdays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
type Interval = { id: number | string; from: string; to: string };
type DayDraft = { enabled: boolean; intervals: Interval[] };
export interface AvailabilityDraft {
  days: DayDraft[];
  validFrom: string;
  validUntil: string;
}
const emptyWeek = (): DayDraft[] => weekdays.map(() => ({ enabled: false, intervals: [] }));

export function AvailabilityPanel({
  instructors,
  rooms = [],
  initialByInstructor,
  readOnly = false,
  loading = false,
  pending = false,
  onSelectInstructor,
  notice,
  periodControl,
  valuesKnown = true,
  selectedInstructor,
  locked = false,
  onSave,
  footerContent,
  onDirtyChange,
}: {
  instructors: StudioInstructor[];
  rooms?: Pick<StudioRoom, "id" | "name" | "active">[];
  initialByInstructor: Record<string, AvailabilityDraft>;
  readOnly?: boolean;
  loading?: boolean;
  pending?: boolean;
  onSelectInstructor?: (id: string) => void;
  notice?: string;
  periodControl?: ReactNode;
  valuesKnown?: boolean;
  selectedInstructor?: string;
  locked?: boolean;
  onSave?: (draft: AvailabilityDraft) => void;
  footerContent?: ReactNode;
  onDirtyChange?: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const [localInstructorId, setInstructorId] = useState("");
  const instructorId = selectedInstructor ?? localInstructorId;
  const [edited, setEdited] = useState<AvailabilityDraft>();
  const [sequence, setSequence] = useState(0);
  const dirty = Boolean(edited);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const baseline = initialByInstructor[instructorId];
  const week = edited?.days ?? baseline?.days ?? emptyWeek();
  const validFrom = edited?.validFrom ?? baseline?.validFrom ?? "";
  const validUntil = edited?.validUntil ?? baseline?.validUntil ?? "";
  const resource =
    instructors.find((item) => item.id === instructorId) ??
    rooms.find((item) => `room:${item.id}` === instructorId);
  const enabled = Boolean(resource?.active) && !readOnly && !loading && !locked;
  const setWeek = (next: DayDraft[] | ((current: DayDraft[]) => DayDraft[])) =>
    setEdited({ days: typeof next === "function" ? next(week) : next, validFrom, validUntil });
  const setValidFrom = (value: string) => setEdited({ days: week, validFrom: value, validUntil });
  const setValidUntil = (value: string) => setEdited({ days: week, validFrom, validUntil: value });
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
              {t(($) => $.studio.availabilityDescription)}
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
              value={instructorId}
              disabled={dirty || locked}
              onChange={(event) => {
                setInstructorId(event.target.value);
                onSelectInstructor?.(event.target.value);
                setEdited(undefined);
              }}
            >
              <NativeSelectOption value="">
                {t(($) => $.studio.chooseAvailabilityResource)}
              </NativeSelectOption>
              <NativeSelectOptGroup label={t(($) => $.studio.instructors)}>
                {instructors.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.name}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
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
          <FieldGroup className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-4">
            <Field className="gap-1.5">
              <FieldLabel htmlFor="availability-valid-from">
                {t(($) => $.studio.validFrom)}
              </FieldLabel>
              <Input
                id="availability-valid-from"
                name="validFrom"
                type="date"
                disabled={!enabled}
                required
                value={validFrom}
                onChange={(event) => {
                  setValidFrom(event.target.value);
                }}
                aria-describedby={onSave ? "availability-period-help" : undefined}
              />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="availability-valid-until">
                {t(($) => $.studio.validUntil)}
              </FieldLabel>
              <Input
                id="availability-valid-until"
                name="validUntil"
                type="date"
                disabled={!enabled}
                value={validUntil}
                onChange={(event) => {
                  setValidUntil(event.target.value);
                }}
                aria-describedby={onSave ? "availability-period-help" : undefined}
              />
            </Field>
          </FieldGroup>
          {onSave && (
            <p id="availability-period-help" className="text-xs text-muted-foreground">
              {t(($) => $.studio.availabilityBoundaryHint)}
            </p>
          )}
          <div className="flex flex-col divide-y divide-border">
            {weekdays.map((day, index) => {
              const draft = week[index]!;
              return (
                <div
                  key={day}
                  className="grid min-w-0 grid-cols-[7rem_3rem_minmax(0,1fr)] items-center gap-3 py-2 max-[560px]:grid-cols-[4.5rem_3rem_minmax(0,1fr)] max-[560px]:gap-2"
                >
                  <span id={`availability-${day}`}>{t(($) => $.studio.days[day])}</span>
                  <Switch
                    aria-labelledby={`availability-${day}`}
                    isDisabled={!enabled}
                    isSelected={draft.enabled}
                    onChange={(value) => changeDay(index, { ...draft, enabled: value })}
                  />
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {draft.enabled &&
                      draft.intervals.map((interval) => (
                        <div className="flex min-w-0 flex-wrap items-end gap-2" key={interval.id}>
                          <Field className="w-28 max-w-full gap-1 max-[560px]:w-24">
                            <FieldLabel
                              className="text-xs"
                              htmlFor={`availability-${day}-${interval.id}-from`}
                            >
                              {t(($) => $.studio.start)}
                            </FieldLabel>
                            <Input
                              type="time"
                              step="1"
                              required={draft.enabled}
                              id={`availability-${day}-${interval.id}-from`}
                              value={interval.from}
                              disabled={!enabled || !draft.enabled}
                              onChange={(event) =>
                                changeDay(index, {
                                  ...draft,
                                  intervals: draft.intervals.map((item) =>
                                    item.id === interval.id
                                      ? { ...item, from: event.target.value }
                                      : item,
                                  ),
                                })
                              }
                            />
                          </Field>
                          <Field className="w-28 max-w-full gap-1 max-[560px]:w-24">
                            <FieldLabel
                              className="text-xs"
                              htmlFor={`availability-${day}-${interval.id}-to`}
                            >
                              {t(($) => $.studio.end)}
                            </FieldLabel>
                            <Input
                              type={onSave ? "text" : "time"}
                              step={onSave ? undefined : "1"}
                              pattern={
                                onSave
                                  ? "(([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)"
                                  : undefined
                              }
                              aria-describedby={onSave ? "availability-time-help" : undefined}
                              required={draft.enabled}
                              id={`availability-${day}-${interval.id}-to`}
                              value={interval.to}
                              disabled={!enabled || !draft.enabled}
                              onChange={(event) =>
                                changeDay(index, {
                                  ...draft,
                                  intervals: draft.intervals.map((item) =>
                                    item.id === interval.id
                                      ? { ...item, to: event.target.value }
                                      : item,
                                  ),
                                })
                              }
                            />
                          </Field>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t(($) => $.studio.removeInterval, {
                              day: t(($) => $.studio.days[day]),
                            })}
                            isDisabled={!enabled || !draft.enabled}
                            onPress={() =>
                              changeDay(index, {
                                ...draft,
                                intervals: draft.intervals.filter(
                                  (item) => item.id !== interval.id,
                                ),
                              })
                            }
                          >
                            <XIcon />
                          </Button>
                        </div>
                      ))}
                    {!draft.enabled && (
                      <span className="leading-normal text-muted-foreground">
                        {valuesKnown ? t(($) => $.studio.notAvailable) : "—"}
                      </span>
                    )}
                    {draft.enabled && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t(($) => $.studio.addInterval)}
                        isDisabled={!enabled}
                        onPress={() => {
                          setSequence(sequence + 1);
                          changeDay(index, {
                            ...draft,
                            intervals: [...draft.intervals, { id: sequence, from: "", to: "" }],
                          });
                        }}
                      >
                        <PlusIcon />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {onSave && (
            <p id="availability-time-help" className="text-xs text-muted-foreground">
              {t(($) => $.studio.availabilityTimeHint)}
            </p>
          )}
          <div>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={!enabled || !week[0]?.enabled || !week[0].intervals.length}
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
          <div>
            <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
              {t(($) => $.studio.programImpact)}
            </h3>
            <p className="rounded-[0.625rem] border px-3 py-2.5 text-[0.8125rem] leading-normal text-muted-foreground">
              {t(($) => $.studio.impactPending)}
            </p>
          </div>
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-3">
          <span className="text-[0.8125rem] leading-normal text-muted-foreground">
            {dirty ? t(($) => $.studio.unsaved) : t(($) => $.studio.unchanged)}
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
