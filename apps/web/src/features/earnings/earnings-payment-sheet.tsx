import { formatMajorAmountInput } from "../../lib/money";
import { useId, useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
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
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { PendingButton } from "@/components/completion-notice";
import { Button } from "@ftksaas/ui/components/button";
export interface EarningsPaymentDraft {
  personId: string;
  amount: string;
  date: string;
  method: "bank_transfer" | "cash" | "card_pos" | "";
  reference: string;
  direction: "increase" | "decrease";
  reason: string;
  earningIds: string[];
  note?: string;
  approvedAdvance?: string;
}
export function EarningsPaymentSheet({
  mode,
  draft,
  description,
  canSubmit,
  showMethod,
  showReference,
  onDraft,
  onFormatAmount,
  people,
  currency,
  maxDate,
  remaining,
  history,
  earnings,
  effect,
  advance,
  notice,
  errors,
  locked = false,
  pending,
  readOnly = false,
  allowPersonSelection = false,
  onSubmit,
  onClose,
}: {
  mode: "new" | "correct";
  draft: EarningsPaymentDraft;
  description: string;
  canSubmit: boolean;
  showMethod: boolean;
  showReference: boolean;
  onDraft: (value: EarningsPaymentDraft) => void;
  onFormatAmount: (value: string) => void;
  people: { id: string; name: string }[];
  currency?: string;
  maxDate: string;
  remaining?: string;
  history: { id: string; title: string; amount: string; date: string; reason: string | null }[];
  earnings: { id: string; title: string; amount: string }[] | null;
  effect?: { label: string; value: string; hint: string; projected?: string };
  notice?: ReactNode;
  advance?: { minor: string; label: string };
  errors?: Partial<
    Record<"personId" | "amount" | "date" | "reference" | "reason" | "earningIds", string>
  >;
  locked?: boolean;
  pending: boolean;
  readOnly?: boolean;
  allowPersonSelection?: boolean;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    id = useId(),
    form = useRef<HTMLFormElement>(null),
    disabled = locked || readOnly;
  const set = <K extends keyof EarningsPaymentDraft>(key: K, value: EarningsPaymentDraft[K]) =>
    onDraft({ ...draft, [key]: value });
  const focused = useRef(false);
  useEffect(() => {
    if (!disabled && !focused.current) {
      form.current?.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.focus();
      focused.current = true;
    }
  }, [disabled]);
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={!locked}
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.finance.close)}
    >
      <SheetHeader className="pe-16">
        <SheetTitle>
          {mode === "new" ? t(($) => $.earnings.pay) : t(($) => $.earnings.correctTitle)}
        </SheetTitle>
        <SheetDescription>{description}</SheetDescription>
      </SheetHeader>
      <form
        id={id}
        ref={form}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 text-sm"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && canSubmit) onSubmit();
        }}
      >
        <FieldGroup className="gap-y-4 [&_input:not([type=checkbox])]:rounded-lg [&_input:not([type=checkbox])]:border-(--control-outline-border) [&_select]:rounded-lg [&_select]:border-(--control-outline-border)">
          {notice}
          {mode === "new" ? (
            <>
              <Field>
                <FieldLabel htmlFor={`${id}-person`}>{t(($) => $.earnings.instructor)}</FieldLabel>
                <NativeSelect
                  className="w-full"
                  id={`${id}-person`}
                  value={draft.personId}
                  onChange={(event) => set("personId", event.target.value)}
                  disabled={locked || (readOnly && !allowPersonSelection)}
                  aria-invalid={!!errors?.personId}
                  aria-describedby={`${id}-person-help`}
                >
                  <NativeSelectOption value="">
                    {t(($) => $.earnings.selectInstructor)}
                  </NativeSelectOption>
                  {people.map((row) => (
                    <NativeSelectOption key={row.id} value={row.id}>
                      {row.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription className="text-xs leading-normal" id={`${id}-person-help`}>
                  {errors?.personId ?? remaining}
                </FieldDescription>
              </Field>
              <FieldSet className="gap-2">
                <FieldLegend variant="label" className="text-[0.8125rem] leading-normal">
                  {t(($) => $.earnings.selectedEarnings)}
                </FieldLegend>
                <FieldDescription className="text-xs leading-normal" id={`${id}-earnings-help`}>
                  {errors?.earningIds ?? t(($) => $.earnings.earningSelectionHelp)}
                </FieldDescription>
                <FieldGroup>
                  {earnings === null ? (
                    <FieldDescription>{t(($) => $.earnings.unread)}</FieldDescription>
                  ) : !earnings.length ? (
                    <FieldDescription>{t(($) => $.earnings.emptyTabs.lines)}</FieldDescription>
                  ) : (
                    earnings.map((row) => (
                      <Field key={row.id} orientation="horizontal">
                        <Checkbox
                          id={`${id}-${row.id}`}
                          isSelected={draft.earningIds.includes(row.id)}
                          isDisabled={disabled}
                          onChange={(checked) =>
                            set(
                              "earningIds",
                              checked
                                ? [...draft.earningIds, row.id]
                                : draft.earningIds.filter((value) => value !== row.id),
                            )
                          }
                          aria-describedby={`${id}-earnings-help`}
                        />
                        <FieldLabel htmlFor={`${id}-${row.id}`}>
                          {row.title} · {row.amount}
                        </FieldLabel>
                      </Field>
                    ))
                  )}
                </FieldGroup>
              </FieldSet>
            </>
          ) : (
            <>
              <ul className="divide-y rounded-[0.625rem] border">
                {history.map((row) => (
                  <li key={row.id} className="grid gap-0.5 px-3 py-2.5">
                    <div className="flex justify-between gap-3">
                      {row.title}
                      <b className="font-semibold tabular-nums">{row.amount}</b>
                    </div>
                    <div className="text-[0.8125rem] leading-normal text-muted-foreground">
                      {row.date}
                      {row.reason && (
                        <>
                          {" "}
                          · <span>{row.reason}</span>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <Field>
                <FieldLabel>{t(($) => $.earnings.correction)}</FieldLabel>
                <ToggleGroup
                  variant="segmented"
                  size="segmented"
                  spacing={0.5}
                  aria-label={t(($) => $.earnings.correction)}
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={[draft.direction]}
                  isDisabled={disabled}
                  onSelectionChange={(keys) => {
                    const value = [...keys][0];
                    if (value === "increase" || value === "decrease") set("direction", value);
                  }}
                >
                  <ToggleGroupItem id="increase">{t(($) => $.earnings.increase)}</ToggleGroupItem>
                  <ToggleGroupItem id="decrease">{t(($) => $.earnings.decrease)}</ToggleGroupItem>
                </ToggleGroup>
              </Field>
            </>
          )}
          <div
            className={
              mode === "new"
                ? "grid grid-cols-[minmax(0,1fr)_13.75rem] gap-4 max-[360px]:grid-cols-1"
                : "w-full"
            }
          >
            <Field data-invalid={!!errors?.amount}>
              <FieldLabel className="w-full justify-between" htmlFor={`${id}-amount`}>
                {mode === "new" ? t(($) => $.earnings.amount) : t(($) => $.earnings.difference)}
                {currency && (
                  <>
                    <span className="sr-only">{` · ${currency}`}</span>
                    <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
                      {currency === "TRY" ? "₺" : currency}
                    </span>
                  </>
                )}
              </FieldLabel>
              <Input
                id={`${id}-amount`}
                inputMode="decimal"
                aria-label={[
                  mode === "new" ? t(($) => $.earnings.amount) : t(($) => $.earnings.difference),
                  currency,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                className={mode === "correct" ? "max-w-32 tabular-nums" : "tabular-nums"}
                value={draft.amount}
                onChange={(event) => set("amount", event.target.value)}
                onBlur={() => {
                  if (!currency) return;
                  const formatted = formatMajorAmountInput(draft.amount, currency);
                  if (formatted !== draft.amount) onFormatAmount(formatted);
                }}
                disabled={disabled}
                aria-invalid={!!errors?.amount}
                aria-describedby={errors?.amount ? `${id}-amount-error` : undefined}
              />
              {errors?.amount && <FieldError id={`${id}-amount-error`}>{errors.amount}</FieldError>}
            </Field>
            {mode === "new" && (
              <Field>
                <FieldLabel htmlFor={`${id}-date`}>{t(($) => $.earnings.date)}</FieldLabel>
                <Input
                  id={`${id}-date`}
                  type="datetime-local"
                  className="min-w-0 tabular-nums"
                  max={maxDate}
                  value={draft.date}
                  onChange={(event) => set("date", event.target.value)}
                  disabled={disabled}
                  aria-invalid={!!errors?.date}
                  aria-describedby={errors?.date ? `${id}-date-error` : undefined}
                />
                {errors?.date && <FieldError id={`${id}-date-error`}>{errors.date}</FieldError>}
              </Field>
            )}
          </div>
          {showMethod && (
            <Field>
              <FieldLabel>{t(($) => $.earnings.method)}</FieldLabel>
              <ToggleGroup
                aria-label={t(($) => $.earnings.method)}
                variant="segmented"
                size="segmented"
                spacing={0.5}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={draft.method ? [draft.method] : []}
                isDisabled={disabled}
                onSelectionChange={(keys) => {
                  const method = [...keys][0];
                  if (method === "bank_transfer" || method === "cash") set("method", method);
                }}
              >
                {(["bank_transfer", "cash"] as const).map((method) => (
                  <ToggleGroupItem key={method} id={method}>
                    {t(($) => $.earnings.methods[method])}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          )}
          {showReference && (
            <Field>
              <FieldLabel htmlFor={`${id}-reference`}>{t(($) => $.earnings.reference)}</FieldLabel>
              <Input
                id={`${id}-reference`}
                value={draft.reference}
                onChange={(event) => set("reference", event.target.value)}
                disabled={disabled}
                aria-invalid={!!errors?.reference}
                aria-describedby={`${id}-reference-help`}
              />
              <FieldDescription className="sr-only" id={`${id}-reference-help`}>
                {errors?.reference ?? t(($) => $.earnings.referenceHelp)}
              </FieldDescription>
            </Field>
          )}
          {mode === "new" ? (
            <Field>
              <FieldLabel className="w-full justify-between" htmlFor={`${id}-note`}>
                {t(($) => $.earnings.note)}
                <span className="text-xs font-normal text-muted-foreground">
                  {t(($) => $.earnings.noteOptional)}
                </span>
              </FieldLabel>
              <Input
                id={`${id}-note`}
                maxLength={1000}
                value={draft.note ?? ""}
                onChange={(event) => set("note", event.target.value)}
                disabled={disabled}
              />
            </Field>
          ) : (
            <Field>
              <FieldLabel className="w-full justify-between" htmlFor={`${id}-reason`}>
                {t(($) => $.earnings.reason)}
                <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
                  {t(($) => $.earnings.required)}
                </span>
              </FieldLabel>
              <Textarea
                id={`${id}-reason`}
                rows={2}
                required
                placeholder={t(($) => $.earnings.reasonExample)}
                className="min-h-16 resize-y rounded-lg border-(--control-outline-border) bg-transparent px-3 text-sm shadow-xs"
                value={draft.reason}
                onChange={(event) => set("reason", event.target.value)}
                disabled={disabled}
                aria-invalid={!!errors?.reason}
                aria-describedby={`${id}-reason-help`}
              />
              <FieldDescription className="text-xs leading-normal" id={`${id}-reason-help`}>
                {errors?.reason ?? t(($) => $.earnings.correctDescription)}
              </FieldDescription>
            </Field>
          )}
          {advance && (
            <Field orientation="horizontal">
              <Checkbox
                id={`${id}-advance`}
                isDisabled={disabled}
                isSelected={draft.approvedAdvance === advance.minor}
                onChange={(checked) => set("approvedAdvance", checked ? advance.minor : undefined)}
              />
              <FieldLabel htmlFor={`${id}-advance`}>{advance.label}</FieldLabel>
            </Field>
          )}
          <FieldSet>
            <FieldLegend variant="label" className="text-[0.8125rem] leading-normal">
              {t(($) => $.earnings.effect)}
            </FieldLegend>
            {effect ? (
              <div className="divide-y rounded-[0.625rem] border" aria-live="polite">
                <div className="grid gap-0.5 px-3 py-2.5">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    {effect.label}
                    <b className="font-semibold tabular-nums">{effect.value}</b>
                  </div>
                  <span className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {effect.hint}
                  </span>
                </div>
                {effect.projected && (
                  <div className="grid gap-0.5 px-3 py-2.5">
                    <div className="flex flex-wrap justify-between gap-x-3">
                      {t(($) => $.earnings.metrics.remaining)}
                      <b className="font-semibold tabular-nums">{effect.projected}</b>
                    </div>
                    <span className="text-[0.8125rem] leading-normal text-muted-foreground">
                      {draft.direction === "decrease"
                        ? t(($) => $.earnings.decreaseEffect)
                        : t(($) => $.earnings.increaseEffect)}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <FieldDescription>{t(($) => $.earnings.effectUnread)}</FieldDescription>
            )}
          </FieldSet>
        </FieldGroup>
      </form>
      <SheetFooter>
        <Button variant="outline-subtle" isDisabled={locked} onPress={onClose}>
          {t(($) => $.earnings.cancel)}
        </Button>
        <PendingButton
          type="submit"
          form={id}
          pending={pending}
          isDisabled={disabled || !canSubmit}
        >
          {mode === "new" ? t(($) => $.earnings.savePayment) : t(($) => $.earnings.saveCorrection)}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
