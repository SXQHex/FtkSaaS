import { useEffect, useEffectEvent, type ReactNode } from "react";
import { useForm } from "@tanstack/react-form";
import { cn } from "@ftksaas/ui/lib/utils";
import { useTranslation } from "react-i18next";
import { Text } from "react-aria-components";
import { UserPlusIcon } from "lucide-react";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import { ReadRetryButton } from "../../components/read-retry-button";
import { Badge } from "@ftksaas/ui/components/badge";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Switch } from "@ftksaas/ui/components/switch";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import type { ScheduleChoice } from "./schedule-view";
import { ScheduleEditDay, ScheduleEditDuration } from "./schedule-edit-timing";
import { schedulePanelSchema } from "./schedule-panel-validation";

type ValidatedField =
  | "date"
  | "time"
  | "duration"
  | "capacity"
  | "leader"
  | "follower"
  | "roomId"
  | "instructorId"
  | "reason"
  | "note"
  | "offset"
  | "replacementDate"
  | "replacementTime"
  | "replacementRoomId"
  | "replacementOffset";

interface ValidatedControl {
  value: string;
  onBlur: () => void;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
}

export type SchedulePanelMode = "view" | "edit" | "instructor" | "roster" | "cancel";
export interface ScheduleSessionDraft {
  date: string;
  time: string;
  duration: string;
  capacity: string;
  leader: string;
  follower: string;
  roomId: string;
  instructorId: string;
  scope: "single" | "this_and_future";
  reason: string;
  note: string;
  notify: boolean;
  replacement: boolean;
  replacementDate: string;
  replacementTime: string;
  replacementRoomId: string;
  replacementOffset?: string;
  offset: string;
  selectedPeople: string[];
  addPersonId: string;
}
export interface ScheduleFact {
  label: string;
  value: string;
  detail?: string;
  /** Set when the value could not be read. */
  onRetry?: () => void;
  quiet?: boolean;
}
export interface ScheduleSessionPanel {
  title: string;
  subtitle: string;
  badges: string[];
  currentInstructor?: string;
  scopeHint?: string;
  facts: ScheduleFact[];
  roster: { id: string; name: string; detail: string }[] | null;
  effects: ScheduleFact[];
}
export function FactList({ facts }: { facts: ScheduleFact[] }) {
  return (
    <ItemGroup className="gap-0 overflow-hidden rounded-[0.625rem] border">
      {facts.map((fact) => (
        <Item
          key={fact.label}
          role="listitem"
          size="sm"
          className="rounded-none border-0 border-t border-border px-3 py-2.5 first:border-t-0"
        >
          <ItemContent className="gap-0.5 leading-tight">
            <div className="flex justify-between gap-3">
              <span>{fact.label}</span>
              <span
                className={cn(
                  "flex items-center gap-1 text-end font-semibold tabular-nums",
                  fact.quiet && "font-medium text-muted-foreground",
                )}
              >
                {fact.value}
                {fact.onRetry && <ReadRetryButton onPress={fact.onRetry} />}
              </span>
            </div>
            {fact.detail && (
              <ItemDescription size="sm" className="leading-tight">
                {fact.detail}
              </ItemDescription>
            )}
          </ItemContent>
        </Item>
      ))}
    </ItemGroup>
  );
}

export function ScheduleSessionSheet({
  open,
  mode,
  panel,
  draft,
  originalDate,
  rooms,
  instructors,
  offsetChoices = [],
  rosterCandidates = [],
  onAddMember,
  locked = false,
  submitting = false,
  applying = false,
  notice,
  error,
  canFuture = false,
  seriesContinues = false,
  partnerLimits,
  canEdit = true,
  onClose,
  onMode,
  onDraft,
  onPreview,
  onApply,
  recoveryActions,
  onDetail,
  cancelled = false,
  readOnly = false,
  past = false,
  upcoming = false,
  pendingMove = false,
  onReplacement,
  rosterContent,
  canRoster = true,
  historyContent,
  canOperate = true,
  canDecide = true,
  canBook = true,
  onPlanReplacement,
}: {
  open: boolean;
  mode: SchedulePanelMode;
  panel: ScheduleSessionPanel;
  draft: ScheduleSessionDraft;
  originalDate: string;
  rooms: ScheduleChoice[];
  instructors: ScheduleChoice[];
  offsetChoices?: ScheduleChoice[];
  rosterCandidates?: ScheduleChoice[];
  onAddMember?: () => void;
  locked?: boolean;
  /** Gönder düğmesinde bekleme işareti. */
  submitting?: boolean;
  /** Uygula düğmesinde bekleme işareti. */
  applying?: boolean;
  notice?: string;
  error?: string;
  canFuture?: boolean;
  /** A partnered class keeps leader and follower limits; "required" once the session has them. */
  partnerLimits?: "optional" | "required";
  /** Cancelling one session leaves its verified weekly series running. */
  seriesContinues?: boolean;
  canEdit?: boolean;
  onClose: () => void;
  onMode?: (mode: SchedulePanelMode) => void;
  onDraft?: (draft: ScheduleSessionDraft) => void;
  onPreview?: (value: ScheduleSessionDraft) => Promise<void>;
  onApply?: () => void;
  recoveryActions?: ReactNode;
  onDetail?: () => void;
  cancelled?: boolean;
  readOnly?: boolean;
  past?: boolean;
  upcoming?: boolean;
  pendingMove?: boolean;
  onReplacement?: (value: ScheduleSessionDraft) => Promise<void>;
  rosterContent?: ReactNode;
  canRoster?: boolean;
  historyContent?: ReactNode;
  /** Moving a session and changing its instructor. */
  canOperate?: boolean;
  /** Cancelling a session and changing its capacity. */
  canDecide?: boolean;
  canBook?: boolean;
  onPlanReplacement?: () => void;
}) {
  const { t } = useTranslation();
  const schema = schedulePanelSchema(
    mode,
    cancelled,
    offsetChoices.map(({ id }) => id),
    partnerLimits === "required",
    t,
  );
  const form = useForm({
    defaultValues: { draft },
    validators: { onChange: schema, onSubmit: schema },
    onSubmit: async ({ value }) => {
      if (locked) return;
      if (onReplacement) await onReplacement(value.draft);
      else await onPreview?.(value.draft);
    },
  });
  const resetEditor = useEffectEvent(() => {
    form.reset({ draft });
  });
  useEffect(() => {
    resetEditor();
  }, [mode]);

  const offsetKey = offsetChoices.map(({ id }) => id).join(",");
  const validateOffsets = useEffectEvent(() => {
    void form.validate("change");
  });
  useEffect(() => {
    validateOffsets();
  }, [offsetKey]);

  const set = <K extends keyof ScheduleSessionDraft>(key: K, value: ScheduleSessionDraft[K]) => {
    const next = { ...form.getFieldValue("draft"), [key]: value };
    if (key === "date" || key === "time") next.offset = "";
    if (key === "replacementDate" || key === "replacementTime") next.replacementOffset = "";
    form.setFieldValue("draft", next);
    onDraft?.(next);
  };
  const compactFacts = past || upcoming;
  const cancelling = mode === "cancel" && !cancelled;
  const canChooseNotification = mode === "edit" || mode === "instructor" || cancelling;
  const fieldsDisabled = locked || !onDraft;

  const validatedField = (
    name: ValidatedField,
    control: (props: ValidatedControl) => ReactNode,
  ) => (
    <form.Field name={`draft.${name}`}>
      {(field) => {
        const errors = field.state.meta.isTouched ? field.state.meta.errors : [];
        const errorId = `schedule-panel-error-${name}`;
        return (
          <>
            {control({
              value: field.state.value ?? "",
              onBlur: () => {
                field.handleBlur();
                void form.validate("change");
              },
              "aria-invalid": errors.length > 0,
              "aria-describedby": errors.length ? errorId : undefined,
            })}
            <FieldError id={errorId} errors={errors} />
          </>
        );
      }}
    </form.Field>
  );
  const reasonField = (
    <Field>
      <div className="flex items-baseline justify-between gap-2">
        <FieldLabel htmlFor="schedule-session-reason">{t(($) => $.schedule.reason)}</FieldLabel>
        {!cancelled && (
          <span className="text-xs text-muted-foreground">
            {t(($) => $.schedule.cancelReasonRequired)}
          </span>
        )}
      </div>
      {validatedField("reason", (props) => (
        <Textarea
          {...props}
          id="schedule-session-reason"
          name="reason"
          readOnly={cancelled}
          required={!cancelled}
          rows={2}
          disabled={fieldsDisabled}
          onChange={(event) => set("reason", event.target.value)}
          className="max-h-48 min-h-14 resize-y! rounded-md border-input! bg-transparent!"
        />
      ))}
    </Field>
  );
  const reasonChoices =
    mode === "instructor"
      ? [
          ...(["sick", "leave", "availability", "handover"] as const).map((reason) =>
            t(($) => $.schedule.instructorReasons[reason]),
          ),
          t(($) => $.schedule.cancelReasons.other),
        ]
      : (["instructor", "room", "attendance", "other"] as const).map((reason) =>
          t(($) => $.schedule.cancelReasons[reason]),
        );
  const chosenReasonFields = (
    <>
      <Field>
        <div className="flex items-baseline justify-between gap-2">
          <FieldLabel htmlFor="schedule-cancel-reason">
            {t(($) => $.schedule.cancelReason)}
          </FieldLabel>
          <span id="schedule-cancel-reason-hint" className="text-xs text-muted-foreground">
            {t(($) => $.schedule.cancelReasonRequired)}
          </span>
        </div>
        {validatedField("reason", (props) => (
          <NativeSelect
            {...props}
            id="schedule-cancel-reason"
            name="reason"
            required
            disabled={fieldsDisabled}
            onChange={(event) => set("reason", event.target.value)}
          >
            <NativeSelectOption value="">
              {t(($) => $.schedule.cancelReasonChoose)}
            </NativeSelectOption>
            {reasonChoices.map((reason) => (
              <NativeSelectOption key={reason} value={reason}>
                {reason}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ))}
      </Field>
      <Field>
        <div className="flex items-baseline justify-between gap-2">
          <FieldLabel htmlFor="schedule-session-reason">
            {t(($) => $.schedule.cancelNote)}
          </FieldLabel>
          <span className="text-xs text-muted-foreground">
            {draft.reason === t(($) => $.schedule.cancelReasons.other)
              ? t(($) => $.schedule.cancelReasonRequired)
              : t(($) => $.schedule.cancelNoteOptional)}
          </span>
        </div>
        {validatedField("note", (props) => (
          <Textarea
            {...props}
            id="schedule-session-reason"
            name="note"
            rows={2}
            disabled={fieldsDisabled}
            onChange={(event) => set("note", event.target.value)}
            className="max-h-48 min-h-14 resize-y! rounded-md border-input! bg-transparent!"
          />
        ))}
      </Field>
    </>
  );
  const effects = panel.effects.length > 0 && (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">
        {mode === "cancel" ? t(($) => $.schedule.cancellationEffect) : t(($) => $.schedule.effect)}
      </h3>
      <FactList facts={panel.effects} />
    </section>
  );
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={(readOnly || upcoming) && !locked}
      closeLabel={t(($) => $.schedule.close)}
      closeButtonStyle="ghost"
    >
      <SheetHeader className={readOnly || upcoming ? "pe-16" : undefined}>
        <SheetTitle>
          {mode === "view" ? panel.title : t(($) => $.schedule.panelTitles[mode])}
        </SheetTitle>
        <Text slot="description" elementType="div">
          <SheetDescription>
            {upcoming && mode !== "view" && `${panel.title} · `}
            {panel.subtitle}
          </SheetDescription>
        </Text>
      </SheetHeader>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        role="region"
        aria-label={t(($) => $.schedule.panelTitles[mode])}
        tabIndex={0}
      >
        {mode === "view" ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              {panel.badges.map((badge, index) => (
                <Badge key={index} variant={upcoming && index === 0 ? "outline" : "secondary"}>
                  {badge}
                </Badge>
              ))}
            </div>
            {compactFacts ? (
              <FactList facts={panel.facts} />
            ) : (
              <ItemGroup className="gap-0">
                {panel.facts.map((fact) => (
                  <Item key={fact.label} role="listitem" size="sm" variant="outline">
                    <ItemContent>
                      <ItemDescription>{fact.label}</ItemDescription>
                      <ItemTitle>{fact.value}</ItemTitle>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            )}
            {past && (
              <p className="mt-2 text-xs text-muted-foreground">
                {cancelled
                  ? t(($) => $.schedule.cancelledReadOnly)
                  : t(($) => $.schedule.pastReadOnly)}
              </p>
            )}
            {!readOnly && (!upcoming || canRoster) && (
              <section className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{t(($) => $.schedule.fixedGroup)}</h3>
                  {canBook && (
                    <Button
                      variant="outline"
                      size="sm"
                      onPress={() => onMode?.("roster")}
                      isDisabled={locked || !onMode || !canRoster}
                    >
                      <UserPlusIcon data-icon="inline-start" />
                      {t(($) => $.schedule.addMember)}
                    </Button>
                  )}
                </div>
                {rosterContent ??
                  (panel.roster?.length ? (
                    <ItemGroup>
                      {panel.roster.map((person) => (
                        <Item key={person.id} role="listitem" size="sm">
                          <ItemContent>
                            <ItemTitle>{person.name}</ItemTitle>
                            <ItemDescription>{person.detail}</ItemDescription>
                          </ItemContent>
                        </Item>
                      ))}
                    </ItemGroup>
                  ) : (
                    <Empty>
                      <EmptyDescription>
                        {panel.roster === null
                          ? t(($) => $.schedule.unknown)
                          : t(($) => $.schedule.emptyRoster)}
                      </EmptyDescription>
                    </Empty>
                  ))}
              </section>
            )}
            {upcoming && (pendingMove || panel.scopeHint) && (
              <p className="text-xs text-muted-foreground">
                {pendingMove ? t(($) => $.schedule.pendingInstructorMove) : panel.scopeHint}
              </p>
            )}
            {upcoming && onDetail && (
              <Button
                variant="muted-link"
                size="sm"
                className="self-start px-0"
                onPress={onDetail}
                isDisabled={locked}
              >
                {t(($) => $.schedule.openDetail)}
              </Button>
            )}
          </div>
        ) : mode === "roster" && rosterContent ? (
          rosterContent
        ) : (
          <form
            id="schedule-session"
            method="post"
            noValidate
            aria-label={t(($) => $.schedule.panelTitles[mode])}
            aria-busy={locked}
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked && (onPreview || onReplacement)) void form.handleSubmit();
            }}
          >
            <FieldGroup className="gap-4">
              {mode === "edit" && (
                <FieldGroup className="grid grid-cols-1 min-[380px]:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    {validatedField("date", (props) => (
                      <ScheduleEditDay
                        {...props}
                        originalDate={originalDate}
                        disabled={fieldsDisabled}
                        onChange={(date) => set("date", date)}
                      />
                    ))}
                  </div>
                  <Field>
                    <FieldLabel htmlFor="schedule-session-time">
                      {t(($) => $.schedule.start)}
                    </FieldLabel>
                    {validatedField("time", (props) => (
                      <Input
                        {...props}
                        id="schedule-session-time"
                        name="time"
                        type="time"
                        step={60}
                        required

                        disabled={fieldsDisabled}
                        onChange={(event) => set("time", event.target.value)}
                      />
                    ))}
                  </Field>
                  <div
                    className={cn(
                      "flex min-w-0 flex-col gap-1",
                      canDecide && partnerLimits && "min-[380px]:col-span-2",
                    )}
                  >
                    {validatedField("duration", (props) => (
                      <ScheduleEditDuration
                        {...props}
                        disabled={fieldsDisabled}
                        onChange={(duration) => set("duration", duration)}
                      />
                    ))}
                  </div>
                  {canDecide && !partnerLimits && (
                    <Field>
                      <FieldLabel htmlFor="schedule-session-capacity">
                        {t(($) => $.sessionDetail.capacity)}
                      </FieldLabel>
                      {validatedField("capacity", (props) => (
                        <Input
                          {...props}
                          id="schedule-session-capacity"
                          name="capacity"
                          type="number"
                          min={0}
                          required

                          disabled={fieldsDisabled}
                          onChange={(event) => set("capacity", event.target.value)}
                        />
                      ))}
                    </Field>
                  )}
                  {canDecide &&
                    partnerLimits &&
                    (["leader", "follower"] as const).map((category) => (
                      <Field key={category}>
                        <FieldLabel htmlFor={`schedule-session-${category}`}>
                          {t(($) => $.schedule.capacityCategories[category])}
                        </FieldLabel>
                        {validatedField(category, (props) => (
                          <Input
                            {...props}
                            id={`schedule-session-${category}`}
                            name={category}
                            type="number"
                            min={0}
                            required={partnerLimits === "required"}
                            disabled={fieldsDisabled}
                            onChange={(event) => set(category, event.target.value)}
                          />
                        ))}
                      </Field>
                    ))}
                  {canDecide && partnerLimits === "optional" && (
                    <FieldDescription className="min-[380px]:col-span-2">
                      {t(($) => $.schedule.partnerLimitsOptional, { total: draft.capacity })}
                    </FieldDescription>
                  )}
                  <Field className="min-[380px]:col-span-2">
                    <FieldLabel htmlFor="schedule-session-room">
                      {t(($) => $.schedule.room)}
                    </FieldLabel>
                    {validatedField("roomId", (props) => (
                      <NativeSelect
                        {...props}
                        id="schedule-session-room"
                        name="room"
                        required

                        disabled={locked || !onDraft}
                        onChange={(event) => set("roomId", event.target.value)}
                      >
                        <NativeSelectOption value="">
                          {t(($) => $.schedule.choose)}
                        </NativeSelectOption>
                        {rooms.map((room) => (
                          <NativeSelectOption key={room.id} value={room.id}>
                            {room.label}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ))}
                  </Field>
                  {offsetChoices.length > 0 && (
                    <Field className="min-[380px]:col-span-2">
                      <FieldLabel htmlFor="schedule-session-offset">
                        {t(($) => $.schedule.offset)}
                      </FieldLabel>
                      {validatedField("offset", (props) => (
                        <NativeSelect
                          {...props}
                          id="schedule-session-offset"
                          name="offset"
                          required

                          disabled={locked || !onDraft}
                          onChange={(event) => set("offset", event.target.value)}
                        >
                          <NativeSelectOption value="">
                            {t(($) => $.schedule.choose)}
                          </NativeSelectOption>
                          {offsetChoices.map((offset) => (
                            <NativeSelectOption key={offset.id} value={offset.id}>
                              {offset.label}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      ))}
                      <FieldDescription>{t(($) => $.schedule.offsetHint)}</FieldDescription>
                    </Field>
                  )}
                </FieldGroup>
              )}
              {mode === "instructor" && (
                <Field>
                  <FieldLabel htmlFor="schedule-session-instructor">
                    {t(($) => $.schedule.newInstructor)}
                  </FieldLabel>
                  {validatedField("instructorId", (props) => (
                    <NativeSelect
                      {...props}
                      id="schedule-session-instructor"
                      name="instructor"
                      required

                      disabled={locked || !onDraft}
                      onChange={(event) => set("instructorId", event.target.value)}
                    >
                      <NativeSelectOption value="">
                        {t(($) => $.schedule.choose)}
                      </NativeSelectOption>
                      {instructors.map((person) => (
                        <NativeSelectOption key={person.id} value={person.id}>
                          {person.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ))}
                  {panel.currentInstructor && (
                    <FieldDescription variant="hint">
                      {t(($) => $.schedule.currentInstructor, { name: panel.currentInstructor })}
                    </FieldDescription>
                  )}
                </Field>
              )}
              {mode === "cancel" && cancelled && reasonField}
              {(mode === "instructor" || cancelling) && chosenReasonFields}
              {canFuture && (mode === "edit" || mode === "instructor") && (
                <FieldSet>
                  <FieldLegend variant="label">{t(($) => $.schedule.changeScope)}</FieldLegend>
                  <RadioGroup
                    value={draft.scope}
                    aria-label={t(($) => $.schedule.changeScope)}
                    className="gap-2"
                    isDisabled={fieldsDisabled}
                    onChange={(value) => {
                      if (value === "single" || value === "this_and_future") set("scope", value);
                    }}
                  >
                    {(["single", "this_and_future"] as const).map((scope) => (
                      <Field
                        orientation="horizontal"
                        className="min-h-11 items-start gap-2.5 rounded-lg border border-border px-3 py-2 has-[[data-selected]]:border-foreground"
                        key={scope}
                      >
                        <RadioGroupItem
                          value={scope}
                          className="mt-0.5"
                          id={`schedule-session-scope-${scope}`}
                          aria-describedby={`schedule-session-scope-hint-${scope}`}
                        />
                        <div className="min-w-0 flex-1">
                          <FieldLabel
                            htmlFor={`schedule-session-scope-${scope}`}
                            className="whitespace-normal"
                          >
                            {t(($) => $.schedule.scopes[scope])}
                          </FieldLabel>
                          <FieldDescription
                            id={`schedule-session-scope-hint-${scope}`}
                            variant="hint"
                          >
                            {mode === "instructor"
                              ? t(($) => $.schedule.scopeHints.instructor[scope])
                              : t(($) => $.schedule.scopeHints.edit[scope])}
                          </FieldDescription>
                        </div>
                      </Field>
                    ))}
                  </RadioGroup>
                </FieldSet>
              )}
              {cancelling && seriesContinues && (
                <FieldSet>
                  <FieldLegend variant="label">{t(($) => $.schedule.cancelScope)}</FieldLegend>
                  <div className="rounded-lg border border-foreground px-3 py-2">
                    <p className="text-sm font-medium">{t(($) => $.schedule.scopes.single)}</p>
                    <FieldDescription variant="hint">
                      {t(($) => $.schedule.cancelSingleHint)}
                    </FieldDescription>
                  </div>
                </FieldSet>
              )}
              {mode === "roster" && (
                <FieldSet>
                  <FieldLegend variant="label">{t(($) => $.schedule.fixedGroup)}</FieldLegend>
                  <Field>
                    <FieldLabel htmlFor="schedule-roster-add">
                      {t(($) => $.schedule.addMember)}
                    </FieldLabel>
                    <NativeSelect
                      id="schedule-roster-add"
                      value={draft.addPersonId}
                      disabled={locked || !onDraft}
                      onChange={(event) => set("addPersonId", event.target.value)}
                    >
                      <NativeSelectOption value="">
                        {t(($) => $.schedule.choose)}
                      </NativeSelectOption>
                      {rosterCandidates.map((person) => (
                        <NativeSelectOption key={person.id} value={person.id}>
                          {person.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <Button
                      type="button"
                      variant="outline"
                      onPress={onAddMember}
                      isDisabled={locked || !onAddMember || !draft.addPersonId}
                    >
                      {t(($) => $.schedule.addMember)}
                    </Button>
                  </Field>
                  {panel.roster?.map((person) => (
                    <Field key={person.id} orientation="horizontal">
                      <Checkbox
                        id={`schedule-roster-${person.id}`}
                        isSelected={draft.selectedPeople.includes(person.id)}
                        isDisabled={locked || !onDraft}
                        onChange={(selected) =>
                          set(
                            "selectedPeople",
                            selected
                              ? [...draft.selectedPeople, person.id]
                              : draft.selectedPeople.filter((id) => id !== person.id),
                          )
                        }
                      />
                      <FieldLabel
                        htmlFor={`schedule-roster-${person.id}`}
                        className="flex min-w-0 flex-col items-start gap-1 py-2 whitespace-normal"
                      >
                        <span>{person.name}</span>
                        <span className="text-xs font-normal text-muted-foreground">
                          {person.detail}
                        </span>
                      </FieldLabel>
                    </Field>
                  )) ?? <FieldDescription>{t(($) => $.schedule.unknown)}</FieldDescription>}
                </FieldSet>
              )}
              {mode !== "instructor" && mode !== "cancel" && reasonField}
              {mode === "cancel" && (
                <>
                  <Field orientation="horizontal">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <FieldLabel htmlFor="schedule-replacement">
                        {t(($) => $.schedule.planReplacement)}
                      </FieldLabel>
                      <FieldDescription>{t(($) => $.schedule.replacementHint)}</FieldDescription>
                    </div>
                    <Switch
                      id="schedule-replacement"
                      isSelected={draft.replacement}
                      isDisabled={locked || !onDraft}
                      onChange={(value) => set("replacement", value)}
                    />
                  </Field>
                  {draft.replacement && (
                    <FieldGroup className="grid grid-cols-1 min-[380px]:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="schedule-replacement-date">
                          {t(($) => $.schedule.date)}
                        </FieldLabel>
                        {validatedField("replacementDate", (props) => (
                          <Input
                            {...props}
                            id="schedule-replacement-date"
                            name="replacement-date"
                            type="date"
                            required

                            disabled={locked || !onDraft}
                            onChange={(event) => set("replacementDate", event.target.value)}
                          />
                        ))}
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="schedule-replacement-time">
                          {t(($) => $.schedule.start)}
                        </FieldLabel>
                        {validatedField("replacementTime", (props) => (
                          <Input
                            {...props}
                            id="schedule-replacement-time"
                            name="replacement-time"
                            type="time"
                            required
                            step={60}

                            disabled={locked || !onDraft}
                            onChange={(event) => set("replacementTime", event.target.value)}
                          />
                        ))}
                      </Field>
                      <Field className="min-[380px]:col-span-2">
                        <FieldLabel htmlFor="schedule-replacement-room">
                          {t(($) => $.schedule.room)}
                        </FieldLabel>
                        {validatedField("replacementRoomId", (props) => (
                          <NativeSelect
                            {...props}
                            id="schedule-replacement-room"
                            name="replacement-room"
                            required

                            disabled={locked || !onDraft}
                            onChange={(event) => set("replacementRoomId", event.target.value)}
                          >
                            {rooms.map((room) => (
                              <NativeSelectOption key={room.id} value={room.id}>
                                {room.label}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                        ))}
                      </Field>
                    </FieldGroup>
                  )}
                  {draft.replacement && offsetChoices.length > 0 && (
                    <Field>
                      <FieldLabel htmlFor="schedule-replacement-offset">
                        {t(($) => $.schedule.offset)}
                      </FieldLabel>
                      {validatedField("replacementOffset", (props) => (
                        <NativeSelect
                          {...props}
                          id="schedule-replacement-offset"
                          required

                          disabled={locked || !onDraft}
                          onChange={(event) => set("replacementOffset", event.target.value)}
                        >
                          <NativeSelectOption value="">
                            {t(($) => $.schedule.choose)}
                          </NativeSelectOption>
                          {offsetChoices.map((offset) => (
                            <NativeSelectOption key={offset.id} value={offset.id}>
                              {offset.label}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      ))}
                      <FieldDescription>{t(($) => $.schedule.offsetHint)}</FieldDescription>
                    </Field>
                  )}
                </>
              )}
              {!cancelling && effects}
              {canChooseNotification && (
                <Field orientation="horizontal">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <FieldLabel
                      id="schedule-session-notify-label"
                      htmlFor="schedule-session-notify"
                    >
                      {t(($) => $.schedule.notify)}
                    </FieldLabel>
                    <FieldDescription id="schedule-session-notify-description">
                      {cancelling
                        ? t(($) => $.schedule.cancelNotificationDescription)
                        : t(($) => $.schedule.notificationDescription)}
                    </FieldDescription>
                  </div>
                  <Switch
                    id="schedule-session-notify"
                    aria-labelledby="schedule-session-notify-label"
                    aria-describedby="schedule-session-notify-description"
                    isSelected={draft.notify}
                    isDisabled={fieldsDisabled}
                    onChange={(value) => set("notify", value)}
                    className="not-data-selected:bg-(--control-outline-border) data-[size=default]:w-9 data-selected:[&_[data-slot=switch-thumb]]:translate-x-4! [&_[data-slot=switch-thumb]]:bg-background!"
                  />
                </Field>
              )}
              {cancelling && effects}
            </FieldGroup>
          </form>
        )}
        {historyContent}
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
      </div>
      <SheetFooter
        className={
          upcoming && mode === "view"
            ? "flex-row flex-wrap gap-2 max-[420px]:[&>button]:px-2"
            : "flex-row flex-wrap gap-2"
        }
      >
        {mode === "view" && readOnly && onDetail && (
          <Button variant="outline" onPress={onDetail} isDisabled={locked}>
            {t(($) => $.schedule.openAttendance)}
          </Button>
        )}
        {(!upcoming || mode !== "view") && (
          <Button
            variant="outline"
            autoFocus={mode === "cancel"}
            onPress={upcoming ? () => onMode?.("view") : onClose}
            isDisabled={locked}
          >
            {upcoming
              ? t(($) => $.schedule.back)
              : readOnly
                ? t(($) => $.schedule.close)
                : t(($) => $.people.cancel)}
          </Button>
        )}
        {mode === "view" ? (
          <>
            {!readOnly && (
              <>
                {onPlanReplacement && (
                  <Button onPress={onPlanReplacement} isDisabled={locked}>
                    {t(($) => $.schedule.planReplacement)}
                  </Button>
                )}
                {canDecide && (
                  <Button
                    variant={upcoming ? "ghost" : "destructive"}
                    className={
                      upcoming
                        ? "me-auto px-2.5 text-destructive hover:text-destructive"
                        : undefined
                    }
                    onPress={() => onMode?.("cancel")}
                    isDisabled={locked || !onMode}
                  >
                    {t(($) => $.schedule.panelTitles.cancel)}
                  </Button>
                )}
                {canOperate && (
                  <>
                    <Button
                      variant="outline"
                      onPress={() => onMode?.("instructor")}
                      isDisabled={locked || !onMode || !canEdit || pendingMove}
                    >
                      {t(($) => $.schedule.panelTitles.instructor)}
                    </Button>
                    <Button
                      variant={upcoming ? "default" : "outline"}
                      aria-label={t(($) => $.schedule.panelTitles.edit)}
                      onPress={() => onMode?.("edit")}
                      isDisabled={locked || !onMode || !canEdit}
                    >
                      {upcoming
                        ? t(($) => $.schedule.editAction)
                        : t(($) => $.schedule.panelTitles.edit)}
                    </Button>
                  </>
                )}
              </>
            )}
            {onDetail && !upcoming && !readOnly && (
              <Button onPress={onDetail} isDisabled={locked}>
                {t(($) => $.schedule.openDetail)}
              </Button>
            )}
          </>
        ) : mode !== "roster" ? (
          <form.Subscribe
            selector={({ canSubmit, isSubmitting, values }) => ({
              canSubmit: canSubmit && schema.safeParse(values).success,
              isSubmitting,
            })}
          >
            {({ canSubmit, isSubmitting }) => {
              const disabled = locked || !canSubmit || isSubmitting;
              return (
                <>
                  {cancelling ? (
                    <PendingButton
                      type={onApply ? "button" : "submit"}
                      form="schedule-session"
                      variant="destructive"
                      pending={submitting || applying}
                      onPress={onApply}
                      isDisabled={disabled || (!onApply && !onPreview)}
                    >
                      {t(($) => $.schedule.panelTitles.cancel)}
                    </PendingButton>
                  ) : onReplacement ? (
                    <PendingButton
                      type="submit"
                      form="schedule-session"
                      pending={submitting}
                      isDisabled={disabled}
                    >
                      {t(($) => $.schedule.replacementAction)}
                    </PendingButton>
                  ) : (
                    <PendingButton
                      type={onApply ? "button" : "submit"}
                      form="schedule-session"
                      pending={submitting || applying}
                      onPress={onApply}
                      isDisabled={disabled || (!onApply && !onPreview)}
                    >
                      {onApply && !submitting && !applying
                        ? t(($) => $.schedule.apply)
                        : mode === "instructor"
                          ? t(($) => $.schedule.panelTitles.instructor)
                          : t(($) => $.schedule.saveChange)}
                    </PendingButton>
                  )}
                </>
              );
            }}
          </form.Subscribe>
        ) : null}
      </SheetFooter>
    </Sheet>
  );
}
