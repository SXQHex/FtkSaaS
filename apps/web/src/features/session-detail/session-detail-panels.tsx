import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import {
  Sheet,
  SheetClose,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@ftksaas/ui/components/alert-dialog";
import {
  Field,
  FieldLabel,
  FieldGroup,
  FieldDescription,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@ftksaas/ui/components/dialog";
import type { BookingCategory, BookingMode } from "@ftksaas/api-contracts";

export function SessionCommandRecovery({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Dialog isOpen isKeyboardDismissDisabled showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{t(($) => $.sessionDetail.title)}</DialogTitle>
        <DialogDescription>{t(($) => $.sessionDetail.readFailed)}</DialogDescription>
      </DialogHeader>
      {children}
    </Dialog>
  );
}

export interface SessionBookingDraft {
  query: string;
  personId: string;
  saleId: string;
  mode: BookingMode;
  category: BookingCategory | "";
  override: boolean;
  reason: string;
  reviewed: boolean;
}
export function SessionBookingSheet({
  open,
  waitlist,
  title,
  startsAt,
  timezone,
  draft,
  people,
  sales,
  categories,
  canOverride,
  onDraft,
  onSearch,
  onClose,
  onSubmit,
  locked,
  pending = false,
  notice,
  recovery,
  peoplePagination,
}: {
  open: boolean;
  waitlist: boolean;
  title: string;
  startsAt: string;
  timezone?: string;
  draft: SessionBookingDraft;
  people: { id: string; label: string }[];
  sales: { id: string; label: string }[];
  /** Categories with their own limit in this session; the member must take one of them. */
  categories: BookingCategory[];
  canOverride: boolean;
  onDraft: (draft: SessionBookingDraft) => void;
  onSearch: () => void;
  onClose: () => void;
  onSubmit?: () => void;
  locked?: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  notice?: ReactNode;
  recovery?: ReactNode;
  peoplePagination?: ReactNode;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t, i18n } = useTranslation(),
    id = useId();
  const scheduled = timezone
    ? displayDateTime(
        {
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: timezone,
        },
        i18n.language,
      ).format(new Date(startsAt))
    : undefined;
  const sessionLabel = scheduled ? `${title}, ${scheduled}` : title;
  function set<K extends keyof SessionBookingDraft>(key: K, value: SessionBookingDraft[K]) {
    onDraft({ ...draft, [key]: value, reviewed: key === "reviewed" ? Boolean(value) : false });
  }
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !locked) onClose();
      }}
      isKeyboardDismissDisabled={locked}
      isDismissable={!locked}
      showCloseButton={false}
    >
      <SheetHeader className="flex-row items-start justify-between gap-3">
        <div>
          <SheetTitle className="leading-[1.4] tracking-[-0.01em]">
            {t(($) => (waitlist ? $.sessionDetail.addWaitlist : $.sessionDetail.addParticipant))}
          </SheetTitle>
          <SheetDescription className="mt-0.5 leading-normal">
            {sessionLabel}.{" "}
            {t(($) =>
              waitlist ? $.sessionDetail.addWaitlistDescription : $.sessionDetail.addDescription,
            )}
          </SheetDescription>
        </div>
        <SheetClose
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={t(($) => $.sessionDetail.close)}
          isDisabled={locked}
        >
          <XIcon />
        </SheetClose>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
        <form
          aria-label={t(($) => $.sessionDetail.personSearch)}
          onSubmit={(event) => {
            event.preventDefault();
            onSearch();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-query`}>
                {t(($) => $.sessionDetail.personSearch)}
              </FieldLabel>
              <Input
                id={`${id}-query`}
                name="query"
                type="search"
                autoCapitalize="none"
                spellCheck={false}
                value={draft.query}
                onChange={(event) => set("query", event.target.value)}
                disabled={locked}
              />
            </Field>
            <Button type="submit" variant="outline" isDisabled={locked}>
              {t(($) => $.sessionDetail.search)}
            </Button>
          </FieldGroup>
        </form>
        {peoplePagination}
        {notice}
        <form
          id={`${id}-booking`}
          aria-label={t(($) =>
            waitlist ? $.sessionDetail.addWaitlist : $.sessionDetail.addParticipant,
          )}
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked) onSubmit?.();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-person`}>{t(($) => $.sessionDetail.person)}</FieldLabel>
              <NativeSelect
                id={`${id}-person`}
                className="w-full"
                value={draft.personId}
                onChange={(event) =>
                  onDraft({
                    ...draft,
                    personId: event.target.value,
                    saleId: "",
                    override: false,
                    reason: "",
                    reviewed: false,
                  })
                }
                disabled={locked}
              >
                <NativeSelectOption value="">
                  {t(($) => $.sessionDetail.choosePerson)}
                </NativeSelectOption>
                {people.map((person) => (
                  <NativeSelectOption key={person.id} value={person.id}>
                    {person.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {!waitlist && (
              <>
                <Field>
                  <FieldLabel htmlFor={`${id}-sale`}>{t(($) => $.sessionDetail.sale)}</FieldLabel>
                  <NativeSelect
                    id={`${id}-sale`}
                    className="w-full"
                    value={draft.saleId}
                    onChange={(event) => set("saleId", event.target.value)}
                    disabled={locked || !draft.personId}
                  >
                    <NativeSelectOption value="">
                      {t(($) => $.sessionDetail.chooseSale)}
                    </NativeSelectOption>
                    {sales.map((sale) => (
                      <NativeSelectOption key={sale.id} value={sale.id}>
                        {sale.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-mode`}>{t(($) => $.sessionDetail.mode)}</FieldLabel>
                  <NativeSelect
                    id={`${id}-mode`}
                    value={draft.mode}
                    disabled={locked}
                    onChange={(event) => {
                      if (event.target.value === "flexible" || event.target.value === "priority")
                        set("mode", event.target.value);
                    }}
                  >
                    <NativeSelectOption value="flexible">
                      {t(($) => $.sessionDetail.flexible)}
                    </NativeSelectOption>
                    <NativeSelectOption value="priority">
                      {t(($) => $.sessionDetail.priority)}
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
              </>
            )}
            {categories.length > 0 && (
              <Field>
                <FieldLabel htmlFor={`${id}-category`}>
                  {t(($) => $.sessionDetail.category)}
                </FieldLabel>
                <NativeSelect
                  id={`${id}-category`}
                  required
                  value={draft.category}
                  disabled={locked}
                  onChange={(event) =>
                    set("category", categories.find((item) => item === event.target.value) ?? "")
                  }
                >
                  <NativeSelectOption value="">
                    {t(($) => $.sessionDetail.categoryChoose)}
                  </NativeSelectOption>
                  {categories.map((category) => (
                    <NativeSelectOption key={category} value={category}>
                      {t(($) => $.sessionDetail[category])}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {!waitlist && canOverride && (
              <FieldSet>
                <FieldLegend>{t(($) => $.sessionDetail.capacity)}</FieldLegend>
                <Field orientation="horizontal">
                  <Checkbox
                    id={`${id}-override`}
                    isSelected={draft.override}
                    isDisabled={locked}
                    onChange={(value) => set("override", value)}
                  />
                  <FieldLabel htmlFor={`${id}-override`}>
                    {t(($) => $.sessionDetail.capacityOverride)}
                  </FieldLabel>
                </Field>
                <FieldDescription>{t(($) => $.sessionDetail.overrideHint)}</FieldDescription>
                {draft.override && (
                  <Field>
                    <FieldLabel htmlFor={`${id}-reason`}>
                      {t(($) => $.sessionDetail.reason)}
                    </FieldLabel>
                    <Textarea
                      id={`${id}-reason`}
                      value={draft.reason}
                      disabled={locked}
                      onChange={(event) => set("reason", event.target.value)}
                    />
                  </Field>
                )}
              </FieldSet>
            )}
            <Field orientation="horizontal">
              <Checkbox
                id={`${id}-review`}
                isSelected={draft.reviewed}
                isDisabled={locked || !draft.personId || (!waitlist && !draft.saleId)}
                onChange={(value) => set("reviewed", value)}
              />
              <FieldLabel htmlFor={`${id}-review`}>
                {t(($) => (waitlist ? $.sessionDetail.waitlistReview : $.sessionDetail.review))}
              </FieldLabel>
            </Field>
          </FieldGroup>
        </form>
        {recovery}
      </div>
      <SheetFooter className="flex-wrap">
        <Button variant="outline" isDisabled={locked} onPress={onClose}>
          {t(($) => $.sessionDetail.cancel)}
        </Button>
        <PendingButton
          type="submit"
          form={`${id}-booking`}
          pending={pending}
          isDisabled={
            locked ||
            !onSubmit ||
            !draft.reviewed ||
            !draft.personId ||
            (categories.length > 0 && !draft.category) ||
            (!waitlist && !draft.saleId) ||
            (!waitlist && draft.override && (!canOverride || !draft.reason.trim()))
          }
        >
          {t(($) => (waitlist ? $.sessionDetail.joinWaitlist : $.sessionDetail.createReservation))}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}

export function SessionAttendanceClose({
  open,
  performed,
  instructors,
  selectedInstructors,
  reviewed,
  onPerformed,
  onInstructors,
  onReviewed,
  onClose,
  onSubmit,
  locked,
  pending = false,
  notice,
  recovery,
}: {
  open: boolean;
  performed: boolean;
  instructors: { id: string; name: string }[];
  selectedInstructors: string[];
  reviewed: boolean;
  onPerformed: (value: boolean) => void;
  onInstructors: (ids: string[]) => void;
  onReviewed: (value: boolean) => void;
  onClose: () => void;
  onSubmit?: () => void;
  locked?: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  notice?: ReactNode;
  recovery?: ReactNode;
}) {
  const { t } = useTranslation(),
    id = useId(),
    safe = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      onEnter={() => safe.current?.focus()}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{t(($) => $.sessionDetail.closeTitle)}</AlertDialogTitle>
        <AlertDialogDescription>
          {t(($) => $.sessionDetail.closeDescription)}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <FieldGroup>
        <Field orientation="horizontal">
          <Checkbox
            id={`${id}-performed`}
            isSelected={performed}
            isDisabled={locked}
            onChange={onPerformed}
          />
          <FieldLabel htmlFor={`${id}-performed`}>{t(($) => $.sessionDetail.performed)}</FieldLabel>
        </Field>
        {performed && (
          <FieldSet>
            <FieldLegend>{t(($) => $.sessionDetail.performedTeachers)}</FieldLegend>
            {instructors.map((person) => (
              <Field key={person.id} orientation="horizontal">
                <Checkbox
                  id={`${id}-${person.id}`}
                  isSelected={selectedInstructors.includes(person.id)}
                  isDisabled={locked}
                  onChange={(value) =>
                    onInstructors(
                      value
                        ? [...selectedInstructors, person.id]
                        : selectedInstructors.filter((item) => item !== person.id),
                    )
                  }
                />
                <FieldLabel htmlFor={`${id}-${person.id}`}>{person.name}</FieldLabel>
              </Field>
            ))}
          </FieldSet>
        )}
        <Field orientation="horizontal">
          <Checkbox
            id={`${id}-review`}
            isSelected={reviewed}
            isDisabled={locked}
            onChange={onReviewed}
          />
          <FieldLabel htmlFor={`${id}-review`}>{t(($) => $.sessionDetail.closeReview)}</FieldLabel>
        </Field>
      </FieldGroup>
      {notice}
      {recovery}
      <AlertDialogFooter>
        <AlertDialogCancel ref={safe} autoFocus isDisabled={locked} onPress={onClose}>
          {t(($) => $.sessionDetail.cancel)}
        </AlertDialogCancel>
        <PendingButton
          pending={pending}
          isDisabled={locked || !reviewed || !onSubmit}
          onPress={onSubmit}
        >
          {t(($) => $.sessionDetail.closeAttendance)}
        </PendingButton>
      </AlertDialogFooter>
    </AlertDialog>
  );
}

export function SessionAttendanceStart({
  open,
  actualLabel,
  reason,
  accepted,
  locked,
  pending = false,
  onReason,
  onAccepted,
  onClose,
  onSubmit,
  notice,
  recovery,
}: {
  open: boolean;
  actualLabel?: string;
  reason: string;
  accepted: boolean;
  locked: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  onReason: (value: string) => void;
  onAccepted: (value: boolean) => void;
  onClose: () => void;
  onSubmit?: () => void;
  notice?: ReactNode;
  recovery?: ReactNode;
}) {
  const { t } = useTranslation(),
    id = useId(),
    safe = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      isOpen={open}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(value) => {
        if (!value && !locked) onClose();
      }}
      onEnter={() => safe.current?.focus()}
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{t(($) => $.sessionDetail.startAttendance)}</AlertDialogTitle>
        <AlertDialogDescription>
          {actualLabel
            ? t(($) => $.sessionDetail.startChosenDescription, { time: actualLabel })
            : t(($) => $.sessionDetail.startDescription)}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <form
        id={`${id}-start`}
        method="post"
        aria-label={t(($) => $.sessionDetail.startAttendance)}
        onSubmit={(event) => {
          event.preventDefault();
          if (!locked && accepted && reason.trim()) onSubmit?.();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${id}-reason`}>{t(($) => $.sessionDetail.reason)}</FieldLabel>
            <Textarea
              id={`${id}-reason`}
              name="reason"
              required
              value={reason}
              disabled={locked}
              onChange={(event) => onReason(event.target.value)}
            />
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id={`${id}-review`}
              isSelected={accepted}
              isDisabled={locked}
              onChange={onAccepted}
            />
            <FieldLabel htmlFor={`${id}-review`}>
              {actualLabel
                ? t(($) => $.sessionDetail.startChosenReview)
                : t(($) => $.sessionDetail.startReview)}
            </FieldLabel>
          </Field>
        </FieldGroup>
      </form>
      {notice}
      {recovery}
      <AlertDialogFooter>
        <AlertDialogCancel ref={safe} autoFocus isDisabled={locked} onPress={onClose}>
          {t(($) => $.sessionDetail.cancel)}
        </AlertDialogCancel>
        <PendingButton
          type="submit"
          form={`${id}-start`}
          pending={pending}
          isDisabled={locked || !accepted || !reason.trim() || !onSubmit}
        >
          {t(($) => $.sessionDetail.startAttendance)}
        </PendingButton>
      </AlertDialogFooter>
    </AlertDialog>
  );
}
