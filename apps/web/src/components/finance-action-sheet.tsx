import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "@/components/completion-notice";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import {
  Field,
  FieldGroup,
  FieldSet,
  FieldLegend,
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from "@ftksaas/ui/components/alert-dialog";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import type { FinanceAction } from "@/features/finance/finance-view";

export interface FinanceDraft {
  personId: string;
  currency: string;
  amount: string;
  method: "" | "cash" | "card_pos" | "bank_transfer";
  reference: string;
  occurredAt: string;
  note: string;
  reason: string;
  direction: "increase" | "decrease";
  debtId: string;
}
export interface FinanceEffect {
  id: string;
  label: string;
  detail: string;
}
export function FinanceActionSheet({
  open,
  action,
  sourceLabel,
  draft,
  people,
  debts,
  effects,
  stage,
  accepted,
  errors,
  notice,
  pending = false,
  busy = false,
  readOnly = false,
  pinnedSelection = false,
  collectionDisplay,
  onClose,
  onDraft,
  onReview,
  onConfirm,
  onBack,
  onAccepted,
}: {
  open: boolean;
  action: Exclude<FinanceAction, "cancel">;
  sourceLabel: string;
  draft: FinanceDraft;
  people: { id: string; label: string }[];
  debts: { id: string; label: string }[];
  effects: FinanceEffect[];
  stage: "edit" | "review";
  accepted: boolean;
  errors?: Partial<Record<keyof FinanceDraft, string>>;
  notice?: ReactNode;
  pending?: boolean;
  /** İnceleme veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  busy?: boolean;
  readOnly?: boolean;
  pinnedSelection?: boolean;
  collectionDisplay?: {
    description: string;
    amountSymbol: string;
    showMember: boolean;
    debtLabel?: string;
    timezoneHint: string;
  };
  onClose: () => void;
  onDraft: (draft: FinanceDraft) => void;
  onReview?: () => void;
  onConfirm?: () => void;
  onBack: () => void;
  onAccepted: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (errors && Object.keys(errors).length)
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [errors]);
  const set = <K extends keyof FinanceDraft>(key: K, value: FinanceDraft[K]) =>
    onDraft({ ...draft, [key]: value });
  const collect = action === "collect",
    correction = action === "correct",
    changeMethod = action === "change-method",
    offset = action === "offset",
    adjust = action === "adjust";
  const submitLabel = collect
    ? t(($) => $.finance.saveCollection)
    : correction
      ? t(($) => $.finance.applyCorrection)
      : changeMethod
        ? t(($) => $.finance.applyMethodChange)
        : action === "sale-refund"
          ? t(($) => $.finance.applyRefund)
          : action === "credit-refund"
            ? t(($) => $.finance.recordRefund)
            : offset
              ? t(($) => $.finance.applyOffset)
              : t(($) => $.finance.saveAdjustment);
  const invalid = (key: keyof FinanceDraft) => Boolean(errors?.[key]);
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !pending) onClose();
      }}
      isDismissable={!pending}
      isKeyboardDismissDisabled={pending}
      showCloseButton={false}
    >
      <SheetHeader className="relative pe-14">
        <SheetTitle>{t(($) => $.finance.titles[action])}</SheetTitle>
        <SheetDescription>
          {collectionDisplay?.description ??
            (collect ? t(($) => $.finance.collectDescription) : sourceLabel)}
        </SheetDescription>
        <Button
          className="absolute inset-e-4 top-4"
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.finance.close)}
          isDisabled={pending}
          onPress={onClose}
        >
          <XIcon />
        </Button>
      </SheetHeader>
      <div
        role="region"
        aria-label={t(($) => $.finance.titles[action])}
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring scrollbar-gutter-stable overscroll-contain"
      >
        {notice}
        {stage === "edit" ? (
          <form
            id="finance-command"
            ref={formRef}
            aria-label={t(($) => $.finance.titles[action])}
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              onReview?.();
            }}
          >
            <FieldGroup>
              {collect && collectionDisplay?.showMember && (
                <Field>
                  <FieldLabel htmlFor="finance-person">{t(($) => $.finance.member)}</FieldLabel>
                  <Input id="finance-person" value={sourceLabel} readOnly />
                  {collectionDisplay.debtLabel && (
                    <FieldDescription>{collectionDisplay.debtLabel}</FieldDescription>
                  )}
                </Field>
              )}
              {collect && !collectionDisplay && (
                <Field data-invalid={invalid("personId")}>
                  <FieldLabel htmlFor="finance-person">{t(($) => $.finance.member)}</FieldLabel>
                  <NativeSelect
                    id="finance-person"
                    name="personId"
                    required
                    value={draft.personId}
                    disabled={pending || readOnly || pinnedSelection}
                    aria-invalid={invalid("personId")}
                    aria-describedby={errors?.personId ? "finance-person-error" : undefined}
                    onChange={(event) => set("personId", event.target.value)}
                  >
                    <NativeSelectOption value="">{t(($) => $.finance.choose)}</NativeSelectOption>
                    {people.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldError id="finance-person-error">{errors?.personId}</FieldError>
                </Field>
              )}
              {offset && (
                <Field data-invalid={invalid("debtId")}>
                  <FieldLabel htmlFor="finance-debt">{t(($) => $.finance.debtChoice)}</FieldLabel>
                  <NativeSelect
                    id="finance-debt"
                    name="debtId"
                    required
                    value={draft.debtId}
                    disabled={pending || readOnly}
                    aria-invalid={invalid("debtId")}
                    aria-describedby={errors?.debtId ? "finance-debt-error" : undefined}
                    onChange={(event) => set("debtId", event.target.value)}
                  >
                    <NativeSelectOption value="">{t(($) => $.finance.choose)}</NativeSelectOption>
                    {debts.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldError id="finance-debt-error">{errors?.debtId}</FieldError>
                </Field>
              )}
              {action !== "sale-refund" && !changeMethod && (
                <>
                  <Field data-invalid={invalid("amount")}>
                    <FieldLabel htmlFor="finance-amount" className="justify-between">
                      {collectionDisplay ? (
                        <>
                          {t(($) => $.finance.amount)}
                          <span
                            aria-hidden="true"
                            className="text-xs font-normal text-muted-foreground"
                          >
                            {collectionDisplay.amountSymbol}
                          </span>
                        </>
                      ) : correction ? (
                        t(($) => $.finance.correctionAmount)
                      ) : (
                        t(($) => $.finance.amountMinor)
                      )}
                    </FieldLabel>
                    {!collectionDisplay && (
                      <FieldDescription id="finance-money-hint">
                        {correction
                          ? t(($) => $.finance.correctionHint)
                          : t(($) => $.finance.moneyHint)}
                      </FieldDescription>
                    )}
                    <Input
                      id="finance-amount"
                      name="amount"
                      aria-label={
                        collectionDisplay
                          ? t(($) => $.memberProfile.collectionAmount, {
                              currency: collectionDisplay.amountSymbol,
                            })
                          : undefined
                      }
                      required
                      inputMode={collectionDisplay ? "decimal" : "numeric"}
                      value={draft.amount}
                      disabled={pending || readOnly}
                      aria-invalid={invalid("amount")}
                      aria-describedby={
                        collectionDisplay
                          ? errors?.amount
                            ? "finance-amount-error"
                            : undefined
                          : errors?.amount
                            ? "finance-money-hint finance-amount-error"
                            : "finance-money-hint"
                      }
                      onChange={(event) => set("amount", event.target.value)}
                    />
                    <FieldError id="finance-amount-error">{errors?.amount}</FieldError>
                  </Field>
                </>
              )}
              {!collectionDisplay && !changeMethod && (
                <Field data-invalid={invalid("currency")}>
                  <FieldLabel htmlFor="finance-currency">{t(($) => $.finance.currency)}</FieldLabel>
                  <Input
                    id="finance-currency"
                    name="currency"
                    required
                    value={draft.currency}
                    readOnly={!collect || pinnedSelection}
                    disabled={pending || readOnly}
                    autoComplete="off"
                    aria-invalid={invalid("currency")}
                    aria-describedby={errors?.currency ? "finance-currency-error" : undefined}
                    onChange={(event) => set("currency", event.target.value)}
                  />
                  <FieldError id="finance-currency-error">{errors?.currency}</FieldError>
                </Field>
              )}
              {(collect || correction || changeMethod) && (
                <FieldSet>
                  <FieldLegend>{t(($) => $.finance.method)}</FieldLegend>
                  <ToggleGroup
                    variant="segmented"
                    size="segmented"
                    selectionMode="single"
                    selectedKeys={new Set(draft.method ? [draft.method] : [])}
                    isDisabled={pending || readOnly || correction}
                    className="w-full max-w-full flex-wrap"
                    aria-label={t(($) => $.finance.method)}
                    aria-invalid={invalid("method")}
                    aria-describedby={errors?.method ? "finance-method-error" : undefined}
                    onSelectionChange={(keys) =>
                      set("method", String([...keys][0] ?? "") as FinanceDraft["method"])
                    }
                  >
                    <ToggleGroupItem id="cash">{t(($) => $.finance.cash)}</ToggleGroupItem>
                    <ToggleGroupItem id="card_pos">
                      {t(($) =>
                        collectionDisplay ? $.memberProfile.collectionCard : $.finance.card,
                      )}
                    </ToggleGroupItem>
                    <ToggleGroupItem id="bank_transfer">{t(($) => $.finance.bank)}</ToggleGroupItem>
                  </ToggleGroup>
                  <FieldError id="finance-method-error">{errors?.method}</FieldError>
                </FieldSet>
              )}
              {(collect || changeMethod) &&
                (draft.method === "card_pos" || draft.method === "bank_transfer") && (
                  <Field data-invalid={invalid("reference")}>
                    <FieldLabel htmlFor="finance-reference">
                      {t(($) => $.finance.reference)}
                    </FieldLabel>
                    <FieldDescription id="finance-reference-hint">
                      {t(($) => $.finance.referenceHint)}
                    </FieldDescription>
                    <Input
                      id="finance-reference"
                      name="reference"
                      required
                      value={draft.reference}
                      autoComplete="off"
                      disabled={pending || readOnly}
                      aria-invalid={invalid("reference")}
                      aria-describedby={
                        errors?.reference
                          ? "finance-reference-hint finance-reference-error"
                          : "finance-reference-hint"
                      }
                      onChange={(event) => set("reference", event.target.value)}
                    />
                    <FieldError id="finance-reference-error">{errors?.reference}</FieldError>
                  </Field>
                )}
              {(collect || correction || changeMethod || action === "credit-refund") && (
                <Field data-invalid={invalid("occurredAt")}>
                  <FieldLabel htmlFor="finance-occurred">
                    {t(($) => $.finance.occurredAt)}
                  </FieldLabel>
                  <Input
                    id="finance-occurred"
                    name="occurredAt"
                    type="datetime-local"
                    required
                    value={draft.occurredAt}
                    disabled={pending || readOnly}
                    aria-invalid={invalid("occurredAt")}
                    aria-describedby={
                      [
                        collectionDisplay ? "finance-timezone-hint" : undefined,
                        errors?.occurredAt ? "finance-occurred-error" : undefined,
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    onChange={(event) => set("occurredAt", event.target.value)}
                  />
                  {collectionDisplay && (
                    <FieldDescription id="finance-timezone-hint">
                      {collectionDisplay.timezoneHint}
                    </FieldDescription>
                  )}
                  <FieldError id="finance-occurred-error">{errors?.occurredAt}</FieldError>
                </Field>
              )}
              {(adjust || correction) && (
                <FieldSet>
                  <FieldLegend>{t(($) => $.finance.direction)}</FieldLegend>
                  <ToggleGroup
                    variant="segmented"
                    size="segmented"
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={new Set([draft.direction])}
                    isDisabled={pending || readOnly}
                    aria-label={t(($) => $.finance.direction)}
                    onSelectionChange={(keys) =>
                      set("direction", [...keys][0] === "decrease" ? "decrease" : "increase")
                    }
                  >
                    <ToggleGroupItem id="decrease">{t(($) => $.finance.decrease)}</ToggleGroupItem>
                    <ToggleGroupItem id="increase">{t(($) => $.finance.increase)}</ToggleGroupItem>
                  </ToggleGroup>
                </FieldSet>
              )}
              {collect ? (
                <Field>
                  <FieldLabel htmlFor="finance-note" className="justify-between">
                    {t(($) => $.finance.note)}
                    <span aria-hidden="true" className="font-normal text-muted-foreground">
                      {t(($) => $.finance.optional)}
                    </span>
                  </FieldLabel>
                  <Input
                    id="finance-note"
                    name="note"
                    value={draft.note}
                    disabled={pending || readOnly}
                    onChange={(event) => set("note", event.target.value)}
                  />
                </Field>
              ) : !offset ? (
                <Field data-invalid={invalid("reason")}>
                  <FieldLabel htmlFor="finance-reason">{t(($) => $.finance.reason)}</FieldLabel>
                  <Textarea
                    id="finance-reason"
                    name="reason"
                    required
                    value={draft.reason}
                    disabled={pending || readOnly}
                    aria-invalid={invalid("reason")}
                    aria-describedby={
                      errors?.reason
                        ? "finance-reason-hint finance-reason-error"
                        : "finance-reason-hint"
                    }
                    onChange={(event) => set("reason", event.target.value)}
                  />
                  <FieldDescription id="finance-reason-hint">
                    {t(($) => $.finance.reasonHint)}
                  </FieldDescription>
                  <FieldError id="finance-reason-error">{errors?.reason}</FieldError>
                </Field>
              ) : null}
            </FieldGroup>
          </form>
        ) : (
          <>
            <section aria-label={t(($) => $.finance.effects)} className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold">{t(($) => $.finance.effects)}</h3>
              {effects.length > 0 ? (
                <ItemGroup>
                  {effects.map((effect) => (
                    <Item key={effect.id} role="listitem" variant="outline" size="sm">
                      <ItemContent>
                        <ItemTitle>{effect.label}</ItemTitle>
                        <ItemDescription>{effect.detail}</ItemDescription>
                      </ItemContent>
                    </Item>
                  ))}
                </ItemGroup>
              ) : (
                <p className="text-sm text-muted-foreground">{t(($) => $.finance.noEffects)}</p>
              )}
            </section>
            <Field orientation="horizontal">
              <Checkbox
                id="finance-accepted"
                name="accepted"
                aria-labelledby="finance-accepted-label"
                isSelected={accepted}
                isDisabled={pending || readOnly}
                onChange={onAccepted}
              />
              <FieldLabel id="finance-accepted-label" htmlFor="finance-accepted">
                {t(($) => $.finance.accepted)}
              </FieldLabel>
            </Field>
          </>
        )}
      </div>
      <SheetFooter className="flex-wrap">
        <Button
          variant="outline"
          onPress={stage === "review" ? onBack : onClose}
          isDisabled={pending}
        >
          {stage === "review" ? t(($) => $.finance.back) : t(($) => $.finance.cancel)}
        </Button>
        {stage === "edit" ? (
          <PendingButton
            type="submit"
            form="finance-command"
            pending={busy}
            isDisabled={!onReview || pending || readOnly}
          >
            {t(($) => $.finance.review)}
          </PendingButton>
        ) : (
          <PendingButton
            pending={busy}
            onPress={onConfirm}
            isDisabled={!accepted || !onConfirm || pending || readOnly}
          >
            {submitLabel}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
export function FinanceCancelDialog({
  sourceLabel,
  reason,
  reasonError,
  pending,
  busy = false,
  readOnly,
  review,
  onReason,
  onClose,
  onReview,
  notice,
}: {
  sourceLabel: string;
  reason: string;
  reasonError?: string;
  pending: boolean;
  busy?: boolean;
  readOnly: boolean;
  review?: {
    effects: FinanceEffect[];
    accepted: boolean;
    onAccepted: (value: boolean) => void;
    onConfirm?: () => void;
    onBack: () => void;
  };
  onReason: (value: string) => void;
  onClose: () => void;
  onReview?: () => void;
  notice?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog
      isOpen
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] gap-0 overflow-y-auto rounded-xl border p-0 data-[size=default]:max-w-[26rem]"
      overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
      isDismissable={!pending}
      onOpenChange={(value) => {
        if (!value && !pending) onClose();
      }}
      isKeyboardDismissDisabled={pending}
    >
      <AlertDialogHeader className="place-items-start gap-0.5 px-5 pt-4 text-left">
        <AlertDialogTitle className="text-base font-semibold">
          {t(($) => $.finance.cancelCollection)}
        </AlertDialogTitle>
        <AlertDialogDescription>{sourceLabel}</AlertDialogDescription>
      </AlertDialogHeader>
      <div className="flex flex-col gap-3 px-5 py-4">
        <form
          id="finance-cancel"
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            if (!review && !pending && !readOnly) onReview?.();
          }}
        >
          <Field data-invalid={Boolean(reasonError)}>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="finance-cancel-reason">{t(($) => $.finance.reason)}</FieldLabel>
              <span aria-hidden="true" className="text-xs text-muted-foreground">
                {t(($) => $.finance.cancelReasonRequired)}
              </span>
            </div>
            <Textarea
              id="finance-cancel-reason"
              className="resize-y rounded-lg border-input bg-transparent px-3 text-sm shadow-xs read-only:bg-muted"
              name="reason"
              rows={3}
              required
              value={reason}
              readOnly={Boolean(review)}
              disabled={pending || readOnly}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={
                reasonError ? "finance-cancel-hint finance-cancel-error" : "finance-cancel-hint"
              }
              placeholder={t(($) => $.finance.cancelReasonExample)}
              onChange={(event) => onReason(event.target.value)}
            />
            <FieldDescription id="finance-cancel-hint">
              {t(($) => $.finance.cancelDescription)}
            </FieldDescription>
            <FieldError id="finance-cancel-error">{reasonError}</FieldError>
          </Field>
        </form>
        {review && (
          <section aria-label={t(($) => $.finance.effects)} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t(($) => $.finance.effects)}</h3>
            <dl className="space-y-1 rounded-lg border px-3 py-2 text-sm">
              {review.effects.map((effect) => (
                <div
                  key={effect.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-3"
                >
                  <dt className="text-muted-foreground">{effect.label}</dt>
                  <dd className="break-all font-medium tabular-nums">{effect.detail}</dd>
                </div>
              ))}
            </dl>
            <Field orientation="horizontal">
              <Checkbox
                id="finance-cancel-accepted"
                name="accepted"
                aria-labelledby="finance-cancel-accepted-label"
                isSelected={review.accepted}
                isDisabled={pending || readOnly || !review.onConfirm}
                onChange={review.onAccepted}
              />
              <FieldLabel id="finance-cancel-accepted-label" htmlFor="finance-cancel-accepted">
                {t(($) => $.finance.accepted)}
              </FieldLabel>
            </Field>
          </section>
        )}
        {notice}
      </div>
      <AlertDialogFooter className="flex-row flex-wrap justify-between border-t bg-muted/50 px-5 py-2.5 sm:justify-between">
        <Button variant="outline" onPress={review?.onBack ?? onClose} isDisabled={pending}>
          {t(($) => (review ? $.finance.back : $.finance.cancel))}
        </Button>
        {review ? (
          <PendingButton
            variant="destructive"
            pending={busy}
            onPress={review.onConfirm}
            isDisabled={!review.accepted || !review.onConfirm || pending || readOnly}
          >
            {t(($) => $.finance.cancelCollection)}
          </PendingButton>
        ) : (
          <PendingButton
            type="submit"
            form="finance-cancel"
            variant="destructive"
            pending={busy}
            isDisabled={!reason.trim() || !onReview || pending || readOnly}
          >
            {t(($) => $.finance.review)}
          </PendingButton>
        )}
      </AlertDialogFooter>
    </AlertDialog>
  );
}
