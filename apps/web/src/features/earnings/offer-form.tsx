import { temporaryReadRetry } from "../../lib/backend";
import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { PayTerms, PayComponent, SessionView } from "@ftksaas/api-contracts";
import { PendingButton } from "@/components/completion-notice";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldLabel, FieldDescription, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import type { ClientScope } from "../../lib/scoped-backend";
import { AgreementTermsFields } from "../studio/agreement-terms-fields";
import { readAgreementProducts, payTerms, termsDraft } from "../studio/agreement";
import { readStudioAgreements } from "../studio/studio-reads";
import { fixedAmount, fixedOfferTerms } from "./offer-price";
import { collectionAmountForInput } from "../finance/finance";
import { earningsMoney } from "./earnings-presentation";
import { sessionTime, offerDay, offerKey, sendOffer, type OfferIntent } from "./instructor-offers";

export function OfferTerms({ terms }: { terms: PayTerms }) {
  const { t } = useTranslation();
  const money = (value: string) => earningsMoney(value, terms.currency);
  const rate = (component: PayComponent | PayTerms["room_fee"]) => {
    const basis = component.basis;
    return [
      component.amount_minor != null
        ? money(component.amount_minor)
        : component.rate_bps != null
          ? new Intl.NumberFormat("tr-TR", { style: "percent", maximumFractionDigits: 2 }).format(
              component.rate_bps / 10000,
            )
          : t(($) => $.earnings.offers.free),
      basis?.mode === "sale_unit"
        ? t(($) => $.earnings.offers.sale)
        : basis?.unit_minor != null
          ? money(basis.unit_minor)
          : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const describe = (parts: PayComponent[]) =>
    parts
      .map((p) =>
        [
          t(($) => $.studio.payModels[p.kind]),
          rate(p),
          p.entitlement_kind ? t(($) => $.earnings.offers[p.entitlement_kind!]) : undefined,
        ]
          .filter(Boolean)
          .join(" "),
      )
      .join(" + ");
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">{describe(terms.components)}</p>
      {terms.minimum_minor && terms.minimum_minor !== "0" && (
        <p>
          {t(($) => $.earnings.breakdown.minimum_minor)} · {money(terms.minimum_minor)}
        </p>
      )}
      <p>
        {t(($) => $.earnings.offers.room)} · {rate(terms.room_fee)}
        {terms.room_fee.kind !== "free" &&
          " · " +
            t(($) =>
              terms.room_fee.order === "before_instructor_share"
                ? $.earnings.offers.before
                : $.earnings.offers.after,
            )}
      </p>
      {terms.package_overrides?.map((o, index) => (
        <p key={o.product_id}>
          {t(($) => $.earnings.offers.package, { number: index + 1 })} · {describe(o.components)}
        </p>
      ))}
    </div>
  );
}
export function OfferForm({
  scope,
  session,
  timezone,
  people,
  assigned,
  locked,
  pending,
  onCancel,
  onSend,
}: {
  scope: ClientScope;
  session: SessionView;
  timezone: string;
  people: { id: string; name: string }[];
  assigned: { id: string; name: string }[];
  locked: boolean;
  pending: boolean;
  onCancel: () => void;
  onSend: (intent: OfferIntent) => Promise<void>;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const { t } = useTranslation();
  const [invalid, setInvalid] = useState(false);
  const [loadProducts, setLoadProducts] = useState(false);
  const form = useForm({
    defaultValues: {
      person: "",
      agreement: "",
      amount: "",
      currency: "",
      replace: "",
      day: "",
      extra: [] as SessionView[],
      terms: termsDraft(),
    },
    onSubmit: async ({ value }) => {
      if (locked) return;
      setInvalid(false);
      try {
        const terms =
          value.agreement === "custom"
            ? payTerms(value.terms)
            : editableAmount
              ? selection && priced === selection.terms
                ? selection
                : priced
              : selection;
        if (!terms || !people.some((p) => p.id === value.person)) {
          setInvalid(true);
          return;
        }
        await onSend(
          sendOffer(scope, session, value.extra, value.person, terms, value.replace || undefined),
        );
      } catch {
        setInvalid(true);
      }
    },
  });
  const values = useStore(form.store, (state) => state.values);
  const agreements = useQuery({
    queryKey: [...offerKey(scope), "agreements", values.person],
    queryFn: (ctx) => readStudioAgreements(scope, values.person, ctx),
    enabled: !!values.person,
    ...temporaryReadRetry,
  });
  const valid = agreements.isError
    ? []
    : (agreements.data?.filter(
        (row) =>
          !row.session_only &&
          row.discipline_id === session.discipline_id &&
          row.format === session.format &&
          row.published_at &&
          [session, ...values.extra].every(
            (s) =>
              Date.parse(row.valid.starts_at) <= Date.parse(s.starts_at) &&
              (!row.valid.ends_at || Date.parse(row.valid.ends_at) > Date.parse(s.starts_at)),
          ),
      ) ?? []);
  const selection = valid.find((row) => row.id === values.agreement);
  const editableAmount =
    values.agreement === "fixed" || fixedAmount(selection?.terms) !== undefined;
  const currency = selection?.terms.currency ?? values.currency;
  const priced = editableAmount
    ? fixedOfferTerms(values.amount, currency, selection?.terms)
    : undefined;
  const amountError = !!values.amount && /^[A-Z]{3}$/.test(currency) && !priced;
  const day = useQuery({
    queryKey: [...offerKey(scope), "day", session.id, session.version, timezone, values.day],
    queryFn: (ctx) => offerDay(scope, session, values.day, timezone, ctx),
    enabled: !!values.day,
    ...temporaryReadRetry,
  });
  const products = useQuery({
    queryKey: [...offerKey(scope), "products"],
    queryFn: () => readAgreementProducts(scope),
    enabled: loadProducts,
    retry: false,
  });
  const options = assigned.filter((p) => p.id !== values.person);
  const rows = [
    ...values.extra,
    ...(day.isError ? [] : (day.data ?? [])).filter(
      (s) => !values.extra.some((row) => row.id === s.id),
    ),
  ];
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field name="person">
        {(f) => (
          <Field>
            <FieldLabel htmlFor="offer-person">{t(($) => $.earnings.instructor)}</FieldLabel>
            <NativeSelect
              required
              disabled={locked}
              id="offer-person"
              value={f.state.value}
              onBlur={f.handleBlur}
              onChange={(e) => {
                f.handleChange(e.target.value);
                form.setFieldValue("replace", "");
                form.setFieldValue("agreement", "");
                form.setFieldValue("amount", "");
                form.setFieldValue("currency", "");
                setInvalid(false);
                form.setFieldValue("terms", termsDraft());
              }}
            >
              <NativeSelectOption value="">{t(($) => $.earnings.offers.choose)}</NativeSelectOption>
              {people.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
      </form.Field>
      {!!options.length && (
        <form.Field name="replace">
          {(f) => (
            <Field>
              <FieldLabel htmlFor="offer-replace">{t(($) => $.earnings.offers.replace)}</FieldLabel>
              <NativeSelect
                disabled={locked}
                id="offer-replace"
                value={f.state.value}
                onBlur={f.handleBlur}
                onChange={(e) => f.handleChange(e.target.value)}
              >
                <NativeSelectOption value="">
                  {t(($) => $.earnings.offers.additional)}
                </NativeSelectOption>
                {options.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
        </form.Field>
      )}
      <fieldset className="space-y-2 text-sm">
        <legend className="font-medium">{t(($) => $.earnings.offers.sessions)}</legend>
        <p>{sessionTime(displayTimeZone ?? timezone, session)}</p>
        <form.Field name="day">
          {(f) => (
            <Field>
              <FieldLabel htmlFor="offer-day">{t(($) => $.earnings.offers.addDate)}</FieldLabel>
              <Input
                type="date"
                disabled={locked}
                id="offer-day"
                value={f.state.value}
                onBlur={f.handleBlur}
                onChange={(e) => f.handleChange(e.target.value)}
              />
            </Field>
          )}
        </form.Field>
        {day.isError && <p role="alert">{t(($) => $.finance.sourceError)}</p>}
        {values.day && day.data?.length === 0 && <p>{t(($) => $.earnings.offers.dayEmpty)}</p>}
        <form.Field name="extra">
          {(f) => (
            <>
              {rows.map((s) => (
                <Field key={s.id} orientation="horizontal">
                  <Checkbox
                    id={"offer-" + s.id}
                    isDisabled={locked}
                    isSelected={f.state.value.some((item) => item.id === s.id)}
                    onChange={(checked) =>
                      f.handleChange(
                        checked
                          ? [...f.state.value, s]
                          : f.state.value.filter((item) => item.id !== s.id),
                      )
                    }
                  />
                  <FieldLabel htmlFor={"offer-" + s.id}>
                    {[s.title, sessionTime(displayTimeZone ?? timezone, s)]
                      .filter(Boolean)
                      .join(" · ")}
                  </FieldLabel>
                </Field>
              ))}
            </>
          )}
        </form.Field>
      </fieldset>
      {agreements.isError && <p role="alert">{t(($) => $.finance.sourceError)}</p>}
      <form.Field name="agreement">
        {(f) => (
          <Field>
            <FieldLabel htmlFor="offer-agreement">
              {t(($) => $.earnings.offers.agreement)}
            </FieldLabel>
            <NativeSelect
              required
              id="offer-agreement"
              disabled={locked || !values.person}
              value={
                selection?.id ??
                (["custom", "fixed"].includes(values.agreement) ? values.agreement : "")
              }
              onBlur={f.handleBlur}
              onChange={(e) => {
                const terms = valid.find((row) => row.id === e.target.value)?.terms;
                const minor = fixedAmount(terms);
                f.handleChange(e.target.value);
                setInvalid(false);
                form.setFieldValue(
                  "amount",
                  terms && minor !== undefined
                    ? collectionAmountForInput(minor, terms.currency)
                    : "",
                );
                form.setFieldValue("currency", "");
              }}
            >
              <NativeSelectOption value="">
                {t(($) => $.earnings.offers.chooseTerms)}
              </NativeSelectOption>
              <NativeSelectOption value="fixed">
                {t(($) => $.earnings.offers.fixed)}
              </NativeSelectOption>
              {valid.map((a) => (
                <NativeSelectOption value={a.id} key={a.id}>
                  {t(($) => $.earnings.offers.version, { version: a.version })} ·{" "}
                  {t(($) => $.studio.payModels[a.terms.model])} · {a.terms.currency}
                </NativeSelectOption>
              ))}
              <NativeSelectOption value="custom">
                {t(($) => $.earnings.offers.custom)}
              </NativeSelectOption>
            </NativeSelect>
          </Field>
        )}
      </form.Field>
      {editableAmount && (
        <div className="space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <form.Field name="amount">
              {(f) => (
                <Field data-invalid={amountError}>
                  <FieldLabel htmlFor="offer-amount">
                    {t(($) => $.earnings.offers.amount)}
                  </FieldLabel>
                  <Input
                    id="offer-amount"
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    disabled={locked}
                    value={f.state.value}
                    onBlur={f.handleBlur}
                    onChange={(e) => f.handleChange(e.target.value)}
                    aria-invalid={amountError}
                    aria-describedby={
                      amountError ? "offer-amount-error offer-price-hint" : "offer-price-hint"
                    }
                  />
                </Field>
              )}
            </form.Field>
            <form.Field name="currency">
              {(f) => (
                <Field>
                  <FieldLabel htmlFor="offer-currency">{t(($) => $.finance.currency)}</FieldLabel>
                  <Input
                    id="offer-currency"
                    required
                    autoComplete="transaction-currency"
                    maxLength={3}
                    pattern="[A-Z]{3}"
                    placeholder="TRY"
                    readOnly={!!selection}
                    disabled={locked}
                    value={currency}
                    onBlur={f.handleBlur}
                    onChange={(e) => f.handleChange(e.target.value.toUpperCase())}
                  />
                </Field>
              )}
            </form.Field>
          </div>
          {amountError && (
            <FieldError id="offer-amount-error">
              {t(($) => $.earnings.offers.invalidAmount)}
            </FieldError>
          )}
          <FieldDescription id="offer-price-hint">
            {t(($) => (selection ? $.earnings.offers.overrideHint : $.earnings.offers.amountHint))}
          </FieldDescription>
        </div>
      )}
      {editableAmount
        ? priced && <OfferTerms terms={priced} />
        : selection && <OfferTerms terms={selection.terms} />}
      {values.agreement === "custom" && (
        <form.Field name="terms">
          {(f) => (
            <fieldset disabled={locked}>
              <AgreementTermsFields
                value={f.state.value}
                onChange={f.handleChange}
                disabled={locked}
                products={products.data ?? []}
                loadingProducts={products.isFetching}
                productsError={products.isError}
                onLoadProducts={() => {
                  if (loadProducts) void products.refetch();
                  else setLoadProducts(true);
                }}
              />
            </fieldset>
          )}
        </form.Field>
      )}
      {invalid && (
        <p role="alert" className="text-sm text-destructive">
          {t(($) => $.earnings.offers.invalid)}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" isDisabled={locked} onPress={onCancel}>
          {t(($) => $.earnings.cancel)}
        </Button>
        <PendingButton
          type="submit"
          pending={pending}
          isDisabled={
            locked ||
            !values.person ||
            (editableAmount ? !priced : !selection && values.agreement !== "custom")
          }
        >
          {t(($) => $.earnings.offers.send)}
        </PendingButton>
      </div>
    </form>
  );
}
