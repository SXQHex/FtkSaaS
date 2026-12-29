import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { formatDisplayDay } from "../../lib/display-date-time";
import { isoWeekdays } from "../../lib/iso-weekdays";
import { LockIcon } from "lucide-react";
import { Text } from "react-aria-components";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import type { ScheduleChoice } from "./schedule-view";
import { FactList, type ScheduleFact } from "./schedule-session-sheet";
import type { ClientScope } from "../../lib/scoped-backend";
import { PreparationPicker } from "../settings/preparation-picker";
import { partnerCapacitySchema, type ScheduleCapacityCategories } from "./schedule-capacity";

export interface ScheduleCreateDraft {
  mode: "single" | "weekly";
  classId: string;
  instructorId: string;
  roomId: string;
  capacity: string;
  capacityCategories?: ScheduleCapacityCategories;
  date: string;
  time: string;
  duration: string;
  weeks: string;
  weekdays: string[];
  offset: string;
  format?: "group" | "private";
  offsets?: Record<string, string>;
}
function HintedLabel({
  htmlFor,
  hint,
  children,
}: {
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <FieldLabel htmlFor={htmlFor}>{children}</FieldLabel>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}
export function ScheduleCreateSheet({
  open,
  scope,
  timezone,
  draft,
  classes,
  rooms,
  instructors,
  offsetChoices = [],
  offsetRequests = [],
  preview = [],
  notice,
  error,
  locked = false,
  submitting = false,
  applying = false,
  onClose,
  onDraft,
  onSubmit,
  onApply,
  recoveryActions,
  canRepeat = true,
}: {
  open: boolean;
  scope: ClientScope;
  timezone: string;
  draft: ScheduleCreateDraft;
  classes: (ScheduleChoice & { duration?: string; roomId?: string; paired?: boolean })[];
  rooms: (ScheduleChoice & { capacity: number | null })[];
  instructors: ScheduleChoice[];
  offsetChoices?: ScheduleChoice[];
  offsetRequests?: { date: string; choices: ScheduleChoice[] }[];
  preview?: ScheduleFact[];
  notice?: string;
  error?: string;
  locked?: boolean;
  /** Gönder düğmesinde bekleme işareti. */
  submitting?: boolean;
  /** Uygula düğmesinde bekleme işareti. */
  applying?: boolean;
  onClose: () => void;
  onDraft?: (draft: ScheduleCreateDraft) => void;
  onSubmit?: () => void;
  onApply?: () => void;
  recoveryActions?: ReactNode;
  /** Weekly programs and an open capacity choice belong to the manager. */
  canRepeat?: boolean;
}) {
  const { t } = useTranslation();
  const [showPartnerErrors, setShowPartnerErrors] = useState(false);
  const selectedClass = classes.find((lesson) => lesson.id === draft.classId);
  const selectedRoom = rooms.find((room) => room.id === draft.roomId);
  const roomLimit =
    selectedRoom?.capacity == null
      ? undefined
      : t(($) => $.schedule.roomLimit, { capacity: selectedRoom.capacity });
  const paired =
    canRepeat &&
    selectedClass?.paired === true &&
    (draft.mode === "weekly" || draft.format !== "private");
  const categories = draft.capacityCategories;
  const partnerDraft =
    categories && "leader" in categories ? categories : { leader: "", follower: "" };
  const legacyDraft =
    !paired && draft.mode === "weekly" && categories && "male" in categories
      ? categories
      : undefined;
  const parsedPartnerCapacity = paired ? partnerCapacitySchema.safeParse(partnerDraft) : undefined;
  const partnerErrors =
    showPartnerErrors && parsedPartnerCapacity?.success === false
      ? z.flattenError(parsedPartnerCapacity.error).fieldErrors
      : undefined;
  const set = <K extends keyof ScheduleCreateDraft>(key: K, value: ScheduleCreateDraft[K]) =>
    onDraft?.({ ...draft, [key]: value });
  function close() {
    if (locked) return;
    setShowPartnerErrors(false);
    onClose();
  }
  function selectClass(classId: string) {
    const selected = classes.find((lesson) => lesson.id === classId);
    const capacityCategories =
      selected && categories && "leader" in categories !== Boolean(selected.paired)
        ? undefined
        : categories;
    setShowPartnerErrors(false);
    onDraft?.({
      ...draft,
      classId,
      capacityCategories,
      duration:
        !draft.duration || draft.duration === selectedClass?.duration
          ? (selected?.duration ?? "")
          : draft.duration,
      roomId:
        !draft.roomId || draft.roomId === selectedClass?.roomId
          ? (selected?.roomId ?? "")
          : draft.roomId,
    });
  }
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!value) close();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={!locked}
      closeLabel={t(($) => $.schedule.close)}
      closeButtonStyle="ghost"
    >
      <SheetHeader className="pe-16">
        <SheetTitle>
          {draft.mode === "single"
            ? t(($) => $.schedule.singleTitle)
            : t(($) => $.schedule.seriesTitle)}
        </SheetTitle>
        <Text slot="description" elementType="div">
          <SheetDescription>{t(($) => $.schedule.timezoneNote, { timezone })}</SheetDescription>
        </Text>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <form
          id="schedule-create"
          method="post"
          aria-label={t(($) => $.schedule.add)}
          aria-busy={locked}
          onSubmit={(event) => {
            event.preventDefault();
            if (locked) return;
            if (parsedPartnerCapacity?.success === false) {
              setShowPartnerErrors(true);
              const field = event.currentTarget.elements.namedItem(
                String(parsedPartnerCapacity.error.issues[0]?.path[0]),
              );
              if (field instanceof HTMLInputElement) requestAnimationFrame(() => field.focus());
              return;
            }
            setShowPartnerErrors(false);
            onSubmit?.();
          }}
        >
          <FieldGroup className="gap-4">
            {canRepeat && (
              <Field>
                <FieldLabel>{t(($) => $.schedule.sessionModeLabel)}</FieldLabel>
                <ToggleGroup
                  variant="segmented"
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={[draft.mode]}
                  isDisabled={locked || !onDraft}
                  aria-label={t(($) => $.schedule.sessionMode)}
                  onSelectionChange={(keys) => {
                    const mode = [...keys][0];
                    if (mode === "single" || mode === "weekly") set("mode", mode);
                  }}
                >
                  <ToggleGroupItem id="single">{t(($) => $.schedule.single)}</ToggleGroupItem>
                  <ToggleGroupItem id="weekly">{t(($) => $.schedule.weekly)}</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription variant="hint">
                  {draft.mode === "weekly"
                    ? t(($) => $.schedule.seriesHint)
                    : t(($) => $.schedule.singleHint)}
                </FieldDescription>
              </Field>
            )}
            {open && draft.mode === "weekly" && (
              <PreparationPicker
                scope={scope}
                kind="program"
                disabled={locked || !onDraft}
                onApply={(preparation) => {
                  if (preparation.kind !== "program") return;
                  const defaults = preparation.defaults;
                  const categories = defaults.capacity.categories;
                  setShowPartnerErrors(false);
                  onDraft?.({
                    ...draft,
                    time: defaults.local_start,
                    duration: String(defaults.duration_minutes),
                    weekdays: defaults.weekdays.map(String),
                    capacity: String(defaults.capacity.total),
                    capacityCategories: !categories
                      ? undefined
                      : "leader" in categories
                        ? {
                            leader: String(categories.leader),
                            follower: String(categories.follower),
                          }
                        : { male: String(categories.male), female: String(categories.female) },
                  });
                }}
              />
            )}
            <FieldGroup className="grid grid-cols-1 min-[380px]:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="schedule-create-class">
                  {t(($) => $.schedule.classLabel)}
                </FieldLabel>
                <NativeSelect
                  id="schedule-create-class"
                  name="class"
                  required
                  value={draft.classId}
                  disabled={locked || !onDraft}
                  onChange={(event) => selectClass(event.target.value)}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {classes.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <HintedLabel
                  htmlFor="schedule-create-instructor"
                  hint={t(($) => $.schedule.assignedInstructor)}
                >
                  {t(($) => $.schedule.instructor)}
                </HintedLabel>
                <NativeSelect
                  id="schedule-create-instructor"
                  name="instructor"
                  required
                  value={draft.instructorId}
                  disabled={locked || !onDraft}
                  onChange={(event) => set("instructorId", event.target.value)}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {instructors.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <HintedLabel htmlFor="schedule-create-room" hint={paired ? roomLimit : undefined}>
                  {t(($) => $.schedule.room)}
                </HintedLabel>
                <NativeSelect
                  id="schedule-create-room"
                  name="room"
                  required
                  value={draft.roomId}
                  disabled={locked || !onDraft}
                  onChange={(event) => set("roomId", event.target.value)}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {rooms.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              {!paired && (
                <Field>
                  <HintedLabel htmlFor="schedule-create-capacity" hint={roomLimit}>
                    {t(($) => $.sessionDetail.capacity)}
                  </HintedLabel>
                  <Input
                    id="schedule-create-capacity"
                    name="capacity"
                    type="number"
                    min={0}
                    required
                    value={draft.capacity}
                    disabled={locked || !onDraft}
                    aria-describedby={canRepeat ? undefined : "schedule-create-capacity-hint"}
                    onChange={(event) => set("capacity", event.target.value)}
                  />
                  {!canRepeat && (
                    <FieldDescription variant="hint" id="schedule-create-capacity-hint">
                      {t(($) => $.schedule.capacityLimitHint)}
                    </FieldDescription>
                  )}
                </Field>
              )}
              {paired && (
                <FieldGroup className="col-span-full grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                  {(["leader", "follower"] as const).map((category) => {
                    const invalid = Boolean(partnerErrors?.[category]);
                    const id = `schedule-create-capacity-${category}`;
                    return (
                      <Field key={category} data-invalid={invalid}>
                        <FieldLabel htmlFor={id}>
                          {t(($) => $.schedule.capacityCategories[category])}
                        </FieldLabel>
                        <Input
                          id={id}
                          name={category}
                          inputMode="numeric"
                          aria-required
                          value={partnerDraft[category]}
                          disabled={locked || !onDraft}
                          aria-invalid={invalid}
                          aria-describedby={invalid ? `${id}-error` : undefined}
                          onChange={(event) =>
                            set("capacityCategories", {
                              ...partnerDraft,
                              [category]: event.target.value,
                            })
                          }
                        />
                        {invalid && (
                          <FieldError id={`${id}-error`}>
                            {t(($) => $.schedule.categoryCapacityInvalid)}
                          </FieldError>
                        )}
                      </Field>
                    );
                  })}
                </FieldGroup>
              )}
              {legacyDraft && (
                <>
                  {(["male", "female"] as const).map((category) => (
                    <Field key={category}>
                      <FieldLabel htmlFor={`schedule-create-capacity-${category}`}>
                        {t(($) => $.schedule.capacityCategories[category])}
                      </FieldLabel>
                      <Input
                        id={`schedule-create-capacity-${category}`}
                        type="number"
                        min={0}
                        required
                        value={legacyDraft[category]}
                        disabled={locked || !onDraft}
                        onChange={(event) =>
                          set("capacityCategories", {
                            ...legacyDraft,
                            [category]: event.target.value,
                          })
                        }
                      />
                    </Field>
                  ))}
                </>
              )}
              <Field>
                <FieldLabel htmlFor="schedule-create-date">
                  {draft.mode === "weekly"
                    ? t(($) => $.schedule.firstDate)
                    : t(($) => $.schedule.date)}
                </FieldLabel>
                <Input
                  id="schedule-create-date"
                  name="date"
                  type="date"
                  required
                  value={draft.date}
                  disabled={locked || !onDraft}
                  onChange={(event) => set("date", event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="schedule-create-time">{t(($) => $.schedule.start)}</FieldLabel>
                <Input
                  id="schedule-create-time"
                  name="time"
                  type="time"
                  step={draft.mode === "weekly" ? 1 : 60}
                  required
                  value={draft.time}
                  disabled={locked || !onDraft}
                  onChange={(event) => set("time", event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="schedule-create-duration">
                  {t(($) => $.schedule.duration)}
                </FieldLabel>
                <Input
                  id="schedule-create-duration"
                  name="duration"
                  type="number"
                  min={1}
                  required={draft.mode === "single"}
                  aria-describedby="schedule-create-duration-hint"
                  value={draft.duration}
                  disabled={locked || !onDraft}
                  onChange={(event) => set("duration", event.target.value)}
                />
                <FieldDescription variant="hint" id="schedule-create-duration-hint">
                  {draft.mode === "weekly"
                    ? t(($) => $.schedule.seriesDurationHint)
                    : t(($) => $.schedule.minutes)}
                </FieldDescription>
              </Field>
              {draft.mode === "single" && (
                <Field>
                  <FieldLabel htmlFor="schedule-create-format">
                    {t(($) => $.schedule.format)}
                  </FieldLabel>
                  <NativeSelect
                    id="schedule-create-format"
                    name="format"
                    required
                    value={draft.format ?? ""}
                    disabled={locked || !onDraft}
                    onChange={(event) => {
                      const format = event.target.value;
                      if (format === "group" || format === "private") set("format", format);
                    }}
                  >
                    <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                    <NativeSelectOption value="group">
                      {t(($) => $.schedule.formats.group)}
                    </NativeSelectOption>
                    <NativeSelectOption value="private">
                      {t(($) => $.schedule.formats.private)}
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
              )}
              {draft.mode === "weekly" && (
                <Field>
                  <FieldLabel htmlFor="schedule-create-weeks">
                    {t(($) => $.schedule.seriesLength)}
                  </FieldLabel>
                  <Input
                    id="schedule-create-weeks"
                    name="weeks"
                    type="number"
                    min={1}
                    required
                    value={draft.weeks}
                    disabled={locked || !onDraft}
                    onChange={(event) => set("weeks", event.target.value)}
                  />
                  <FieldDescription variant="hint">{t(($) => $.schedule.weeks)}</FieldDescription>
                </Field>
              )}
            </FieldGroup>
            {draft.mode === "weekly" && (
              <Field>
                <FieldLabel>{t(($) => $.schedule.whichDays)}</FieldLabel>
                <ToggleGroup
                  selectionMode="multiple"
                  variant="segmented"
                  spacing={0.5}
                  selectedKeys={draft.weekdays}
                  isDisabled={locked || !onDraft}
                  aria-label={t(($) => $.schedule.whichDays)}
                  className="w-full flex-wrap"
                  onSelectionChange={(keys) => set("weekdays", [...keys].map(String))}
                >
                  {isoWeekdays.map((day, index) => {
                    const id = String(index + 1);
                    return (
                      <ToggleGroupItem id={id} key={id}>
                        {t(($) => $.schedule.weekdays[day])}
                      </ToggleGroupItem>
                    );
                  })}
                </ToggleGroup>
              </Field>
            )}
            {offsetRequests.map((request) => (
              <Field key={request.date}>
                <FieldLabel htmlFor={`schedule-offset-${request.date}`}>
                  {t(($) => $.schedule.offsetForDate, { date: formatDisplayDay(request.date) })}
                </FieldLabel>
                <NativeSelect
                  id={`schedule-offset-${request.date}`}
                  required
                  value={draft.offsets?.[request.date] ?? ""}
                  disabled={locked || !onDraft}
                  onChange={(event) =>
                    set("offsets", { ...draft.offsets, [request.date]: event.target.value })
                  }
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {request.choices.map((choice) => (
                    <NativeSelectOption key={choice.id} value={choice.id}>
                      {choice.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription variant="hint">
                  {t(($) => $.schedule.offsetHint)}
                </FieldDescription>
              </Field>
            ))}
            {offsetRequests.length === 0 && offsetChoices.length > 0 && (
              <Field>
                <FieldLabel htmlFor="schedule-create-offset">
                  {t(($) => $.schedule.offset)}
                </FieldLabel>
                <NativeSelect
                  id="schedule-create-offset"
                  name="offset"
                  required
                  value={draft.offset}
                  disabled={locked || !onDraft}
                  onChange={(event) => set("offset", event.target.value)}
                >
                  <NativeSelectOption value="">{t(($) => $.schedule.choose)}</NativeSelectOption>
                  {offsetChoices.map((offset) => (
                    <NativeSelectOption key={offset.id} value={offset.id}>
                      {offset.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription variant="hint">
                  {t(($) => $.schedule.offsetHint)}
                </FieldDescription>
              </Field>
            )}
          </FieldGroup>
        </form>
        {preview.length > 0 && (
          <section
            className="mt-4 flex flex-col gap-2"
            aria-label={t(($) => $.schedule.resultingSessions)}
          >
            <h3 className="text-sm font-medium">
              {t(($) => $.schedule.resultingSessions)} ({preview.length})
            </h3>
            <FactList facts={preview} />
          </section>
        )}
        {recoveryActions}
        {error && (
          <Alert variant="destructive" role="alert" className="mt-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert role="status" className="mt-4">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
        <p className="mt-4 flex gap-2 text-xs text-muted-foreground">
          <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {t(($) => $.schedule.createNotice)}
        </p>
      </div>
      <SheetFooter className="flex-row flex-wrap justify-end">
        <Button variant="outline" onPress={close} isDisabled={locked}>
          {t(($) => $.people.cancel)}
        </Button>
        <PendingButton
          type={onApply ? "button" : "submit"}
          form="schedule-create"
          pending={submitting || applying}
          onPress={onApply}
          isDisabled={locked || !onSubmit}
        >
          {draft.mode === "single"
            ? t(($) => $.schedule.createSingle)
            : onApply
              ? t(($) => $.schedule.createSeries)
              : t(($) => $.schedule.previewSessions)}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
