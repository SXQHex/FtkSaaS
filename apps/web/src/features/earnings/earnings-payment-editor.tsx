import { useForm, useStore } from "@tanstack/react-form";
import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { InstructorFinancePayment } from "@ftksaas/api-contracts";
import { getTemporal } from "../../lib/temporal";
import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { collectionAmountForInput } from "../finance/finance";
import { earningsMoney, earningsName, earningsDate, paymentNet } from "./earnings-presentation";
import { EarningsPaymentSheet, type EarningsPaymentDraft } from "./earnings-payment-sheet";
import { readEarningsDirectory } from "./earnings-read";
import { earningsKeys } from "./earnings-query";
import {
  amountMinor,
  correctionAvailable,
  paymentAdvance,
  earningsPaymentIntent,
  readEarningsPaymentAuthority,
  readEarningsPaymentChain,
} from "./earnings-payment";
import { useCompletion } from "@/lib/completion-notice";
import { useEarningsCommand } from "./use-earnings-command";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { Input } from "@ftksaas/ui/components/input";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";

export function EarningsPaymentEditor({
  scope,
  timezone: centerTimezone,
  people,
  personId,
  before,
  onRefresh,
  onClose,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  timezone: string;
  people: { id: string; name: string }[];
  personId?: string;
  before?: InstructorFinancePayment;
  onRefresh: () => Promise<void>;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const timezone = useDisplayTimeZone() ?? centerTimezone;
  const initial: EarningsPaymentDraft = {
    personId: before?.person_id ?? personId ?? "",
    amount: "",
    date: "",
    method: before ? (before.payment?.method ?? "") : "bank_transfer",
    reference: before?.payment?.reference ?? "",
    direction: "increase",
    reason: "",
    earningIds: [],
  };
  const form = useForm({ defaultValues: { draft: initial }, onSubmit: () => submit() });
  const draft = useStore(form.store, (state) => state.values.draft);
  const setDraft = (value: EarningsPaymentDraft) => form.setFieldValue("draft", value);
  const [amountEdited, setAmountEdited] = useState(false);
  const [dateEdited, setDateEdited] = useState(false);
  const [chosenCurrency, setCurrency] = useState(before?.currency ?? "");
  const [preparing, setPreparing] = useState(false),
    [invalid, setInvalid] = useState(false);
  const [completed, setCompleted] = useState<string>();
  const command = useEarningsCommand({ onAccessLost, onRefresh });
  useCompletion(command.state === "saved" ? completed : undefined, onClose);
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  const localNow = useQuery({
    queryKey: ["earnings-input-now", timezone],
    queryFn: async () => {
      const T = await getTemporal();
      return T.Now.instant()
        .toZonedDateTimeISO(timezone)
        .toPlainDateTime()
        .toString({ smallestUnit: "minute" });
    },
    staleTime: 30_000,
    retry: false,
  });
  const authority = useQuery({
    queryKey: ["earnings-payment-authority", scope, draft.personId, before?.id],
    queryFn: (readContext) =>
      readEarningsPaymentAuthority(
        scope,
        { personId: draft.personId, paymentId: before?.id },
        readContext,
      ),
    enabled: !!draft.personId,
    retry: false,
  });
  const earnings = useInfiniteQuery({
    queryKey: [...earningsKeys.paymentSource(scope), draft.personId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, client, signal }) =>
      readEarningsDirectory(
        scope,
        "earnings",
        { personId: draft.personId, cursor: pageParam },
        { client, signal },
      ),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: !!draft.personId && !before,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const chain = useQuery({
    queryKey: [...earningsKeys.paymentChain(scope), before?.id],
    queryFn: (readContext) =>
      readEarningsPaymentChain(scope, before!.person_id, before!.id, readContext),
    enabled: !!before,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const candidates =
    earnings.data?.pages.flatMap((page) => page.items.filter((row) => row.kind === "earning")) ??
    [];
  const duplicate = new Set(candidates.map((row) => row.earning.id)).size !== candidates.length;
  const currencies = earnings.data?.pages[0]?.totals.map((row) => row.currency) ?? [];
  const currency =
    before?.currency ??
    (!currencies.length && /^[A-Z]{3}$/.test(chosenCurrency)
      ? chosenCurrency
      : currencies.length === 1
        ? currencies[0]
        : currencies.find((code) => code === chosenCurrency));
  const ready =
    !!localNow.data &&
    authority.data === true &&
    !authority.isFetching &&
    !authority.isError &&
    (before
      ? !!chain.data && !chain.isError && !chain.isFetching
      : !!earnings.data && !earnings.isError && !earnings.isFetching && !duplicate && !!currency);
  const sourceError =
    authority.isError || earnings.isError || chain.isError || duplicate || localNow.isError;
  const amounts =
    earnings.data?.pages[0]?.totals.find((row) => row.currency === currency) ??
    (currency && currencies.length === 0 && earnings.data?.pages[0]?.items.length === 0
      ? { remaining_minor: "0" }
      : undefined);
  const eligible = candidates.filter(
    ({ earning }) =>
      earning.previous_id === null &&
      earning.direction === "add" &&
      earning.currency === currency &&
      earning.remaining_minor !== "0",
  );
  const selected = eligible.filter((row) => draft.earningIds.includes(row.earning.id));
  const remaining = selected.reduce((sum, row) => sum + BigInt(row.earning.remaining_minor), 0n);
  const fields = {
    ...draft,
    amount:
      !before && !amountEdited && currency && amounts && amounts.remaining_minor !== "0"
        ? collectionAmountForInput(
            remaining ? remaining.toString() : amounts.remaining_minor,
            currency,
          )
        : draft.amount,
    date: dateEdited ? draft.date : (localNow.data ?? ""),
  };
  const net = chain.data && paymentNet(chain.data.root, chain.data.rows);
  let amount = 0n;
  if (fields.amount && currency) {
    try {
      amount = BigInt(amountMinor(fields.amount, currency));
    } catch {
      amount = 0n;
    }
  }
  const balance = chain.data?.totals.find((item) => item.currency === currency);
  const decrease = fields.direction === "decrease";
  const exceedsNet = before && decrease && net !== undefined && amount > net;
  const available = before
    ? chain.data
      ? correctionAvailable(chain.data.root)
      : undefined
    : remaining;
  const advance = before && decrease ? 0n : paymentAdvance(amount, available);
  const pendingAdvance = advance > 0n && fields.approvedAdvance !== advance.toString();
  const exceedsSelection = !before && selected.length > 0 && pendingAdvance;
  const validSelection =
    selected.length === draft.earningIds.length &&
    !!amounts &&
    remaining <= BigInt(amounts.remaining_minor);
  const future = !before && localNow.data && fields.date > localNow.data;
  const canSubmit =
    amount > 0n &&
    !pendingAdvance &&
    !!fields.method &&
    (fields.method === "cash" || !!fields.reference.trim()) &&
    (before
      ? !!fields.reason.trim() && net !== undefined && !exceedsNet
      : !!fields.date && !future && validSelection);
  function effect() {
    if (!ready || !currency || (!before && !amounts)) return;
    const money = (value: bigint) => earningsMoney(value.toString(), currency);
    if (before) {
      if (net === undefined) return;
      const delta = decrease ? -amount : amount;
      const unused = BigInt(chain.data?.root.advance_minor ?? "0");
      const applied = decrease ? -(amount > unused ? amount - unused : 0n) : amount - advance;
      const afterAdvance = decrease ? (unused > amount ? unused - amount : 0n) : unused + advance;
      const current = balance && BigInt(balance.remaining_minor);
      // A mixed overpayment cannot be allocated from the aggregate alone.
      const projected =
        current !== undefined &&
        amount > 0n &&
        !exceedsNet &&
        balance?.overpaid_minor === "0" &&
        current >= applied
          ? money(current) + " → " + money(current - applied)
          : undefined;
      return {
        projected,
        label: t(($) => $.earnings.payment),
        value: amount && !exceedsNet ? money(net) + " → " + money(net + delta) : money(net),
        hint:
          (amount ? t(($) => $.earnings.correctionEffect) : t(($) => $.earnings.differenceHint)) +
          (unused || advance
            ? " · " + t(($) => $.earnings.advanceEffect, { amount: money(afterAdvance) })
            : ""),
      };
    }
    if (!amount || !validSelection)
      return {
        label: t(($) => $.earnings.metrics.remaining),
        value: money(BigInt(amounts!.remaining_minor)),
        hint: !selected.length
          ? t(($) => $.earnings.selectionEffect)
          : t(($) => $.earnings.amountHint),
      };
    let left = amount - advance,
      full = 0;
    // The directory and allocator both order by created_at, then id, oldest first.
    for (const { earning } of selected) {
      if (left < BigInt(earning.remaining_minor)) break;
      left -= BigInt(earning.remaining_minor);
      full++;
    }
    return {
      label: t(($) => $.earnings.metrics.remaining),
      value:
        money(BigInt(amounts!.remaining_minor)) +
        " → " +
        money(BigInt(amounts!.remaining_minor) - amount + advance),
      hint:
        t(($) => $.earnings.allocation, {
          full,
          partial: left ? t(($) => $.earnings.partialAllocation) : "",
        }) + (advance ? " · " + t(($) => $.earnings.advance, { amount: money(advance) }) : ""),
    };
  }
  const sourcePeople =
    before && !people.some((row) => row.id === before.person_id)
      ? [...people, { id: before.person_id, name: before.display_name }]
      : people;
  const message = {
    ready: "",
    writing: "",
    unknown: t(($) => $.earnings.commandStates.unknown),
    pending: t(($) => $.earnings.commandStates.pending),
    "saved-unread": t(($) => $.earnings.commandStates["saved-unread"]),
    saved: "",
    stale: t(($) => $.earnings.commandStates.rejected),
    rejected: t(($) => $.earnings.commandStates.rejected),
  }[command.state];
  async function submit() {
    if (locked || !ready || !currency || !canSubmit) return;
    setPreparing(true);
    setInvalid(false);
    try {
      const intent = await earningsPaymentIntent(scope, fields, currency, timezone, {
        personId: before?.person_id ?? draft.personId,
        earnings: candidates,
        before: chain.data?.root,
      });
      setCompleted(
        before
          ? t(($) => $.earnings.completed.corrected)
          : t(($) => $.earnings.completed.paid, {
              name: people.find((row) => row.id === draft.personId)?.name ?? "",
              amount: earningsMoney(amount.toString(), currency),
            }),
      );
      await command.start(intent);
    } catch (error) {
      if (!onAccessLost(error)) setInvalid(true);
    } finally {
      setPreparing(false);
    }
  }
  return (
    <EarningsPaymentSheet
      mode={before ? "correct" : "new"}
      draft={fields}
      canSubmit={canSubmit}
      description={
        before
          ? [
              earningsName(before.display_name),
              earningsDate(before.occurred_at, timezone),
              before.payment
                ? t(($) => $.earnings.methods[before.payment!.method])
                : t(($) => $.earnings.unknownMethod),
            ].join(" · ")
          : t(($) => $.earnings.payDescription)
      }
      showMethod={!before?.payment}
      showReference={
        fields.method !== "" && fields.method !== "cash" && !before?.payment?.reference?.trim()
      }
      onFormatAmount={(amount) => form.setFieldValue("draft.amount", amount)}
      onDraft={(value) => {
        if (!locked) {
          setInvalid(false);
          command.reset();
          if (value.approvedAdvance === fields.approvedAdvance)
            value = { ...value, approvedAdvance: undefined };
          if (value.amount !== fields.amount) setAmountEdited(true);
          if (value.date !== fields.date) setDateEdited(true);
          if (value.method !== draft.method) value = { ...value, reference: "" };
          if (value.personId !== draft.personId) {
            setCurrency("");
            setAmountEdited(false);
            setDraft({
              ...value,
              amount: "",
              earningIds: [],
              note: "",
              reference: "",
              approvedAdvance: undefined,
            });
          } else setDraft(value);
        }
      }}
      people={sourcePeople}
      currency={currency}
      maxDate={localNow.data ?? ""}
      remaining={
        ready && amounts && currency
          ? t(($) => $.earnings.remainingHint, {
              amount: earningsMoney(amounts.remaining_minor, currency),
            })
          : undefined
      }
      locked={locked}
      pending={preparing || command.busy}
      allowPersonSelection={!before && !locked && !command.unavailable && command.state === "ready"}
      readOnly={!ready || command.unavailable || command.state !== "ready"}
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
      errors={
        invalid || (fields.amount && !amount)
          ? { amount: t(($) => $.earnings.invalidPayment) }
          : exceedsSelection
            ? { amount: t(($) => $.earnings.exceeds) }
            : exceedsNet && currency
              ? {
                  amount: t(($) => $.earnings.exceedsNet, {
                    amount: earningsMoney(net.toString(), currency),
                  }),
                }
              : future
                ? { date: t(($) => $.earnings.future) }
                : undefined
      }
      history={(ready ? (chain.data?.rows ?? []) : []).toReversed().map((row) => ({
        id: row.id,
        title: row.previous_id ? t(($) => $.earnings.correction) : t(($) => $.earnings.original),
        amount:
          (row.previous_id && row.direction === "increase" ? "+" : "") +
          earningsMoney(
            `${row.direction === "decrease" ? "-" : ""}${row.amount_minor}`,
            row.currency,
          ),
        date: earningsDate(row.occurred_at, timezone),
        reason: row.reason,
      }))}
      earnings={
        ready && !before
          ? eligible.map((row) => ({
              id: row.earning.id,
              title: row.session_name ?? t(($) => $.earnings.unnamedSession),
              amount: earningsMoney(row.earning.remaining_minor, row.earning.currency),
            }))
          : null
      }
      advance={
        ready && advance > 0n && currency && (before || validSelection)
          ? {
              minor: advance.toString(),
              label: t(($) => $.earnings.advanceConfirm, {
                amount: earningsMoney(advance.toString(), currency),
              }),
            }
          : undefined
      }
      effect={effect()}
      notice={
        <>
          {ready &&
            before &&
            chain.data?.root.allocations?.map((item, index) => (
              <p key={item.earning_id} className="text-sm">
                {t(($) => $.earnings.allocationDetail, {
                  index: index + 1,
                  paid: earningsMoney(item.allocated_minor, before.currency),
                  remaining: earningsMoney(item.remaining_minor, before.currency),
                })}
              </p>
            ))}
          {!before && earnings.data && !currencies.length && authority.data && (
            <Field>
              <FieldLabel htmlFor="earning-advance-currency">
                {t(($) => $.earnings.currencyPrompt)}
              </FieldLabel>
              <Input
                id="earning-advance-currency"
                maxLength={3}
                value={chosenCurrency}
                disabled={locked}
                onChange={(e) => {
                  setCurrency(e.target.value.toUpperCase());
                  setDraft({ ...draft, approvedAdvance: undefined, amount: "", earningIds: [] });
                }}
              />
            </Field>
          )}
          {!before && currencies.length > 1 && (
            <Field>
              <FieldLabel htmlFor="earning-payment-currency">
                {t(($) => $.finance.currency)}
              </FieldLabel>
              <NativeSelect
                id="earning-payment-currency"
                value={currency ?? ""}
                disabled={locked || !earnings.data}
                onChange={(event) => {
                  setCurrency(event.target.value);
                  setAmountEdited(false);
                  setInvalid(false);
                  setDraft({ ...draft, approvedAdvance: undefined, amount: "", earningIds: [] });
                  command.reset();
                }}
              >
                <NativeSelectOption value="">{t(($) => $.finance.choose)}</NativeSelectOption>
                {currencies.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {value}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {sourceError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.finance.sourceError)}
                <Button
                  variant="outline"
                  isDisabled={locked}
                  onPress={() => {
                    void authority.refetch();
                    if (before) void chain.refetch();
                    else void earnings.refetch();
                    if (localNow.isError) void localNow.refetch();
                  }}
                >
                  {t(($) => $.finance.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {!before && earnings.hasNextPage && (
            <Button
              variant="outline"
              isDisabled={locked || earnings.isFetchingNextPage}
              onPress={() => void earnings.fetchNextPage()}
            >
              {t(($) => $.earnings.moreEarnings)}
            </Button>
          )}
          {message && (
            <Alert>
              <AlertDescription>
                <p role="status">{message}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {["unknown", "pending", "saved-unread"].includes(command.state) && (
                    <Button
                      variant="outline"
                      isDisabled={command.busy}
                      onPress={() => void command.readReceipt()}
                    >
                      {t(($) => $.finance.readResult)}
                    </Button>
                  )}
                  {command.state === "unknown" && (
                    <Button
                      variant="outline"
                      isDisabled={command.busy}
                      onPress={() => void command.retry()}
                    >
                      {t(($) => $.studio.retrySameRequest)}
                    </Button>
                  )}
                  {["stale", "rejected"].includes(command.state) && (
                    <Button
                      variant="outline"
                      onPress={() => {
                        command.reset();
                        setDraft({ ...draft, approvedAdvance: undefined, earningIds: [] });
                        void authority.refetch();
                        if (before) void chain.refetch();
                        else void earnings.refetch();
                      }}
                    >
                      {t(($) => $.profile.loadCurrent)}
                    </Button>
                  )}
                </div>
              </AlertDescription>
            </Alert>
          )}
        </>
      }
    />
  );
}
