import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { cacheVerifiedReadback } from "../../lib/cache-invalidation";
import { financeKeys, invalidateFinanceViews } from "./finance-query";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { offersAction } from "../workspace/workspace";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { FinanceView, type FinanceTab, type FinanceMovementRow } from "./finance-view";
import { DebtEditor } from "./debt-editor";
import type { DebtAction } from "./debt-command";
import { CreditRefundEditor } from "./credit-refund-editor";
import { CorrectionEditor } from "./correction-editor";
import { FinanceActionSheet } from "@/components/finance-action-sheet";
import { ProfilePagination } from "@/components/profile-pagination";
import { PreparationPicker } from "../settings/preparation-picker";
import {
  readFinancePage,
  readCollectionAuthority,
  collectionIntent,
  collectionAmountInMinorUnits,
  collectionAmountForInput,
  financeDraft,
  type FinanceSelection,
  type CollectionIntent,
} from "./finance";
import { useFinanceCommand, type FinanceReadback } from "./use-finance-command";
import type { ClientScope } from "../../lib/scoped-backend";

import { peopleKeys } from "../people/people-query";
import { readPeoplePage } from "../people/people";
import { BackendError } from "../../lib/backend";
import { formatMinorAmount } from "../../lib/money";
import { Button } from "@ftksaas/ui/components/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@ftksaas/ui/components/card";
import { Field, FieldGroup, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { useCompletion } from "@/lib/completion-notice";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export interface FinanceInitialContext {
  selection?: FinanceSelection;
  label: string;
  action?: "collect" | "correct" | "cancel" | "credit-refund" | "offset" | "adjust";
  entityId?: string;
  debtAmountMinor?: string;
}
export function FinanceContent({
  scope,
  onLockChange,
  preservePending = false,
  initialContext,
  onDirectoryReadback,
  onExitAction,
  onCancelRejected,
  cancelAlert,
}: {
  scope: ClientScope;
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
  initialContext?: FinanceInitialContext;
  onDirectoryReadback?: () => Promise<void>;
  onExitAction?: () => void;
  onCancelRejected: (rejected: boolean) => void;
  cancelAlert?: ReactNode;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [tab, setTab] = useState<FinanceTab>("movements"),
    [selection, setSelection] = useState<FinanceSelection | undefined>(initialContext?.selection),
    [draftSelection, setDraftSelection] = useState<FinanceSelection>(
      initialContext?.selection ?? {
        personId: "",
        currency: "TRY",
      },
    ),
    [search, setSearch] = useState(""),
    [personCursors, setPersonCursors] = useState<(string | undefined)[]>([undefined]),
    [personPage, setPersonPage] = useState(0),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [pageIndex, setPageIndex] = useState(0),
    [collect, setCollect] = useState(initialContext?.action === "collect"),
    [collectDebt, setCollectDebt] = useState(
      initialContext?.action === "collect" && initialContext.entityId
        ? { id: initialContext.entityId, amount: initialContext.debtAmountMinor }
        : undefined,
    ),
    [correction, setCorrection] = useState<{ id: string; cancel: boolean } | undefined>(
      initialContext?.entityId &&
        (initialContext.action === "correct" || initialContext.action === "cancel")
        ? { id: initialContext.entityId, cancel: initialContext.action === "cancel" }
        : undefined,
    ),
    [creditRefund, setCreditRefund] = useState(initialContext?.action === "credit-refund"),
    [debtAction, setDebtAction] = useState<
      { id: string; action: DebtAction; label: string } | undefined
    >(
      initialContext?.entityId &&
        (initialContext.action === "offset" || initialContext.action === "adjust")
        ? {
            id: initialContext.entityId,
            action: initialContext.action,
            label: initialContext.label,
          }
        : undefined,
    ),
    [locked, setLocked] = useState(false),
    [invalid, setInvalid] = useState(false);
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const current =
      (!workspace.isError || preservePending) && workspace.data?.selected?.id === scope.orgId
        ? workspace.data
        : undefined,
    center = current?.centers.find((row) => row.id === scope.centerId && row.accessible);
  const people = useQuery({
    queryKey: [...peopleKeys.picker(scope), search.trim(), personCursors[personPage]],
    queryFn: ({ signal, client }) =>
      readPeoplePage(scope, search, personCursors[personPage], undefined, false, signal, {
        client,
        signal,
      }),
    enabled: Boolean(center) && !locked && !onExitAction,
    retry: false,
  });
  const selfContext = current?.selected?.self_context;
  const selfId = selfContext?.centers.some(
    (row) => row.center_id === scope.centerId && (row.student || row.instructor || row.assistant),
  )
    ? selfContext.person_id
    : undefined;
  const visiblePeople = people.isError ? [] : (people.data?.items ?? []);
  const knownPeople = [
    ...(initialContext?.selection
      ? [{ id: initialContext.selection.personId, display_name: initialContext.label }]
      : []),
    ...(selfId && selfId !== initialContext?.selection?.personId
      ? [{ id: selfId, display_name: t(($) => $.finance.self) }]
      : []),
  ].filter((row) => !visiblePeople.some((person) => person.id === row.id));
  const selectedPerson = [...visiblePeople, ...knownPeople].find(
    (row) => row.id === draftSelection.personId,
  );
  const [personLabel, setPersonLabel] = useState(initialContext?.label ?? "");
  const finance = useQuery({
    queryKey: [
      "finance",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      selection?.personId,
      selection?.currency,
      cursors[pageIndex],
    ],
    queryFn: ({ signal, client }) =>
      readFinancePage(scope, selection!, cursors[pageIndex], signal, { client, signal }),
    enabled: Boolean(center && selection),
    retry: false,
  });
  const authority = useQuery({
    queryKey: [
      "finance-collect-authority",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      selection?.personId,
    ],
    queryFn: (readContext) => readCollectionAuthority(scope, selection!.personId, readContext),
    enabled: Boolean(center && selection),
    retry: false,
  });
  const source =
    Boolean(center) &&
    !finance.isError &&
    finance.data &&
    finance.data.person_id === selection?.personId &&
    finance.data.currency === selection?.currency
      ? finance.data
      : undefined;
  const canCollect = !workspace.isError && !authority.isError && authority.data === true,
    canCorrect = offersAction(workspace.data, scope.centerId, "finance.refund"),
    canOffset = offersAction(workspace.data, scope.centerId, "finance.collect");
  const nextMovementCursor = source?.movements.next_cursor;
  const nextPersonCursor = people.isError ? undefined : people.data?.next_cursor;
  const accessLost = useCallback(
    (error: unknown) => {
      if (
        (error instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED", "FORBIDDEN"].includes(error.code)) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        void router.invalidate();
        return true;
      }
      return false;
    },
    [router],
  );
  useEffect(() => {
    if (finance.error) accessLost(finance.error);
  }, [finance.error, accessLost]);
  const changeLock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const refreshFinance: FinanceReadback = async (firstPage, assertCurrent) => {
    if (!selection) throw new Error("FINANCE_SELECTION_UNAVAILABLE");
    await invalidateFinanceViews(queries, scope, selection.personId, selection.currency);
    assertCurrent();
    await cacheVerifiedReadback(
      queries,
      [...financeKeys.person(scope, selection.personId, selection.currency), undefined],
      firstPage,
    );
    assertCurrent();
    await onDirectoryReadback?.();
    setCursors([undefined]);
    setPageIndex(0);
  };
  const formatDate = (value: string) =>
    displayDateTime("tr-TR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: center?.timezone,
    }).format(new Date(value));
  const movementRows: FinanceMovementRow[] = source
    ? source.movements.items.map((row) => {
        const payment = row.current_payment === undefined ? row.payment : row.current_payment;
        return {
          id: row.id,
          date: formatDate(row.occurred_at),
          person: personLabel,
          kind:
            row.kind === "collection" && row.cancelled
              ? t(($) => $.finance.cancelledCollection)
              : t(($) => $.finance.movementKinds[row.kind]),
          detail: payment
            ? `${t(($) => (payment.method === "cash" ? $.finance.cash : payment.method === "card_pos" ? $.finance.card : $.finance.bank))}${payment.reference ? ` · ${payment.reference}` : ""}`
            : t(($) => $.finance.unknown),
          amount: formatMinorAmount(row.amount_minor, row.currency),
          cancelled: row.kind === "collection" && row.cancelled,
          actions:
            canCorrect &&
            row.kind === "collection" &&
            !row.cancelled &&
            !workspace.isError &&
            !locked
              ? (["correct", "cancel"] as const).map((kind) => ({
                  kind,
                  onPress: () => setCorrection({ id: row.id, cancel: kind === "cancel" }),
                }))
              : [],
        };
      })
    : [];
  const context = (
    <Card className="mx-4 mt-4 sm:mx-6 sm:mt-6">
      <CardHeader>
        <CardTitle>{t(($) => $.finance.scopeTitle)}</CardTitle>
        <CardDescription>{t(($) => $.finance.contextHint)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          method="post"
          aria-label={t(($) => $.finance.context)}
          onSubmit={(event) => {
            event.preventDefault();
            if (locked) return;
            if (!selectedPerson || !/^[A-Z]{3}$/.test(draftSelection.currency)) {
              setInvalid(true);
              return;
            }
            setPersonLabel(selectedPerson.display_name);
            setSelection({ ...draftSelection });
            setCursors([undefined]);
            setPageIndex(0);
            setInvalid(false);
          }}
        >
          <FieldGroup className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto] lg:items-end">
            <Field>
              <FieldLabel htmlFor="finance-person-search">
                {t(($) => $.finance.personSearch)}
              </FieldLabel>
              <Input
                id="finance-person-search"
                name="personSearch"
                value={search}
                disabled={locked}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPersonCursors([undefined]);
                  setPersonPage(0);
                  setDraftSelection((old) => ({ ...old, personId: "" }));
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="finance-selected-person">
                {t(($) => $.finance.member)}
              </FieldLabel>
              <NativeSelect
                id="finance-selected-person"
                name="selectedPerson"
                value={draftSelection.personId}
                disabled={locked || ((people.isFetching || people.isError) && !knownPeople.length)}
                required
                onChange={(event) =>
                  setDraftSelection((old) => ({ ...old, personId: event.target.value }))
                }
              >
                <NativeSelectOption value="">{t(($) => $.finance.choose)}</NativeSelectOption>
                {[...visiblePeople, ...knownPeople].map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {row.display_name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="finance-selected-currency">
                {t(($) => $.finance.currency)}
              </FieldLabel>
              <Input
                id="finance-selected-currency"
                name="selectedCurrency"
                value={draftSelection.currency}
                pattern="[A-Z]{3}"
                maxLength={3}
                required
                autoComplete="off"
                disabled={locked}
                onChange={(event) => {
                  setDraftSelection((old) => ({ ...old, currency: event.target.value }));
                  setInvalid(false);
                }}
              />
            </Field>
            <Button type="submit" isDisabled={locked || people.isFetching}>
              {t(($) => $.finance.read)}
            </Button>
          </FieldGroup>
          {invalid && <FieldError>{t(($) => $.finance.invalid)}</FieldError>}
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          <ProfilePagination
            label={t(($) => $.finance.context)}
            busy={locked || people.isFetching}
            previous={
              personPage > 0
                ? {
                    label: t(($) => $.finance.previousPeople),
                    onPress: () => setPersonPage((index) => index - 1),
                  }
                : undefined
            }
            next={
              nextPersonCursor
                ? {
                    label: t(($) => $.finance.nextPeople),
                    onPress: () => {
                      setPersonCursors((old) => [
                        ...old.slice(0, personPage + 1),
                        nextPersonCursor,
                      ]);
                      setPersonPage((index) => index + 1);
                    },
                  }
                : undefined
            }
          />
          {people.isError && (
            <Button
              variant="outline"
              size="sm"
              onPress={() => {
                void people.refetch();
              }}
            >
              {t(($) => $.finance.retry)}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
  return (
    <>
      {!onExitAction && (
        <>
          {context}
          <FinanceView
            tab={tab}
            onTab={setTab}
            summary={{
              periodLabel: t(($) => $.finance.selectedScope),
              sales: null,
              collections: null,
              debt: null,
              credit: null,
              debtCount: null,
              creditCount: null,
            }}
            movements={movementRows}
            debts={
              source
                ? source.debts.map((row) => ({
                    id: row.id,
                    person: personLabel,
                    lastSale: null,
                    amount: formatMinorAmount(row.remaining_minor, source.currency),
                    actions:
                      !workspace.isError && !locked
                        ? [
                            ...(canCollect
                              ? [
                                  {
                                    kind: "collect" as const,
                                    onPress: () => {
                                      setCollectDebt({ id: row.id, amount: row.remaining_minor });
                                      setCollect(true);
                                    },
                                  },
                                ]
                              : []),
                            ...(
                              [
                                ...(canOffset && BigInt(source.credit_available_minor) > 0n
                                  ? ["offset"]
                                  : []),
                                ...(canCorrect ? ["adjust"] : []),
                              ] as DebtAction[]
                            ).map((action) => ({
                              kind: action,
                              onPress: () =>
                                setDebtAction({
                                  id: row.id,
                                  action,
                                  label: `${personLabel} · ${formatDate(row.due_at)}`,
                                }),
                            })),
                          ]
                        : [],
                  }))
                : []
            }
            credits={
              source
                ? [
                    {
                      id: source.person_id,
                      person: personLabel,
                      amount: formatMinorAmount(source.credit_available_minor, source.currency),
                      debt: formatMinorAmount(
                        source.debts
                          .reduce((sum, row) => sum + BigInt(row.remaining_minor), 0n)
                          .toString(),
                        source.currency,
                      ),
                      actions:
                        canCorrect &&
                        !workspace.isError &&
                        !locked &&
                        BigInt(source.credit_available_minor) > 0n
                          ? [
                              {
                                kind: "credit-refund" as const,
                                onPress: () => setCreditRefund(true),
                              },
                            ]
                          : [],
                    },
                  ]
                : []
            }
            state={finance.isError ? "error" : selection && finance.isPending ? "loading" : "ready"}
            search=""
            filter="all"
            method=""
            counts={{
              movements: t(($) => $.finance.count, { count: movementRows.length }),
              debts: t(($) => $.finance.count, { count: source?.debts.length ?? 0 }),
              credits: source
                ? t(($) => $.finance.personContext, { currency: source.currency })
                : t(($) => $.finance.readRequired),
            }}
            onCollect={
              source && center && canCollect && !locked ? () => setCollect(true) : undefined
            }
            notice={
              <>
                <Alert>
                  <AlertDescription>
                    {selection ? t(($) => $.finance.sourceScope) : t(($) => $.finance.readRequired)}
                    <p className="mt-1">{t(($) => $.finance.unavailable)}</p>
                    {selection && (authority.data === false || authority.isError) && (
                      <p className="mt-1">{t(($) => $.finance.authorityUnavailable)}</p>
                    )}
                    {authority.isError && (
                      <Button
                        variant="outline"
                        onPress={() => {
                          void authority.refetch();
                        }}
                      >
                        {t(($) => $.finance.retry)}
                      </Button>
                    )}
                    {finance.isError && (
                      <Button
                        variant="outline"
                        onPress={() => {
                          void finance.refetch();
                        }}
                      >
                        {t(($) => $.finance.retry)}
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
                {cancelAlert}
              </>
            }
            pagination={
              tab === "movements" && (
                <ProfilePagination
                  label={t(($) => $.finance.movements)}
                  busy={finance.isFetching || locked}
                  previous={
                    pageIndex > 0
                      ? {
                          label: t(($) => $.finance.previous),
                          onPress: () => setPageIndex((index) => index - 1),
                        }
                      : undefined
                  }
                  next={
                    nextMovementCursor
                      ? {
                          label: t(($) => $.finance.next),
                          onPress: () => {
                            setCursors((old) => [
                              ...old.slice(0, pageIndex + 1),
                              nextMovementCursor,
                            ]);
                            setPageIndex((index) => index + 1);
                          },
                        }
                      : undefined
                  }
                />
              )
            }
          />
        </>
      )}
      {debtAction && selection && center && (
        <DebtEditor
          key={`${selection.personId}:${selection.currency}:${debtAction.id}:${debtAction.action}`}
          scope={scope}
          selection={selection}
          id={debtAction.id}
          action={debtAction.action}
          debtLabel={debtAction.label}
          personLabel={personLabel}
          sourceAvailable={!workspace.isError}
          onClose={onExitAction ?? (() => setDebtAction(undefined))}
          onRefresh={refreshFinance}
          onLockChange={changeLock}
          onAccessLost={accessLost}
        />
      )}
      {creditRefund && selection && center && (
        <CreditRefundEditor
          key={`${selection.personId}:${selection.currency}`}
          scope={scope}
          selection={selection}
          timezone={center.timezone}
          personLabel={personLabel}
          sourceAvailable={!workspace.isError}
          onClose={onExitAction ?? (() => setCreditRefund(false))}
          onRefresh={refreshFinance}
          onLockChange={changeLock}
          onAccessLost={accessLost}
        />
      )}
      {correction && selection && center && (
        <CorrectionEditor
          key={`${selection.personId}:${selection.currency}:${correction.id}:${correction.cancel}`}
          scope={scope}
          selection={selection}
          timezone={center.timezone}
          id={correction.id}
          cancel={correction.cancel}
          personLabel={personLabel}
          sourceAvailable={!workspace.isError}
          onClose={onExitAction ?? (() => setCorrection(undefined))}
          onCancelRejected={onCancelRejected}
          onRefresh={refreshFinance}
          onLockChange={changeLock}
          onAccessLost={accessLost}
        />
      )}
      {collect && selection && center && (
        <CollectionEditor
          key={`${selection.personId}:${selection.currency}`}
          scope={scope}
          selection={selection}
          timezone={center.timezone}
          personLabel={personLabel}
          debtId={collectDebt?.id}
          debtAmountMinor={collectDebt?.amount}
          onClose={
            onExitAction ??
            (() => {
              setCollect(false);
              setCollectDebt(undefined);
            })
          }
          canWrite={canCollect}
          onRefresh={refreshFinance}
          onAccessLost={accessLost}
          onLockChange={changeLock}
        />
      )}
    </>
  );
}
export function CollectionEditor({
  scope,
  selection,
  timezone,
  personLabel,
  canWrite,
  onClose,
  onRefresh,
  profileDescription,
  debtId,
  debtAmountMinor,
  onAccessLost,
  onLockChange,
}: {
  scope: ClientScope;
  selection: FinanceSelection;
  timezone: string;
  personLabel: string;
  canWrite: boolean;
  onClose: () => void;
  onRefresh: FinanceReadback;
  onAccessLost: (error: unknown) => boolean;
  onLockChange: (locked: boolean) => void;
  profileDescription?: string;
  debtId?: string;
  debtAmountMinor?: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ReturnType<typeof financeDraft>>(() => ({
      ...financeDraft(selection),
      ...(debtId ? { debtId } : {}),
      method: "cash" as const,
      amount: debtAmountMinor ? collectionAmountForInput(debtAmountMinor, selection.currency) : "",
    })),
    [review, setReview] = useState<CollectionIntent>(),
    [accepted, setAccepted] = useState(false),
    [prepareError, setPrepareError] = useState<string>(),
    [preparing, setPreparing] = useState(false),
    [errors, setErrors] = useState<Partial<Record<keyof ReturnType<typeof financeDraft>, string>>>(
      {},
    );
  const command = useFinanceCommand({
    onAccessLost,
    onRefresh,
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function prepare() {
    if (locked || !canWrite) return;
    setPreparing(true);
    setPrepareError(undefined);
    setErrors({});
    try {
      if (!(await readCollectionAuthority(scope, selection.personId)))
        throw new Error("FINANCE_AUTHORITY_UNAVAILABLE");
      const input = {
        ...draft,
        amount: collectionAmountInMinorUnits(draft.amount, selection.currency),
      };
      setReview(await collectionIntent(scope, selection, timezone, input));
      setAccepted(false);
    } catch (error) {
      if (!onAccessLost(error)) {
        setPrepareError(
          error instanceof z.ZodError ||
            (error instanceof Error && error.message === "FINANCE_TIME_INVALID")
            ? t(($) => $.finance.invalid)
            : error instanceof Error && error.message === "FINANCE_AUTHORITY_UNAVAILABLE"
              ? t(($) => $.finance.authorityUnavailable)
              : t(($) => $.finance.sourceError),
        );
        if (error instanceof z.ZodError) {
          const next: Partial<Record<keyof ReturnType<typeof financeDraft>, string>> = {};
          for (const issue of error.issues) {
            const field = issue.path[0];
            if (
              field === "amount" ||
              field === "currency" ||
              field === "personId" ||
              field === "method" ||
              field === "reference" ||
              field === "occurredAt"
            )
              next[field] =
                field === "amount"
                  ? t(($) => $.finance.collectionAmountInvalid)
                  : t(($) => $.finance.fieldErrors[field]);
          }
          setErrors(next);
        } else if (error instanceof Error && error.message === "FINANCE_TIME_INVALID")
          setErrors({ occurredAt: t(($) => $.finance.fieldErrors.occurredAt) });
      }
    } finally {
      setPreparing(false);
    }
  }
  const status = command.state;
  useCompletion(status === "saved" ? t(($) => $.finance.saved) : undefined, onClose);
  const notice =
    status === "saved-unread"
      ? t(($) => $.finance.savedUnread)
      : status === "unknown"
        ? t(($) => $.finance.unknownWrite)
        : status === "pending"
          ? t(($) => $.finance.pending)
          : ["rejected", "stale"].includes(status)
            ? t(($) => $.finance.rejected)
            : undefined;
  return (
    <FinanceActionSheet
      open
      action="collect"
      sourceLabel={personLabel}
      draft={draft}
      errors={errors}
      pinnedSelection
      collectionDisplay={{
        description: profileDescription ?? t(($) => $.finance.collectDescription),
        showMember: !profileDescription,
        debtLabel: debtAmountMinor
          ? t(($) => $.finance.collectionOpenDebt, {
              amount: formatMinorAmount(debtAmountMinor, selection.currency, {
                trimZeroFraction: true,
              }),
            })
          : undefined,
        amountSymbol:
          new Intl.NumberFormat("tr-TR", {
            style: "currency",
            currency: selection.currency,
            currencyDisplay: "narrowSymbol",
          })
            .formatToParts(0)
            .find(({ type }) => type === "currency")?.value ?? selection.currency,
      }}
      people={[{ id: selection.personId, label: personLabel }]}
      debts={[]}
      effects={
        review
          ? [
              {
                id: "amount",
                label: t(($) => $.finance.amountReview),
                detail: formatMinorAmount(review.request.amount_minor, review.request.currency),
              },
              {
                id: "effect",
                label: t(($) => $.finance.effects),
                detail: t(($) => $.finance.collectionEffect),
              },
            ]
          : []
      }
      stage={review ? "review" : "edit"}
      accepted={accepted}
      pending={locked}
      busy={preparing || command.busy}
      readOnly={!canWrite || status === "saved"}
      notice={
        <>
          {!profileDescription && !review && canWrite && status === "ready" && (
            <PreparationPicker
              scope={scope}
              kind="collection"
              collectionCurrency={selection.currency}
              disabled={locked}
              onApply={(preparation) => {
                if (preparation.kind !== "collection") return;
                const method = preparation.defaults.payment_method;
                setDraft((current) => ({
                  ...current,
                  method,
                  reference: current.method === method ? current.reference : "",
                }));
                setPrepareError(undefined);
                setErrors({});
              }}
            />
          )}
          {prepareError && (
            <Alert variant="destructive">
              <AlertDescription>{prepareError}</AlertDescription>
            </Alert>
          )}
          {notice && (
            <Alert>
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
          {["unknown", "pending", "saved-unread"].includes(status) && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                isDisabled={command.busy}
                onPress={() => {
                  void command.readReceipt();
                }}
              >
                {t(($) => $.finance.readResult)}
              </Button>
              {status === "unknown" && (
                <Button
                  variant="outline"
                  isDisabled={command.busy}
                  onPress={() => {
                    void command.retry();
                  }}
                >
                  {t(($) => $.finance.retrySame)}
                </Button>
              )}
            </div>
          )}
        </>
      }
      onClose={() => {
        if (!locked) onClose();
      }}
      onDraft={(value) => {
        if (!locked) {
          setDraft(value);
          setReview(undefined);
          setPrepareError(undefined);
          setErrors({});
          setAccepted(false);
        }
      }}
      onReview={() => {
        void prepare();
      }}
      onConfirm={
        review && canWrite && status === "ready"
          ? () => {
              if (accepted) void command.start(review);
            }
          : undefined
      }
      onBack={() => {
        if (!locked) {
          command.reset();
          setReview(undefined);
          setAccepted(false);
        }
      }}
      onAccepted={setAccepted}
    />
  );
}
