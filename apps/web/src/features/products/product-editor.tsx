import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LockKeyholeIcon, PencilIcon, XIcon } from "lucide-react";
import { PendingButton } from "@/components/completion-notice";
import { Button } from "@ftksaas/ui/components/button";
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
  FieldContent,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Switch } from "@ftksaas/ui/components/switch";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@ftksaas/ui/components/alert-dialog";
import type { ProductDraftError, ProductDraftField } from "./products";

export interface ProductDraft {
  name: string;
  kind: "credit" | "timed";
  bookingMode: "" | "priority" | "flexible";
  refundMethod: "" | "none" | "credit_ratio" | "used_at_unit_price" | "time_ratio";
  refundUnit: string;
  extendsValidity: boolean;
  scopeKind: "" | "center_all_disciplines" | "center_discipline" | "selected_centers";
  usageCenterIds?: string[];
  disciplineId: string;
  credits: string;
  price: string;
  currency: string;
  scopes: ("group" | "private" | "event")[];
  /** Advisory sale length; the sale still takes explicit dates. */
  validityDays: string;
  versionNote: string;
  quotaPeriod: "none" | "week" | "month";
  quotaLimit: string;
  freeze: boolean;
  freezeDays: string;
  onSale: boolean;
}
export interface ProductHistoryRow {
  id: string;
  title: string;
  detail: string;
  /** Effect rows show a right-aligned value; change rows read as "title: detail". */
  value?: string;
}
function currencyDigits(currency: string) {
  return /^[A-Z]{3}$/.test(currency)
    ? (new Intl.NumberFormat("tr-TR", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 0)
    : undefined;
}

function currencySymbol(currency: string) {
  return /^[A-Z]{3}$/.test(currency)
    ? new Intl.NumberFormat("tr-TR", { style: "currency", currency })
        .formatToParts(0)
        .find((part) => part.type === "currency")?.value
    : undefined;
}

function minorFromPrice(input: string, currency: string) {
  const digits = currencyDigits(currency);
  const parts = /^(\d+)(?:,(\d*))?$/.exec(input.trim());
  // Unreadable text is kept as typed so validation can tell it apart from an empty price.
  if (!parts || digits === undefined || (parts[2]?.length ?? 0) > digits) return input.trim();
  return BigInt(parts[1]! + (parts[2] ?? "").padEnd(digits, "0")).toString();
}

function priceFromMinor(minor: string, currency: string) {
  const digits = currencyDigits(currency);
  if (!minor || digits === undefined || digits === 0) return minor;
  const value = BigInt(minor);
  const divisor = 10n ** BigInt(digits);
  const fraction = value % divisor;
  return fraction === 0n
    ? (value / divisor).toString()
    : `${value / divisor},${fraction.toString().padStart(digits, "0")}`;
}

const fieldInput: Record<ProductDraftField, string> = {
  name: "product-name",
  credits: "product-credits",
  validityDays: "product-validity",
  price: "product-price",
  scopeKind: "product-scope-kind",
  disciplineId: "product-discipline",
  usageCenterIds: "product-usage-centers",
  scopes: "product-scope-group",
  quotaLimit: "product-quota-limit",
  freezeDays: "product-freeze-days",
  bookingMode: "product-booking",
  refundMethod: "product-refund",
  refundUnit: "product-refund-unit",
};

// Field values and capabilities are supplied by the reader/controller, never demo defaults.
export function ProductEditor({
  open,
  editing,
  productName,
  activeRightHolders,
  archived = false,
  stage,
  draft,
  saleStateEditable,
  unitPrice,
  historyControls,
  confirmation,
  changes,
  effects,
  accepted,
  notice,
  pending = false,
  readOnly = false,
  hasChanges,
  onClose,
  onDraft,
  onStage,
  onAccepted,
  onPublish,
  onArchive,
  onDiscardDraft,
  draftLoaded = false,
  onSaveDraft,
  busyAction,
  versionNumber,
  errors = {},
  submitCount = 0,
  focusField,
  disciplines = [],
  usageCenters = [],
  scopesEditable = true,
  publishedScopes,
}: {
  disciplines?: { id: string; name: string }[];
  usageCenters?: { id: string; name: string }[];
  scopesEditable?: boolean;
  publishedScopes?: string[];
  open: boolean;
  editing: boolean;
  productName?: string;
  activeRightHolders?: number;
  archived?: boolean;
  stage: "edit" | "review";
  draft: ProductDraft;
  saleStateEditable: boolean;
  unitPrice: string | null;
  historyControls?: ReactNode;
  confirmation?: ReactNode;
  changes: ProductHistoryRow[];
  effects: ProductHistoryRow[];
  accepted: boolean;
  notice?: ReactNode;
  pending?: boolean;
  readOnly?: boolean;
  hasChanges: boolean;
  onClose: () => void;
  onDraft: (draft: ProductDraft) => void;
  onStage: (stage: "edit" | "review") => void;
  onAccepted: (accepted: boolean) => void;
  onPublish?: () => void;
  /** Current field problems; each is shown after its field is left or the form is submitted. */
  errors?: Partial<Record<ProductDraftField, ProductDraftError>>;
  /** Increments on each rejected submit; every problem is then shown. */
  submitCount?: number;
  /** First problem in screen order at the latest rejected submit; it receives focus. */
  focusField?: ProductDraftField;
  onArchive?: () => void;
  /** Present when the loaded package has an unpublished draft that can be deleted. */
  onDiscardDraft?: () => void;
  draftLoaded?: boolean;
  onSaveDraft?: () => void;
  /** The action whose button shows the waiting mark. */
  busyAction?: "publish" | "save" | "discard" | "state";
  /** Published ordinal of the version on sale. */
  versionNumber?: number;
}) {
  const { t } = useTranslation();
  const [priceText, setPriceText] = useState(() => priceFromMinor(draft.price, draft.currency));
  const set = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) =>
    onDraft({ ...draft, [key]: value });
  const [touched, setTouched] = useState<ReadonlySet<ProductDraftField>>(new Set());
  const touch = (field: ProductDraftField) =>
    setTouched((fields) => (fields.has(field) ? fields : new Set(fields).add(field)));
  const shown = (field: ProductDraftField) =>
    (submitCount > 0 || touched.has(field)) && errors[field]
      ? t(($) => $.products.errors[errors[field]!])
      : undefined;
  const invalid = (field: ProductDraftField, hint?: string) => {
    const message = shown(field);
    const describedBy = [hint, message ? `${fieldInput[field]}-error` : undefined]
      .filter(Boolean)
      .join(" ");
    return {
      "aria-invalid": message ? true : undefined,
      "aria-describedby": describedBy || undefined,
      onBlur: () => touch(field),
    };
  };
  const fieldError = (field: ProductDraftField) => (
    <FieldError id={`${fieldInput[field]}-error`}>{shown(field)}</FieldError>
  );
  useEffect(() => {
    const element = focusField && document.getElementById(fieldInput[focusField]);
    if (!element) return;
    element.scrollIntoView({ block: "center" });
    element.focus({ preventScroll: true });
  }, [submitCount, focusField]);
  const history = (label: string, rows: ProductHistoryRow[] | null) => (
    <section className="flex min-w-0 flex-col gap-2" aria-label={label}>
      <h3 className="text-[0.8125rem] font-medium">{label}</h3>
      {rows && rows.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-[0.625rem] border">
          {rows.map((row) => (
            <li key={row.id} className="grid gap-0.5 px-3 py-2.5">
              {row.value === undefined ? (
                <span className="text-[0.8125rem]">{`${row.title}: ${row.detail}`}</span>
              ) : (
                <>
                  <span className="flex justify-between gap-3">
                    <span>{row.title}</span>
                    <b className="font-semibold tabular-nums">{row.value}</b>
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground">{row.detail}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {(!rows || rows.length === 0) && (
        <p className="text-sm text-muted-foreground">{t(($) => $.products.unavailable)}</p>
      )}
    </section>
  );
  const symbol = currencySymbol(draft.currency);
  if (!open) return confirmation ?? null;
  const title =
    stage === "review"
      ? t(($) => $.products.publishVersion)
      : (productName ?? t(($) => $.products.new));
  const description =
    stage === "review"
      ? versionNumber
        ? t(($) => $.products.versionTransition, {
            name: productName ?? draft.name,
            from: versionNumber,
            to: versionNumber + 1,
          })
        : (productName ?? draft.name)
      : editing
        ? activeRightHolders
          ? t(($) => $.products.currentRightsHint, { count: activeRightHolders })
          : t(($) => $.products.noCurrentRights)
        : t(($) => $.products.editorDescription);
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !pending) onClose();
      }}
      isKeyboardDismissDisabled={pending}
      isDismissable={!pending}
      showCloseButton={false}
    >
      <SheetHeader className="relative pe-14">
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription>{description}</SheetDescription>
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute end-4 top-4"
          aria-label={t(($) => $.products.close)}
          onPress={onClose}
          isDisabled={pending}
        >
          <XIcon />
        </Button>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]">
        {notice}
        {stage === "edit" ? (
          <>
            <FieldGroup className="gap-4 [&_[data-slot=field]]:gap-1 [&_input:not(:focus-visible)]:border-border [&_select:not(:focus-visible)]:border-border">
              <Field data-invalid={Boolean(shown("name"))}>
                <FieldLabel htmlFor="product-name">{t(($) => $.products.name)}</FieldLabel>
                <Input
                  id="product-name"
                  name="productName"
                  autoComplete="off"
                  autoFocus
                  value={draft.name}
                  placeholder={t(($) => $.products.namePlaceholder)}
                  onChange={(e) => set("name", e.target.value)}
                  disabled={pending || readOnly}
                  {...invalid("name")}
                />
                {fieldError("name")}
              </Field>
              <FieldSet className="gap-1">
                <FieldLegend variant="label" className="mb-0">
                  {t(($) => $.products.kind)}
                </FieldLegend>
                <ToggleGroup
                  variant="segmented"
                  size="segmented"
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={new Set([draft.kind])}
                  isDisabled={pending || readOnly}
                  className="w-full flex-wrap"
                  aria-label={t(($) => $.products.kind)}
                  onSelectionChange={(keys) =>
                    [...keys][0] === "timed"
                      ? set("kind", "timed")
                      : // A usage limit only applies to timed packages.
                        onDraft({ ...draft, kind: "credit", quotaPeriod: "none", quotaLimit: "" })
                  }
                >
                  <ToggleGroupItem id="credit">{t(($) => $.products.creditKind)}</ToggleGroupItem>
                  <ToggleGroupItem id="timed">{t(($) => $.products.timedKind)}</ToggleGroupItem>
                </ToggleGroup>
              </FieldSet>
              <FieldGroup className="grid grid-cols-1 min-[360px]:grid-cols-2">
                {draft.kind === "credit" && (
                  <Field data-invalid={Boolean(shown("credits"))}>
                    <FieldLabel htmlFor="product-credits">
                      {t(($) => $.products.credits)}
                    </FieldLabel>
                    <Input
                      id="product-credits"
                      name="credits"
                      inputMode="numeric"
                      value={draft.credits}
                      onChange={(e) => set("credits", e.target.value)}
                      disabled={pending || readOnly}
                      {...invalid("credits")}
                    />
                    {fieldError("credits")}
                  </Field>
                )}
                <Field data-invalid={Boolean(shown("validityDays"))}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="product-validity">{t(($) => $.products.days)}</FieldLabel>
                    <span className="text-xs font-normal text-muted-foreground">
                      {t(($) => $.products.dayUnit)}
                    </span>
                  </div>
                  <Input
                    id="product-validity"
                    name="validityDays"
                    aria-label={`${t(($) => $.products.days)} (${t(($) => $.products.dayUnit)})`}
                    inputMode="numeric"
                    value={draft.validityDays}
                    onChange={(event) => set("validityDays", event.target.value)}
                    disabled={pending || readOnly}
                    {...invalid("validityDays", "product-validity-hint")}
                  />
                  {fieldError("validityDays")}
                </Field>
                <Field data-invalid={Boolean(shown("price"))}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="product-price">{t(($) => $.products.price)}</FieldLabel>
                    {symbol && (
                      <span className="text-xs font-normal text-muted-foreground">{symbol}</span>
                    )}
                  </div>
                  <Input
                    id="product-price"
                    name="price"
                    maxLength={21}
                    inputMode="decimal"
                    value={priceText}
                    onChange={(event) => {
                      const value = event.target.value;
                      setPriceText(value);
                      set("price", minorFromPrice(value, draft.currency));
                    }}
                    disabled={pending || readOnly}
                    {...invalid("price", "product-money-hint")}
                  />
                  {fieldError("price")}
                </Field>
                {draft.kind === "credit" && (
                  <Field>
                    <FieldLabel htmlFor="product-unit">{t(($) => $.products.unitPrice)}</FieldLabel>
                    <Input
                      id="product-unit"
                      name="unitPrice"
                      value={unitPrice ?? t(($) => $.products.unknown)}
                      readOnly
                    />
                  </Field>
                )}
              </FieldGroup>
              <p id="product-money-hint" className="text-xs text-muted-foreground">
                {t(($) => $.products.majorPriceHint)}
              </p>
              <p id="product-validity-hint" className="text-xs text-muted-foreground">
                {t(($) => $.products.validityHint)}
              </p>
              <FieldSet className="gap-2">
                <FieldLegend variant="label" className="mb-2">
                  {t(($) => $.products.scopes)}
                </FieldLegend>
                {editing ? (
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {publishedScopes?.map((scope) => (
                      <li key={scope}>{scope}</li>
                    ))}
                  </ul>
                ) : (
                  <>
                    <FieldGroup>
                      <Field data-invalid={Boolean(shown("scopeKind"))}>
                        <FieldLabel htmlFor="product-scope-kind">
                          {t(($) => $.products.scopeBoundary)}
                        </FieldLabel>
                        <NativeSelect
                          id="product-scope-kind"
                          name="scopeKind"
                          value={draft.scopeKind}
                          disabled={pending || readOnly || !scopesEditable}
                          onChange={(e) =>
                            set("scopeKind", e.target.value as ProductDraft["scopeKind"])
                          }
                          {...invalid("scopeKind")}
                        >
                          <NativeSelectOption value="">
                            {t(($) => $.products.choose)}
                          </NativeSelectOption>
                          <NativeSelectOption value="center_all_disciplines">
                            {t(($) => $.products.centerAll)}
                          </NativeSelectOption>
                          <NativeSelectOption value="center_discipline">
                            {t(($) => $.products.centerDiscipline)}
                          </NativeSelectOption>
                          {usageCenters.length > 1 && (
                            <NativeSelectOption value="selected_centers">
                              {t(($) => $.businessCenters.usageCenters)}
                            </NativeSelectOption>
                          )}
                        </NativeSelect>
                        {fieldError("scopeKind")}
                      </Field>
                      {draft.scopeKind === "center_discipline" && (
                        <Field data-invalid={Boolean(shown("disciplineId"))}>
                          <FieldLabel htmlFor="product-discipline">
                            {t(($) => $.products.discipline)}
                          </FieldLabel>
                          <NativeSelect
                            id="product-discipline"
                            name="disciplineId"
                            value={draft.disciplineId}
                            disabled={pending || readOnly || !scopesEditable}
                            onChange={(e) => set("disciplineId", e.target.value)}
                            {...invalid("disciplineId")}
                          >
                            <NativeSelectOption value="">
                              {t(($) => $.products.choose)}
                            </NativeSelectOption>
                            {disciplines.map((row) => (
                              <NativeSelectOption key={row.id} value={row.id}>
                                {row.name}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                          {fieldError("disciplineId")}
                        </Field>
                      )}
                    </FieldGroup>
                    {draft.scopeKind === "selected_centers" && (
                      <FieldSet
                        id={fieldInput.usageCenterIds}
                        tabIndex={-1}
                        data-invalid={Boolean(shown("usageCenterIds"))}
                        aria-invalid={shown("usageCenterIds") ? true : undefined}
                        aria-describedby={
                          shown("usageCenterIds") ? `${fieldInput.usageCenterIds}-error` : undefined
                        }
                      >
                        <FieldLegend>{t(($) => $.businessCenters.usageCenters)}</FieldLegend>
                        {usageCenters.map((center) => (
                          <Field key={center.id} orientation="horizontal">
                            <Checkbox
                              id={"product-usage-" + center.id}
                              aria-labelledby={"product-usage-label-" + center.id}
                              isSelected={(draft.usageCenterIds ?? []).includes(center.id)}
                              isDisabled={pending || readOnly || !scopesEditable}
                              onChange={(selected) => {
                                touch("usageCenterIds");
                                set(
                                  "usageCenterIds",
                                  selected
                                    ? [...(draft.usageCenterIds ?? []), center.id]
                                    : (draft.usageCenterIds ?? []).filter(
                                        (value) => value !== center.id,
                                      ),
                                );
                              }}
                            />
                            <FieldLabel
                              id={"product-usage-label-" + center.id}
                              htmlFor={"product-usage-" + center.id}
                            >
                              {center.name}
                            </FieldLabel>
                          </Field>
                        ))}
                        {fieldError("usageCenterIds")}
                      </FieldSet>
                    )}
                  </>
                )}
                <FieldGroup
                  className="gap-2"
                  data-invalid={Boolean(shown("scopes"))}
                  aria-describedby={shown("scopes") ? `${fieldInput.scopes}-error` : undefined}
                >
                  {(
                    [
                      {
                        id: "group",
                        label: t(($) => $.products.group),
                        hint: t(($) => $.products.groupHint),
                      },
                      {
                        id: "private",
                        label: t(($) => $.products.private),
                        hint: t(($) => $.products.privateHint),
                      },
                      {
                        id: "event",
                        label: t(($) => $.products.event),
                        hint: t(($) => $.products.eventHint),
                      },
                    ] as const
                  ).map((scope) => (
                    <Field
                      key={scope.id}
                      orientation="horizontal"
                      className="items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 has-data-selected:border-foreground"
                    >
                      <Checkbox
                        id={`product-scope-${scope.id}`}
                        name="scopes"
                        value={scope.id}
                        aria-labelledby={`product-scope-label-${scope.id}`}
                        isSelected={draft.scopes.includes(scope.id)}
                        isDisabled={pending || readOnly || !scopesEditable}
                        isInvalid={Boolean(shown("scopes"))}
                        onChange={(value) => {
                          touch("scopes");
                          set(
                            "scopes",
                            value
                              ? [...draft.scopes, scope.id]
                              : draft.scopes.filter((id) => id !== scope.id),
                          );
                        }}
                      />
                      <FieldContent>
                        <FieldLabel
                          id={`product-scope-label-${scope.id}`}
                          htmlFor={`product-scope-${scope.id}`}
                        >
                          {scope.label}
                        </FieldLabel>
                        <FieldDescription variant="hint">{scope.hint}</FieldDescription>
                      </FieldContent>
                    </Field>
                  ))}
                  {fieldError("scopes")}
                </FieldGroup>
              </FieldSet>
              {draft.kind === "timed" && (
                <FieldSet className="gap-1">
                  <FieldLegend variant="label" className="mb-0">
                    {t(($) => $.products.quota)}
                  </FieldLegend>
                  <FieldGroup className="grid grid-cols-1 min-[360px]:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="product-period" className="sr-only">
                        {t(($) => $.products.period)}
                      </FieldLabel>
                      <NativeSelect
                        id="product-period"
                        name="quotaPeriod"
                        value={draft.quotaPeriod}
                        disabled={pending || readOnly}
                        onChange={(e) =>
                          set("quotaPeriod", e.target.value as ProductDraft["quotaPeriod"])
                        }
                      >
                        <NativeSelectOption value="none">
                          {t(($) => $.products.none)}
                        </NativeSelectOption>
                        <NativeSelectOption value="week">
                          {t(($) => $.products.week)}
                        </NativeSelectOption>
                        <NativeSelectOption value="month">
                          {t(($) => $.products.month)}
                        </NativeSelectOption>
                      </NativeSelect>
                    </Field>
                    {draft.quotaPeriod !== "none" && (
                      <Field data-invalid={Boolean(shown("quotaLimit"))}>
                        {/* Like the period, the limit is named by the legend so both controls share a row. */}
                        <FieldLabel htmlFor="product-quota-limit" className="sr-only">
                          {t(($) => $.products.quotaLimit)}
                        </FieldLabel>
                        <Input
                          id="product-quota-limit"
                          name="quotaLimit"
                          inputMode="numeric"
                          value={draft.quotaLimit}
                          disabled={pending || readOnly}
                          onChange={(e) => set("quotaLimit", e.target.value)}
                          {...invalid("quotaLimit")}
                        />
                        {fieldError("quotaLimit")}
                      </Field>
                    )}
                  </FieldGroup>
                  <FieldDescription variant="hint">
                    {t(($) => $.products.quotaHint)}
                  </FieldDescription>
                </FieldSet>
              )}
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel id="product-freeze-label" htmlFor="product-freeze">
                    {t(($) => $.products.allowFreeze)}
                  </FieldLabel>
                  <FieldDescription className="text-[0.8125rem]">
                    {t(($) => $.products.freezeHint)}
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="product-freeze"
                  name="allowFreeze"
                  aria-labelledby="product-freeze-label"
                  isSelected={draft.freeze}
                  // Freezing pauses the right and extends its validity by the frozen days.
                  onChange={(value) =>
                    onDraft({
                      ...draft,
                      freeze: value,
                      extendsValidity: value || draft.extendsValidity,
                    })
                  }
                  isDisabled={pending || readOnly}
                />
              </Field>
              {draft.freeze && (
                <Field data-invalid={Boolean(shown("freezeDays"))}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="product-freeze-days">
                      {t(($) => $.products.freezeDays)}
                    </FieldLabel>
                    <span className="text-xs font-normal text-muted-foreground">
                      {t(($) => $.products.freezeDaysUnit)}
                    </span>
                  </div>
                  <Input
                    id="product-freeze-days"
                    aria-label={`${t(($) => $.products.freezeDays)} (${t(($) => $.products.freezeDaysUnit)})`}
                    name="freezeDays"
                    inputMode="numeric"
                    className="max-w-32"
                    value={draft.freezeDays}
                    disabled={pending || readOnly}
                    onChange={(e) => set("freezeDays", e.target.value)}
                    {...invalid("freezeDays")}
                  />
                  {fieldError("freezeDays")}
                </Field>
              )}
              <Field orientation="horizontal" data-disabled={!saleStateEditable}>
                <FieldContent>
                  <FieldLabel id="product-on-label" htmlFor="product-on">
                    {t(($) => $.products.onSale)}
                  </FieldLabel>
                  <FieldDescription className="text-[0.8125rem]">
                    {t(($) => (editing ? $.products.saleStateHint : $.products.opensOnPublish))}
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="product-on"
                  name="onSale"
                  aria-labelledby="product-on-label"
                  isSelected={draft.onSale}
                  onChange={(value) => set("onSale", value)}
                  isDisabled={pending || readOnly || !saleStateEditable}
                />
              </Field>
              <FieldGroup className="grid grid-cols-1 min-[360px]:grid-cols-2">
                <Field data-invalid={Boolean(shown("bookingMode"))}>
                  <FieldLabel htmlFor="product-booking">{t(($) => $.products.booking)}</FieldLabel>
                  <NativeSelect
                    id="product-booking"
                    name="bookingMode"
                    value={draft.bookingMode}
                    disabled={pending || readOnly}
                    onChange={(e) =>
                      set("bookingMode", e.target.value as ProductDraft["bookingMode"])
                    }
                    {...invalid("bookingMode")}
                  >
                    <NativeSelectOption value="">{t(($) => $.products.choose)}</NativeSelectOption>
                    <NativeSelectOption value="priority">
                      {t(($) => $.products.priority)}
                    </NativeSelectOption>
                    <NativeSelectOption value="flexible">
                      {t(($) => $.products.flexible)}
                    </NativeSelectOption>
                  </NativeSelect>
                  {fieldError("bookingMode")}
                </Field>
                <Field data-invalid={Boolean(shown("refundMethod"))}>
                  <FieldLabel htmlFor="product-refund">{t(($) => $.products.refund)}</FieldLabel>
                  <NativeSelect
                    id="product-refund"
                    name="refundMethod"
                    value={draft.refundMethod}
                    disabled={pending || readOnly}
                    onChange={(e) =>
                      set("refundMethod", e.target.value as ProductDraft["refundMethod"])
                    }
                    {...invalid("refundMethod")}
                  >
                    <NativeSelectOption value="">{t(($) => $.products.choose)}</NativeSelectOption>
                    <NativeSelectOption value="none">
                      {t(($) => $.products.refundNone)}
                    </NativeSelectOption>
                    <NativeSelectOption value="credit_ratio">
                      {t(($) => $.products.creditRatio)}
                    </NativeSelectOption>
                    <NativeSelectOption value="used_at_unit_price">
                      {t(($) => $.products.usedUnit)}
                    </NativeSelectOption>
                    <NativeSelectOption value="time_ratio">
                      {t(($) => $.products.timeRatio)}
                    </NativeSelectOption>
                  </NativeSelect>
                  {fieldError("refundMethod")}
                </Field>
                {draft.refundMethod === "used_at_unit_price" && (
                  <Field data-invalid={Boolean(shown("refundUnit"))}>
                    <FieldLabel htmlFor="product-refund-unit">
                      {t(($) => $.products.refundUnit)}
                    </FieldLabel>
                    <Input
                      id="product-refund-unit"
                      name="refundUnit"
                      inputMode="numeric"
                      value={draft.refundUnit}
                      disabled={pending || readOnly}
                      onChange={(e) => set("refundUnit", e.target.value)}
                      {...invalid("refundUnit")}
                    />
                    {fieldError("refundUnit")}
                  </Field>
                )}
              </FieldGroup>
            </FieldGroup>
            {editing && (
              <>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <LockKeyholeIcon className="size-3.5 shrink-0" />
                  {t(($) => $.products.versionHint)}
                </p>
                {draftLoaded && (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <PencilIcon className="size-3.5 shrink-0" />
                    <span>{t(($) => $.products.draftHint)}</span>
                    <PendingButton
                      variant="ghost"
                      size="sm"
                      className="ms-auto"
                      pending={busyAction === "discard"}
                      isDisabled={!onDiscardDraft || pending}
                      onPress={onDiscardDraft}
                    >
                      {t(($) => $.products.deleteDraft)}
                    </PendingButton>
                  </p>
                )}
                {historyControls}
              </>
            )}
          </>
        ) : (
          <>
            {history(
              t(($) => $.products.changes),
              changes,
            )}
            {history(
              t(($) => $.products.effects),
              effects,
            )}
            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="product-version-note">
                  {t(($) => $.products.versionNote)}
                </FieldLabel>
                <span className="text-xs font-normal text-muted-foreground">
                  {t(($) => $.products.versionNoteHint)}
                </span>
              </div>
              <Input
                id="product-version-note"
                name="versionNote"
                maxLength={2000}
                autoComplete="off"
                placeholder={t(($) => $.products.versionNotePlaceholder)}
                value={draft.versionNote}
                onChange={(event) => set("versionNote", event.target.value)}
                disabled={pending || readOnly}
              />
            </Field>
            <FieldGroup>
              <Field
                orientation="horizontal"
                className="items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 has-data-selected:border-foreground"
              >
                <Checkbox
                  id="product-effect"
                  name="effectAccepted"
                  aria-labelledby="product-effect-label"
                  isSelected={accepted}
                  isDisabled={pending || readOnly}
                  onChange={onAccepted}
                />
                <FieldContent>
                  <FieldLabel id="product-effect-label" htmlFor="product-effect">
                    {t(($) => $.products.effectAccepted)}
                  </FieldLabel>
                  <FieldDescription variant="hint">
                    {t(($) => $.products.effectHint)}
                  </FieldDescription>
                </FieldContent>
              </Field>
            </FieldGroup>
          </>
        )}
      </div>
      <SheetFooter className="flex-wrap justify-between">
        {stage === "edit" ? (
          <>
            {editing && (
              <Button
                variant="ghost"
                className={archived ? undefined : "text-destructive"}
                isDisabled={!onArchive || pending}
                onPress={onArchive}
              >
                {t(($) => (archived ? $.products.restoreArchive : $.products.archive))}
              </Button>
            )}
            {/* The reference keeps the space-between row, so a new package's actions start left. */}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onPress={onClose} isDisabled={pending}>
                {t(($) => $.products.cancel)}
              </Button>
              <Button
                onPress={() => onStage("review")}
                isDisabled={pending || readOnly || !hasChanges}
              >
                {t(($) => (editing ? $.products.prepareVersion : $.products.review))}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Button variant="ghost" onPress={() => onStage("edit")} isDisabled={pending}>
              {t(($) => $.products.back)}
            </Button>
            <div className="flex flex-wrap gap-2">
              {editing && (
                <PendingButton
                  variant="outline"
                  pending={busyAction === "save"}
                  onPress={onSaveDraft}
                  isDisabled={!onSaveDraft || pending || readOnly}
                >
                  {t(($) => $.products.saveDraft)}
                </PendingButton>
              )}
              <PendingButton
                pending={busyAction === "publish"}
                onPress={onPublish}
                isDisabled={!accepted || !onPublish || pending}
              >
                {t(($) => $.products.publish)}
              </PendingButton>
            </div>
          </>
        )}
      </SheetFooter>
      {confirmation}
    </Sheet>
  );
}

export function ProductArchiveDialog({
  open,
  name,
  pending = false,
  busy = false,
  onClose,
  onConfirm,
  title,
  action,
  reason,
  onReason,
  notice,
}: {
  open: boolean;
  name: string;
  pending?: boolean;
  busy?: boolean;
  onClose: () => void;
  onConfirm?: () => void;
  title?: string;
  action?: string;
  reason?: string;
  onReason?: (value: string) => void;
  notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !pending) onClose();
      }}
      isKeyboardDismissDisabled={pending}
      // Keyboard-opened React Aria overlays reveal after keyup; choose safe focus at entry.
      onEnter={() => cancel.current?.focus()}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{title ?? t(($) => $.products.archiveTitle)}</AlertDialogTitle>
        <AlertDialogDescription>
          {name}
          <p className="mt-2">{t(($) => $.products.archiveDescription)}</p>
        </AlertDialogDescription>
      </AlertDialogHeader>
      {onReason && (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="product-state-reason">
              {t(($) => $.products.stateReason)}
            </FieldLabel>
            <Textarea
              id="product-state-reason"
              name="reason"
              maxLength={2000}
              required
              value={reason ?? ""}
              disabled={pending}
              onChange={(event) => onReason(event.target.value)}
            />
          </Field>
        </FieldGroup>
      )}
      {notice}
      <AlertDialogFooter>
        <AlertDialogCancel ref={cancel} autoFocus onPress={onClose} isDisabled={pending}>
          {t(($) => $.products.cancel)}
        </AlertDialogCancel>
        <PendingButton
          variant="destructive"
          pending={busy}
          onPress={onConfirm}
          isDisabled={!onConfirm || pending}
        >
          {action ?? t(($) => $.products.archive)}
        </PendingButton>
      </AlertDialogFooter>
    </AlertDialog>
  );
}
