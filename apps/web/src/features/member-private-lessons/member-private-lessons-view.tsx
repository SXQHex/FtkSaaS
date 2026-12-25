import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Field, FieldLabel, FieldDescription, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Badge } from "@ftksaas/ui/components/badge";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { PlusIcon, XIcon } from "lucide-react";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
export interface PrivateLessonRow {
  id: string;
  startsAt: string;
  time: string;
  duration: string;
  title: string;
  metadata: string;
  studentNote?: string;
  hint: string;
  state: string;
  tone: "outline" | "success" | "default" | "secondary";
  actions?: ReactNode;
}
export function MemberPrivateLessonsView({
  rows,
  pending,
  onCreate,
  disabled,
  notice,
  pagination,
}: {
  rows: PrivateLessonRow[] | null;
  pending: boolean;
  onCreate: (trigger: Element) => void;
  disabled: boolean;
  notice?: ReactNode;
  pagination?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="@container mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 pt-6 pb-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => $.memberPrivateLessons.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.memberPrivateLessons.description)}
          </p>
        </div>
        <Button className="h-10" onPress={(event) => onCreate(event.target)} isDisabled={disabled}>
          <PlusIcon aria-hidden="true" />
          {t(($) => $.memberPrivateLessons.newRequest)}
        </Button>
      </header>
      <Card className="min-w-0 gap-0 py-0">
        <CardContent className="px-0">
          {pending ? (
            <div className="p-5">
              <MemberReadSkeleton label={t(($) => $.memberPrivateLessons.loading)} />
            </div>
          ) : rows === null ? (
            <p className="p-5 text-sm text-muted-foreground">
              {t(($) => $.memberPrivateLessons.unread)}
            </p>
          ) : rows.length === 0 ? (
            <Empty className="items-start rounded-none px-5 py-4 text-left">
              <EmptyDescription>{t(($) => $.memberPrivateLessons.empty)}</EmptyDescription>
            </Empty>
          ) : (
            <ItemGroup className="gap-0">
              {rows.map((row) => (
                <Item
                  role="listitem"
                  key={row.id}
                  className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 rounded-none border-0 border-b border-border px-5 py-4 last:border-b-0 @4xl:grid-cols-[4rem_minmax(0,1fr)_auto]"
                >
                  <div className="tabular-nums">
                    <time
                      dateTime={row.startsAt}
                      className="block text-base leading-[1.2] font-semibold"
                    >
                      {row.time}
                    </time>
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.duration}</p>
                  </div>
                  <ItemContent className="min-w-0 gap-0.5">
                    <ItemTitle className="wrap-anywhere">{row.title}</ItemTitle>
                    <ItemDescription size="sm" className="line-clamp-none wrap-break-word">
                      {row.metadata}
                    </ItemDescription>
                    <p className="text-xs text-muted-foreground">{row.hint}</p>
                    {row.studentNote && (
                      <p className="text-sm wrap-anywhere whitespace-pre-wrap">{row.studentNote}</p>
                    )}
                  </ItemContent>
                  <ItemActions className="col-start-2 min-w-0 flex-wrap gap-x-3 gap-y-2 @4xl:col-start-3 @4xl:justify-end">
                    <Badge
                      variant={row.tone}
                      className="h-auto min-h-5.5 max-w-full whitespace-normal"
                    >
                      {row.state}
                    </Badge>
                    {row.actions}
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
        {pagination && <CardFooter>{pagination}</CardFooter>}
      </Card>
      {notice}
    </div>
  );
}
export interface OwnRequestDraft {
  disciplineId: string;
  instructorId: string;
  day: string;
  time: string;
  duration: string;
  offset: string;
  studentNote: string;
  alternativeId: string;
  reviewed: boolean;
}
export type OwnRequestEdit =
  | [field: "reviewed", value: boolean]
  | [field: Exclude<keyof OwnRequestDraft, "reviewed">, value: string];

export function OwnRequestSheet({
  mode,
  draft,
  onFieldChange,
  disciplines,
  instructors,
  alternatives,
  offsets,
  errors,
  locked,
  pending,
  readOnly,
  notice,
  recovery,
  onClose,
  onSubmit,
  timezone,
}: {
  mode: "create" | "withdraw" | "accept";
  draft: OwnRequestDraft;
  onFieldChange: (...edit: OwnRequestEdit) => void;
  disciplines: { id: string; name: string }[];
  instructors: { id: string; name: string }[];
  alternatives: { id: string; name: string }[];
  offsets: { id: string; label: string }[];
  errors?: Partial<Record<keyof OwnRequestDraft, string>>;
  locked: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending: boolean;
  readOnly: boolean;
  notice?: ReactNode;
  recovery?: ReactNode;
  onClose: () => void;
  onSubmit?: () => void;
  timezone: string;
}) {
  const { t } = useTranslation(),
    form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (errors && Object.keys(errors).length)
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  return (
    <Sheet
      isOpen
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <SheetHeader className="pr-16">
        <SheetTitle>{t(($) => $.memberPrivateLessons.actions[mode])}</SheetTitle>
        <SheetDescription>
          {t(($) => $.memberPrivateLessons.formHint, { timezone })}
        </SheetDescription>
      </SheetHeader>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t(($) => $.memberPrivateLessons.closeSheet)}
        className="absolute top-4 right-4"
        isDisabled={locked}
        onPress={onClose}
      >
        <XIcon aria-hidden="true" />
      </Button>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 overscroll-contain">
        {notice}
        <form
          ref={form}
          id="own-request-form"
          method="post"
          noValidate
          className="space-y-4 **:data-[slot=field]:gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked) onSubmit?.();
          }}
        >
          {mode === "create" ? (
            <>
              <Field data-invalid={Boolean(errors?.disciplineId)}>
                <FieldLabel htmlFor="own-request-discipline">
                  {t(($) => $.memberPrivateLessons.discipline)}
                </FieldLabel>
                <NativeSelect
                  id="own-request-discipline"
                  required
                  value={draft.disciplineId}
                  disabled={locked || readOnly}
                  aria-invalid={Boolean(errors?.disciplineId)}
                  aria-describedby={errors?.disciplineId ? "own-discipline-error" : undefined}
                  onChange={(event) => onFieldChange("disciplineId", event.target.value)}
                >
                  <NativeSelectOption value="">
                    {t(($) => $.memberPrivateLessons.chooseDiscipline)}
                  </NativeSelectOption>
                  {disciplines.map((row) => (
                    <NativeSelectOption key={row.id} value={row.id}>
                      {row.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldError id="own-discipline-error">{errors?.disciplineId}</FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor="own-request-instructor">
                  {t(($) => $.memberPrivateLessons.instructor)}
                </FieldLabel>
                <NativeSelect
                  id="own-request-instructor"
                  value={draft.instructorId}
                  disabled={locked || readOnly}
                  onChange={(event) => onFieldChange("instructorId", event.target.value)}
                >
                  <NativeSelectOption value="">
                    {t(($) => $.memberPrivateLessons.noPreference)}
                  </NativeSelectOption>
                  {instructors.map((row) => (
                    <NativeSelectOption key={row.id} value={row.id}>
                      {row.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2">
                <Field data-invalid={Boolean(errors?.day)}>
                  <FieldLabel htmlFor="own-request-day">
                    {t(($) => $.memberPrivateLessons.day)}
                  </FieldLabel>
                  <Input
                    id="own-request-day"
                    required
                    type="date"
                    value={draft.day}
                    disabled={locked || readOnly}
                    aria-invalid={Boolean(errors?.day)}
                    aria-describedby={errors?.day ? "own-day-error" : undefined}
                    onChange={(event) => onFieldChange("day", event.target.value)}
                  />
                  <FieldError id="own-day-error">{errors?.day}</FieldError>
                </Field>
                <Field data-invalid={Boolean(errors?.time)}>
                  <FieldLabel htmlFor="own-request-time">
                    {t(($) => $.memberPrivateLessons.time)}
                  </FieldLabel>
                  <Input
                    id="own-request-time"
                    required
                    type="time"
                    step="60"
                    value={draft.time}
                    disabled={locked || readOnly}
                    aria-invalid={Boolean(errors?.time)}
                    aria-describedby={errors?.time ? "own-time-error" : undefined}
                    onChange={(event) => onFieldChange("time", event.target.value)}
                  />
                  <FieldError id="own-time-error">{errors?.time}</FieldError>
                </Field>
              </div>
              {offsets.length > 0 && (
                <Field>
                  <FieldLabel htmlFor="own-request-offset">
                    {t(($) => $.memberPrivateLessons.offset)}
                  </FieldLabel>
                  <NativeSelect
                    id="own-request-offset"
                    value={draft.offset}
                    disabled={locked || readOnly}
                    onChange={(event) => onFieldChange("offset", event.target.value)}
                  >
                    <NativeSelectOption value="">
                      {t(($) => $.memberPrivateLessons.chooseOffset)}
                    </NativeSelectOption>
                    {offsets.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              <Field>
                <FieldLabel>{t(($) => $.memberPrivateLessons.duration)}</FieldLabel>
                <ToggleGroup
                  aria-label={t(($) => $.memberPrivateLessons.duration)}
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={new Set([draft.duration])}
                  isDisabled={locked || readOnly}
                  onSelectionChange={(keys) => {
                    const value = [...keys][0];
                    if (typeof value === "string") onFieldChange("duration", value);
                  }}
                  variant="segmented"
                  className="w-full justify-start"
                >
                  {["45", "60"].map((value) => (
                    <ToggleGroupItem key={value} id={value}>
                      {t(($) => $.memberReservations.duration, { minutes: value })}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              <Field data-invalid={Boolean(errors?.studentNote)}>
                <FieldLabel htmlFor="own-request-note">
                  {t(($) => $.memberPrivateLessons.noteOptional)}
                </FieldLabel>
                <Textarea
                  id="own-request-note"
                  name="student_note"
                  placeholder={t(($) => $.memberPrivateLessons.noteExample)}
                  className="min-h-16 rounded-lg border-border bg-transparent px-3 text-sm"
                  value={draft.studentNote}
                  disabled={locked || readOnly}
                  aria-invalid={Boolean(errors?.studentNote)}
                  aria-describedby={
                    errors?.studentNote ? "own-note-hint own-note-error" : "own-note-hint"
                  }
                  onChange={(event) => onFieldChange("studentNote", event.target.value)}
                />
                <FieldDescription id="own-note-hint">
                  {t(($) => $.memberPrivateLessons.noteHint)}
                </FieldDescription>
                <FieldError id="own-note-error">{errors?.studentNote}</FieldError>
              </Field>
            </>
          ) : (
            <>
              {mode === "accept" && (
                <Field data-invalid={Boolean(errors?.alternativeId)}>
                  <FieldLabel htmlFor="own-request-alternative">
                    {t(($) => $.memberPrivateLessons.alternative)}
                  </FieldLabel>
                  <NativeSelect
                    id="own-request-alternative"
                    value={draft.alternativeId}
                    disabled={locked || readOnly}
                    aria-invalid={Boolean(errors?.alternativeId)}
                    aria-describedby={errors?.alternativeId ? "own-alternative-error" : undefined}
                    onChange={(event) => onFieldChange("alternativeId", event.target.value)}
                  >
                    <NativeSelectOption value="">
                      {t(($) => $.memberPrivateLessons.chooseAlternative)}
                    </NativeSelectOption>
                    {alternatives.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldError id="own-alternative-error">{errors?.alternativeId}</FieldError>
                </Field>
              )}
              <p className="text-sm">
                {t(($) =>
                  mode === "accept"
                    ? $.memberPrivateLessons.acceptHint
                    : $.memberPrivateLessons.withdrawHint,
                )}
              </p>
              <Field orientation="horizontal">
                <Checkbox
                  id="own-request-reviewed"
                  isSelected={draft.reviewed}
                  isDisabled={locked || readOnly}
                  onChange={(value) => onFieldChange("reviewed", value)}
                />
                <FieldLabel htmlFor="own-request-reviewed">
                  {t(($) => $.memberPrivateLessons.review)}
                </FieldLabel>
              </Field>
            </>
          )}
          <div className="space-y-0.5 rounded-lg border border-border px-3 py-2.5">
            <div className="flex flex-wrap justify-between gap-x-2">
              <span>{t(($) => $.memberPrivateLessons.right)}</span>
              <strong>{t(($) => $.memberPrivateLessons.afterApproval)}</strong>
            </div>
            <p className="text-[0.8125rem] text-muted-foreground">
              {t(($) => $.memberPrivateLessons.noReservation)}
            </p>
          </div>
        </form>
        {recovery}
      </div>
      <SheetFooter className="flex-wrap">
        <Button
          variant="outline"
          autoFocus={mode === "withdraw"}
          isDisabled={locked}
          onPress={onClose}
        >
          {t(($) => (readOnly ? $.memberPrivateLessons.close : $.memberPrivateLessons.cancel))}
        </Button>
        {!readOnly && (
          <PendingButton
            type="submit"
            form="own-request-form"
            pending={pending}
            variant={mode === "withdraw" ? "destructive" : "default"}
            isDisabled={locked || !onSubmit || (mode !== "create" && !draft.reviewed)}
          >
            {t(($) => $.memberPrivateLessons.submit[mode])}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
