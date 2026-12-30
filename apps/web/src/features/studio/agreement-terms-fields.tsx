import { formatMajorAmountInput } from "../../lib/money";
import { useRef, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { v7 as uuidv7 } from "uuid";
import { useTranslation } from "react-i18next";
import type { ProductView } from "@ftksaas/api-contracts";
import { componentDraft, type PayComponentDraft, type PayTermsDraft } from "./agreement";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";
import { Collapsible, CollapsibleContent } from "@ftksaas/ui/components/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";

function TermsInput({
  id,
  label,
  value,
  onChange,
  percent = false,
  currency = "",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  percent?: boolean;
  currency?: string;
}) {
  return (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        name={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        onBlur={() => {
          if (percent) return;
          const formatted = formatMajorAmountInput(value, currency);
          if (formatted !== value) onChange(formatted);
        }}
        required
        pattern={percent ? "[0-9]{1,3}([.,][0-9]{1,2})?" : undefined}
      />
    </Field>
  );
}
function BasisFields({
  id,
  value,
  unit,
  currency,
  onChange,
}: {
  id: string;
  value: string;
  unit: string;
  currency: string;
  onChange: (value: string, unit: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <FieldGroup className="gap-3">
      <Field className="gap-1.5">
        <FieldLabel htmlFor={`${id}-basis`}>{t(($) => $.studio.valuationBasis)}</FieldLabel>
        <NativeSelect
          id={`${id}-basis`}
          name={`${id}-basis`}
          value={value}
          onChange={(event) => onChange(event.target.value, unit)}
          required
          className="w-full"
        >
          <option value="">{t(($) => $.studio.choose)}</option>
          <option value="sale_unit">{t(($) => $.studio.saleUnitBasis)}</option>
          <option value="fixed_unit">{t(($) => $.studio.fixedUnitBasis)}</option>
        </NativeSelect>
      </Field>
      {value === "fixed_unit" && (
        <TermsInput
          id={`${id}-unit`}
          label={t(($) => $.studio.fixedBasisMinor)}
          value={unit}
          currency={currency}
          onChange={(next) => onChange(value, next)}
        />
      )}
    </FieldGroup>
  );
}
const modelKinds: Record<string, readonly string[]> = {
  session_fixed: ["session_fixed"],
  per_person: ["per_person"],
  percentage: ["percentage"],
  fixed_plus_person: ["session_fixed", "per_person"],
};
function ComponentValueFields({
  row,
  currency,
  prefix,
  amountLabel,
  onChange,
}: {
  row: PayComponentDraft;
  currency: string;
  prefix: string;
  amountLabel: string;
  onChange: (patch: Partial<PayComponentDraft>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {row.kind &&
        (row.kind === "percentage" ? (
          <>
            <TermsInput
              id={`${prefix}-${row.key}-rate`}
              label={t(($) => $.studio.percentageRate)}
              value={row.rate}
              onChange={(rate) => onChange({ rate })}
              percent
            />
            <BasisFields
              currency={currency}
              id={`${prefix}-${row.key}`}
              value={row.basis}
              unit={row.unit}
              onChange={(basis, unit) => onChange({ basis, unit })}
            />
          </>
        ) : (
          <TermsInput
            id={`${prefix}-${row.key}-amount`}
            label={amountLabel}
            value={row.amount}
            currency={currency}
            onChange={(amount) => onChange({ amount })}
          />
        ))}
      {row.kind && row.kind !== "session_fixed" && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={`${prefix}-${row.key}-entitlement`}>
            {t(($) => $.studio.componentEntitlement)}
          </FieldLabel>
          <NativeSelect
            id={`${prefix}-${row.key}-entitlement`}
            name={`${prefix}-${row.key}-entitlement`}
            className="w-full"
            value={row.entitlement}
            onChange={(event) => onChange({ entitlement: event.target.value })}
            required
          >
            <option value="">{t(($) => $.studio.choose)}</option>
            <option value="all">{t(($) => $.studio.allEntitlements)}</option>
            <option value="credits">{t(($) => $.studio.creditEntitlements)}</option>
            <option value="timed">{t(($) => $.studio.timedEntitlements)}</option>
          </NativeSelect>
        </Field>
      )}
    </>
  );
}
function ComponentFields({
  rows,
  currency,
  onChange,
  disabled,
  packageOnly = false,
  prefix,
}: {
  rows: PayComponentDraft[];
  currency: string;
  onChange: (rows: PayComponentDraft[]) => void;
  disabled: boolean;
  packageOnly?: boolean;
  prefix: string;
}) {
  const { t } = useTranslation();
  const addButton = useRef<HTMLButtonElement>(null);
  const change = (key: string, patch: Partial<PayComponentDraft>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  return (
    <FieldGroup className="gap-4">
      {rows.map((row, index) => (
        <FieldSet key={row.key} className="gap-3 rounded-lg border border-border p-3">
          <FieldLegend variant="label">
            {t(($) => $.studio.payComponentNumber, { number: index + 1 })}
          </FieldLegend>
          <Field className="gap-1.5">
            <FieldLabel htmlFor={`${prefix}-${row.key}-kind`}>
              {t(($) => $.studio.payComponentKind)}
            </FieldLabel>
            <NativeSelect
              id={`${prefix}-${row.key}-kind`}
              name={`${prefix}-${row.key}-kind`}
              value={row.kind}
              onChange={(event) => change(row.key, { kind: event.target.value })}
              required
              className="w-full"
            >
              <option value="">{t(($) => $.studio.choose)}</option>
              {!packageOnly && (
                <option value="session_fixed">{t(($) => $.studio.payModels.session_fixed)}</option>
              )}
              <option value="per_person">{t(($) => $.studio.payModels.per_person)}</option>
              <option value="percentage">{t(($) => $.studio.payModels.percentage)}</option>
            </NativeSelect>
          </Field>
          <ComponentValueFields
            row={row}
            currency={currency}
            prefix={prefix}
            amountLabel={t(($) => $.studio.feeMinor)}
            onChange={(patch) => change(row.key, patch)}
          />
          <Button
            variant="outline"
            size="sm"
            isDisabled={disabled || rows.length <= 1}
            onPress={() => {
              onChange(rows.filter((item) => item.key !== row.key));
              requestAnimationFrame(() => addButton.current?.focus());
            }}
          >
            {t(($) => $.studio.removePayComponent)}
          </Button>
        </FieldSet>
      ))}
      <Button
        variant="outline"
        size="sm"
        isDisabled={disabled}
        ref={addButton}
        onPress={() => {
          const next = componentDraft();
          onChange([...rows, next]);
          requestAnimationFrame(() =>
            document.getElementById(`${prefix}-${next.key}-kind`)?.focus(),
          );
        }}
      >
        {t(($) => $.studio.addPayComponent)}
      </Button>
    </FieldGroup>
  );
}

export function AgreementTermsFields({
  value,
  onChange,
  disabled,
  products,
  loadingProducts,
  productsError,
  onLoadProducts,
}: {
  value: PayTermsDraft;
  onChange: (value: PayTermsDraft) => void;
  disabled: boolean;
  products: ProductView[];
  loadingProducts: boolean;
  productsError: boolean;
  onLoadProducts: () => void;
}) {
  const { t } = useTranslation();
  const addOverride = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(disabled || !value.currency || !value.roomKind);
  const change = (patch: Partial<PayTermsDraft>) => onChange({ ...value, ...patch });
  const models = [
    "session_fixed",
    "per_person",
    "percentage",
    "fixed_plus_person",
    "explicit_mixed",
  ] as const;
  const expected = modelKinds[value.model];
  // A saved version may split one kind by entitlement; only the full editor can show that.
  const direct =
    expected &&
    value.components.length === expected.length &&
    expected.every((kind) => value.components.some((row) => row.kind === kind));
  return (
    <FieldGroup className="gap-4">
      <Field className="gap-2">
        <FieldLabel id="agreement-model-label">{t(($) => $.studio.feeModel)}</FieldLabel>
        <ToggleGroup
          variant="segmented"
          size="segmented"
          selectionMode="single"
          disallowEmptySelection
          aria-labelledby="agreement-model-label"
          className="max-w-full flex-wrap"
          selectedKeys={new Set(value.model ? [value.model] : [])}
          isDisabled={disabled}
          onSelectionChange={(keys) => {
            const model = String([...keys][0]);
            const kinds = modelKinds[model];
            change({
              model,
              ...(kinds
                ? {
                    components: kinds.map(
                      (kind) =>
                        value.components.find((row) => row.kind === kind) ?? {
                          ...componentDraft(),
                          kind,
                        },
                    ),
                  }
                : {}),
              ...(model === "session_fixed" && !value.overrides.length ? { minimum: "" } : {}),
            });
          }}
        >
          {models.map((model) => (
            <ToggleGroupItem key={model} id={model}>
              {t(($) => $.studio.payModels[model])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>
      {direct &&
        expected.map((kind) => {
          const row = value.components.find((item) => item.kind === kind)!;
          return (
            <ComponentValueFields
              key={kind}
              row={row}
              currency={value.currency}
              prefix="agreement-general"
              amountLabel={t(($) =>
                kind === "session_fixed" ? $.studio.sessionFee : $.studio.personFee,
              )}
              onChange={(patch) =>
                change({
                  components: value.components.map((item) =>
                    item.key === row.key ? { ...item, ...patch } : item,
                  ),
                })
              }
            />
          );
        })}
      {value.model && !direct && (
        <FieldSet className="gap-3">
          <FieldLegend variant="label">{t(($) => $.studio.payComponents)}</FieldLegend>
          <ComponentFields
            currency={value.currency}
            prefix="agreement-general"
            rows={value.components}
            onChange={(components) => change({ components })}
            disabled={disabled}
          />
        </FieldSet>
      )}
      <p id="agreement-minor-hint" className="text-xs text-muted-foreground">
        {t(($) => $.studio.minorAmountHint)}
      </p>
      <Collapsible className="group/other-terms" isExpanded={open} onExpandedChange={setOpen}>
        <div className="flex flex-wrap items-center gap-x-2">
          <Button type="button" slot="trigger" variant="ghost" size="sm" className="-ms-2.5">
            {t(($) => $.studio.otherTerms)}
            <ChevronDownIcon className="group-data-expanded/other-terms:rotate-180" />
          </Button>
          {!open && (
            <span className="text-xs text-muted-foreground">
              {[
                value.currency,
                value.roomKind &&
                  t(($) =>
                    value.roomKind === "free" ? $.studio.roomShareFree : $.studio.roomShareIncluded,
                  ),
                value.minimum && t(($) => $.studio.minimumIncluded, { amount: value.minimum }),
                value.overrides.length > 0 &&
                  t(($) => $.studio.packageTermsCount, { number: value.overrides.length }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </div>
        <CollapsibleContent>
          <FieldGroup className="gap-4 pt-3" onInvalidCapture={() => setOpen(true)}>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="agreement-currency">{t(($) => $.studio.currency)}</FieldLabel>
              <Input
                id="agreement-currency"
                name="currency"
                value={value.currency}
                onChange={(event) => change({ currency: event.target.value.toUpperCase() })}
                required
                pattern="[A-Z]{3}"
                maxLength={3}
                autoComplete="transaction-currency"
                autoCapitalize="characters"
                spellCheck={false}
                aria-describedby="agreement-minor-hint"
              />
            </Field>
            {((value.model && value.model !== "session_fixed") || value.overrides.length > 0) && (
              <Field className="gap-1.5">
                <FieldLabel htmlFor="agreement-minimum">
                  {t(($) => $.studio.minimumMinor)}
                </FieldLabel>
                <Input
                  id="agreement-minimum"
                  inputMode="decimal"
                  disabled={disabled}
                  value={value.minimum ?? ""}
                  onBlur={() => {
                    const formatted = formatMajorAmountInput(value.minimum ?? "", value.currency);
                    if (formatted !== value.minimum) change({ minimum: formatted });
                  }}
                  onChange={(event) => change({ minimum: event.target.value })}
                  aria-describedby="agreement-minimum-hint"
                />
                <FieldDescription id="agreement-minimum-hint" variant="hint">
                  {t(($) => $.studio.minimumHelp)}
                </FieldDescription>
              </Field>
            )}
            <FieldSet className="gap-3">
              <FieldLegend variant="label">{t(($) => $.studio.roomShare)}</FieldLegend>
              <Field className="gap-1.5">
                <FieldLabel htmlFor="agreement-room-kind">
                  {t(($) => $.studio.roomShareKind)}
                </FieldLabel>
                <NativeSelect
                  id="agreement-room-kind"
                  name="roomKind"
                  value={value.roomKind}
                  onChange={(event) => {
                    const roomKind = event.target.value;
                    // Without a room share the order has no effect, so it is asked only when one applies.
                    change({
                      roomKind,
                      roomOrder:
                        roomKind === "free"
                          ? value.roomOrder || "after_instructor_share"
                          : value.roomKind === "free"
                            ? ""
                            : value.roomOrder,
                    });
                  }}
                  className="w-full"
                  required
                >
                  <option value="">{t(($) => $.studio.choose)}</option>
                  <option value="free">{t(($) => $.studio.roomShareFree)}</option>
                  <option value="fixed">{t(($) => $.studio.roomShareFixed)}</option>
                  <option value="percentage">{t(($) => $.studio.roomSharePercentage)}</option>
                </NativeSelect>
              </Field>
              {value.roomKind === "fixed" && (
                <TermsInput
                  id="agreement-room-amount"
                  label={t(($) => $.studio.feeMinor)}
                  value={value.roomAmount}
                  currency={value.currency}
                  onChange={(roomAmount) => change({ roomAmount })}
                />
              )}
              {value.roomKind === "percentage" && (
                <>
                  <TermsInput
                    id="agreement-room-rate"
                    label={t(($) => $.studio.percentageRate)}
                    value={value.roomRate}
                    onChange={(roomRate) => change({ roomRate })}
                    percent
                  />
                  <BasisFields
                    currency={value.currency}
                    id="agreement-room"
                    value={value.roomBasis}
                    unit={value.roomUnit}
                    onChange={(roomBasis, roomUnit) => change({ roomBasis, roomUnit })}
                  />
                </>
              )}
              {value.roomKind && value.roomKind !== "free" && (
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="agreement-room-order">
                    {t(($) => $.studio.roomShareOrder)}
                  </FieldLabel>
                  <NativeSelect
                    id="agreement-room-order"
                    name="roomOrder"
                    value={value.roomOrder}
                    onChange={(event) => change({ roomOrder: event.target.value })}
                    required
                    className="w-full"
                  >
                    <option value="">{t(($) => $.studio.choose)}</option>
                    <option value="before_instructor_share">
                      {t(($) => $.studio.roomShareBefore)}
                    </option>
                    <option value="after_instructor_share">
                      {t(($) => $.studio.roomShareAfter)}
                    </option>
                  </NativeSelect>
                </Field>
              )}
            </FieldSet>
            <FieldSet className="gap-3">
              <FieldLegend variant="label">{t(($) => $.studio.packageOverrides)}</FieldLegend>
              <FieldDescription variant="hint">
                {t(($) => $.studio.packageOverrideHint)}
              </FieldDescription>
              {value.overrides.length > 0 && !products.length && (
                <Button
                  variant="outline"
                  isDisabled={disabled || loadingProducts}
                  onPress={onLoadProducts}
                >
                  {t(($) => $.studio.loadAgreementProducts)}
                </Button>
              )}
              {productsError && <p role="status">{t(($) => $.studio.resourceReadError)}</p>}
              {value.overrides.map((override, index) => (
                <FieldSet key={override.key} className="gap-3 rounded-lg border border-border p-3">
                  <FieldLegend variant="label">
                    {t(($) => $.studio.packageOverrideNumber, { number: index + 1 })}
                  </FieldLegend>
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor={`agreement-package-${override.key}`}>
                      {t(($) => $.studio.packageProduct)}
                    </FieldLabel>
                    <NativeSelect
                      id={`agreement-package-${override.key}`}
                      name={`package-${override.key}`}
                      value={override.productId}
                      required
                      className="w-full"
                      onChange={(event) =>
                        change({
                          overrides: value.overrides.map((item) =>
                            item.key === override.key
                              ? { ...item, productId: event.target.value }
                              : item,
                          ),
                        })
                      }
                    >
                      <option value="">{t(($) => $.studio.choose)}</option>
                      {override.productId &&
                        !products.some((product) => product.id === override.productId) && (
                          <option value={override.productId}>
                            {t(($) => $.studio.savedPackageLoadList)}
                          </option>
                        )}
                      {products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.terms.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <ComponentFields
                    currency={value.currency}
                    prefix={`package-${override.key}`}
                    rows={override.components}
                    disabled={disabled}
                    packageOnly
                    onChange={(components) =>
                      change({
                        overrides: value.overrides.map((item) =>
                          item.key === override.key ? { ...item, components } : item,
                        ),
                      })
                    }
                  />
                  <Button
                    variant="outline"
                    isDisabled={disabled}
                    onPress={() => {
                      change({
                        overrides: value.overrides.filter((item) => item.key !== override.key),
                      });
                      requestAnimationFrame(() => addOverride.current?.focus());
                    }}
                  >
                    {t(($) => $.studio.removePackageOverride)}
                  </Button>
                </FieldSet>
              ))}
              <Button
                variant="outline"
                isDisabled={disabled}
                ref={addOverride}
                onPress={() => {
                  const key = uuidv7();
                  if (!products.length) onLoadProducts();
                  change({
                    overrides: [
                      ...value.overrides,
                      { key, productId: "", components: [componentDraft()] },
                    ],
                  });
                  requestAnimationFrame(() =>
                    document.getElementById(`agreement-package-${key}`)?.focus(),
                  );
                }}
              >
                {t(($) => $.studio.addPackageOverride)}
              </Button>
            </FieldSet>
          </FieldGroup>
        </CollapsibleContent>
      </Collapsible>
    </FieldGroup>
  );
}
