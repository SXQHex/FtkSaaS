import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { cacheVerifiedReadback } from "../../lib/cache-invalidation";
import { ProfilePagination } from "../../components/profile-pagination";
import { invalidateProductSalesViews } from "../products/products-query";
import { profileRightsKey } from "../member-profile/profile-read";
import { invalidateMemberReservationViews } from "../member-reservations/member-reservations-query";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { offersAction } from "../workspace/workspace";
import { useCallback, useEffect, useState } from "react";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { FinanceContent, type FinanceInitialContext } from "./finance-content";
import { FinanceView, type FinanceTab, type FinanceFilter } from "./finance-view";
import {
  financePeriod,
  financeDirectoryRowKey,
  financeDirectoryTotal,
  formatFinanceDirectoryAmount,
  readFinanceDirectory,
  type DirectoryMethod,
} from "./finance-directory";
import { readFinanceDebts } from "./finance";
import { SaleRefundEditor } from "./sale-refund-editor";
import { financeKeys, invalidateFinanceViews } from "./finance-query";
import type { SaleRefundSource } from "./sale-refund";

import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import type { ClientScope, AccountReadContext } from "../../lib/scoped-backend";
import type { FinanceDirectoryEntry } from "@ftksaas/api-contracts";
import { formatMinorAmount } from "../../lib/money";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { CircleAlertIcon } from "lucide-react";

export function FinanceDirectoryContent({
  scope,
  onLockChange,
  preservePending = false,
}: {
  scope: ClientScope;
  onLockChange: (locked: boolean) => void;
  preservePending?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const [saleRefund, setSaleRefund] = useState<SaleRefundSource>();
  const [cancelRejected, setCancelRejected] = useState(false);
  const [personal, setPersonal] = useState<FinanceInitialContext>(),
    [locked, setLocked] = useState(false);
  const rowAction = Boolean(personal?.selection && personal.action);
  const [tab, setTab] = useState<FinanceTab>("movements"),
    [search, setSearch] = useState(""),
    [kind, setKind] = useState<FinanceFilter>("all"),
    [method, setMethod] = useState<DirectoryMethod | "">("");
  const [query, setQuery] = useState("");
  const filters =
    tab === "movements"
      ? {
          query,
          kind:
            kind === "all"
              ? undefined
              : kind === "other"
                ? ("refund_and_correction" as const)
                : kind,
          method: method || undefined,
        }
      : {};
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [page, setPage] = useState(0);
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const center =
    (keepsReadContent(workspace) || preservePending) && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.centers.find((row) => row.id === scope.centerId && row.accessible)
      : undefined;
  const canCollect =
      !workspace.isError && offersAction(workspace.data, scope.centerId, "finance.collect"),
    canCorrect =
      !workspace.isError && offersAction(workspace.data, scope.centerId, "finance.refund");
  const accessLost = (error: unknown) => {
    const lost =
      (error instanceof BackendError &&
        ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
      (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message));
    if (lost) {
      queries.removeQueries({ queryKey: ["finance-directory", scope.accountId] });
      queries.removeQueries({ queryKey: ["finance-directory-credit-debts", scope.accountId] });
      void router.invalidate();
    }
    return lost;
  };
  const guard = async <T,>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      accessLost(error);
      throw error;
    }
  };
  const period = useQuery({
    queryKey: ["finance-period", scope.accountId, scope.orgId, scope.centerId, center?.timezone],
    queryFn: () => financePeriod(center!.timezone),
    enabled: Boolean(center),
    retry: false,
  });
  const directory = useQuery({
    queryKey: [...financeKeys.directory(scope), tab, period.data?.interval, filters, cursors[page]],
    queryFn: ({ signal, client }) =>
      guard(() =>
        readFinanceDirectory(scope, tab, period.data!.interval, filters, cursors[page], signal, {
          client,
          signal,
        }),
      ),
    enabled: Boolean(center && period.data && !period.isError && (!personal || rowAction)),
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  const source = center && keepsReadContent(directory) ? directory.data : undefined;
  // Sekme değişince toplamlar kalır, önceki sekmenin satırları gösterilmez.
  const rowsRead = source?.view === tab;
  const replacing = rowsRead && directory.isPlaceholderData;
  const nextCursor = rowsRead ? source?.next_cursor : undefined;
  const creditRows =
    source && rowsRead && !replacing && tab === "credits" && (!personal || rowAction)
      ? source.items
      : [];
  const creditDebts = useQueries({
    queries: creditRows.map((row) => ({
      queryKey: [...financeKeys.person(scope, row.person_id, row.currency), "debts"],
      queryFn: ({ signal, client }: AccountReadContext) =>
        guard(() =>
          readFinanceDebts(
            scope,
            { personId: row.person_id, currency: row.currency },
            { client, signal },
          ),
        ),
      select: (debts: Awaited<ReturnType<typeof readFinanceDebts>>) =>
        formatMinorAmount(
          debts.reduce((sum, debt) => sum + BigInt(debt.remaining_minor), 0n).toString(),
          row.currency,
        ),
      ...temporaryReadRetry,
    })),
  });
  const changeLock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLockChange(value);
    },
    [onLockChange],
  );
  const resetPage = useCallback(() => {
    setCursors([undefined]);
    setPage(0);
  }, []);
  async function readFirstDirectoryPage() {
    const interval = period.data?.interval;
    if (!interval) throw new Error("FINANCE_DIRECTORY_UNAVAILABLE");
    await queries.fetchQuery({
      queryKey: [...financeKeys.directory(scope), tab, interval, filters, undefined],
      queryFn: ({ signal }) =>
        guard(() => readFinanceDirectory(scope, tab, interval, filters, undefined, signal)),
      staleTime: 0,
      retry: false,
    });
    resetPage();
  }
  useEffect(() => {
    if (tab !== "movements" || search.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      resetPage();
    }, 250);
    return () => clearTimeout(timer);
  }, [query, resetPage, search, tab]);
  const open = (row: FinanceDirectoryEntry, action?: FinanceInitialContext["action"]) =>
    setPersonal({
      selection: { personId: row.person_id, currency: row.currency },
      label: row.display_name ?? t(($) => $.finance.unknown),
      action,
      entityId: row.id,
      ...(action === "collect" && row.kind === "debt" ? { debtAmountMinor: row.amount_minor } : {}),
    });
  const closePersonal = () => setPersonal(undefined);
  const cancelAlert = cancelRejected && (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertDescription>{t(($) => $.finance.cancelRejected)}</AlertDescription>
    </Alert>
  );
  const personalContent = personal && (
    <FinanceContent
      scope={scope}
      initialContext={personal}
      onExitAction={rowAction ? closePersonal : undefined}
      onCancelRejected={setCancelRejected}
      cancelAlert={cancelAlert}
      onDirectoryReadback={async () => {
        try {
          await readFirstDirectoryPage();
        } catch (error) {
          // Personal finance and the center directory are independently authorized.
          if (!(error instanceof BackendError && error.code === "FORBIDDEN")) throw error;
          resetPage();
        }
      }}
      onLockChange={changeLock}
      preservePending={preservePending}
    />
  );
  if (personal && !rowAction)
    return (
      <>
        <div className="mb-4">
          <Button
            variant="outline"
            isDisabled={locked}
            onPress={() => {
              closePersonal();
              resetPage();
            }}
          >
            {t(($) => $.financeDirectory.back)}
          </Button>
        </div>
        {personalContent}
      </>
    );
  const totals = source?.totals ?? [],
    unknown = t(($) => $.finance.unknown);
  const person = (row: FinanceDirectoryEntry) => row.display_name ?? unknown;
  const amount = (row: FinanceDirectoryEntry) =>
    formatFinanceDirectoryAmount(row.amount_minor, row.currency);
  const movementDate = displayDateTime({
    day: "numeric",
    month: "short",
    timeZone: center?.timezone,
    year: "numeric",
  });
  const fullMovementDate = displayDateTime({
    dateStyle: "short",
    timeStyle: "short",
    timeZone: center?.timezone,
  });
  const count = (field: "debt_people" | "credit_people") =>
    totals.length === 1 && totals[0]?.currency === "TRY"
      ? String(totals[0][field])
      : totals.length
        ? totals
            .map((row) =>
              t(($) => $.financeDirectory.perCurrencyPeople, {
                currency: row.currency,
                amount: row[field],
              }),
            )
            .join(" · ")
        : null;
  const pageCount = rowsRead
    ? t(($) => $.financeDirectory.pageCount, { amount: source.items.length })
    : "";
  const readFailed = directory.isError || period.isError || workspace.isError;
  const retryRead = () => {
    if (workspace.isError) void workspace.refetch();
    if (period.isError) void period.refetch();
    else if (directory.isError) void directory.refetch();
  };
  const counts = {
    movements: pageCount,
    debts: pageCount,
    credits: pageCount,
  };
  return (
    <>
      <FinanceView
        tab={tab}
        onTab={(value) => {
          setTab(value);
          resetPage();
        }}
        summary={{
          periodLabel: period.data
            ? new Intl.DateTimeFormat("tr-TR", { month: "long", timeZone: "UTC" }).format(
                new Date(period.data.startDate),
              )
            : unknown,
          sales: financeDirectoryTotal(totals, "sales_minor", formatFinanceDirectoryAmount),
          collections: financeDirectoryTotal(
            totals,
            "collections_minor",
            formatFinanceDirectoryAmount,
          ),
          debt: financeDirectoryTotal(totals, "debt_minor", formatFinanceDirectoryAmount),
          credit: financeDirectoryTotal(totals, "credit_minor", formatFinanceDirectoryAmount),
          debtCount: count("debt_people"),
          creditCount: count("credit_people"),
        }}
        movements={
          source?.items
            .filter((row) => !["debt", "credit"].includes(row.kind))
            .map((row) => ({
              id: financeDirectoryRowKey(row),
              date: movementDate.format(new Date(row.occurred_at)),
              dateTime: row.occurred_at,
              fullDate: fullMovementDate.format(new Date(row.occurred_at)),
              person: person(row),
              onOpenPerson: row.display_name && !locked && !replacing ? () => open(row) : undefined,
              kind:
                row.kind === "collection" && row.cancelled
                  ? t(($) => $.finance.cancelledCollection)
                  : t(
                      ($) =>
                        $.finance.movementKinds[
                          row.kind as
                            | "sale"
                            | "collection"
                            | "refund"
                            | "correction_in"
                            | "correction_out"
                        ],
                    ),
              detail:
                row.product_name ??
                (row.method
                  ? t(($) =>
                      row.method === "cash"
                        ? $.finance.cash
                        : row.method === "card_pos"
                          ? $.finance.card
                          : $.finance.bank,
                    )
                  : unknown),
              amount:
                row.kind === "refund" || row.kind === "correction_out"
                  ? formatFinanceDirectoryAmount(
                      (-BigInt(row.amount_minor)).toString(),
                      row.currency,
                    )
                  : row.kind === "collection" || row.kind === "correction_in"
                    ? `+${amount(row)}`
                    : amount(row),
              cancelled: row.kind === "collection" && row.cancelled,
              incomingPayment: row.kind === "collection" || row.kind === "correction_in",
              actions: !canCorrect
                ? []
                : row.kind === "collection" && !row.cancelled
                  ? (["correct", "cancel"] as const).map((kind) => ({
                      kind,
                      onPress: () => open(row, kind),
                    }))
                  : row.kind === "sale" && row.source_sale_id === row.id
                    ? [
                        {
                          kind: "sale-refund" as const,
                          onPress: () =>
                            setSaleRefund({
                              saleId: row.source_sale_id!,
                              personId: row.person_id,
                              currency: row.currency,
                              label: `${person(row)} · ${row.product_name ?? unknown}`,
                            }),
                        },
                      ]
                    : [],
            })) ?? []
        }
        debts={
          source?.items
            .filter((row) => row.kind === "debt")
            .map((row) => ({
              id: financeDirectoryRowKey(row),
              person: person(row),
              onOpenPerson: row.display_name && !locked && !replacing ? () => open(row) : undefined,
              lastSale: row.product_name,
              amount: amount(row),
              actions: (["collect", "adjust"] as const)
                .filter((action) => (action === "collect" ? canCollect : canCorrect))
                .map((action) => ({
                  kind: action,
                  onPress: () => open(row, action),
                })),
            })) ?? []
        }
        credits={
          source?.items
            .filter((row) => row.kind === "credit")
            .map((row, index) => ({
              id: financeDirectoryRowKey(row),
              person: person(row),
              onOpenPerson: row.display_name && !locked && !replacing ? () => open(row) : undefined,
              amount: amount(row),
              debt:
                creditDebts[index] && keepsReadContent(creditDebts[index])
                  ? (creditDebts[index].data ?? null)
                  : null,
              onDebtRetry: creditDebts[index]?.isError
                ? () => void creditDebts[index]?.refetch()
                : undefined,
              actions:
                canCorrect && BigInt(row.amount_minor) > 0n
                  ? [{ kind: "credit-refund" as const, onPress: () => open(row, "credit-refund") }]
                  : [],
            })) ?? []
        }
        state={rowsRead ? "ready" : readFailed ? "error" : "loading"}
        replacing={replacing}
        onRetry={readFailed ? retryRead : undefined}
        nativeKinds
        search={search}
        filter={kind}
        method={method}
        onSearch={setSearch}
        onFilter={(value) => {
          setKind(value);
          resetPage();
        }}
        onMethod={(value) => {
          if (
            value === "" ||
            value === "cash" ||
            value === "card_pos" ||
            value === "bank_transfer"
          ) {
            setMethod(value);
            resetPage();
          }
        }}
        onCollect={
          locked || !canCollect ? undefined : () => setPersonal({ label: "", action: "collect" })
        }
        counts={counts}
        notice={
          (cancelAlert || saleRefund) && (
            <div className="flex min-w-0 flex-col gap-3">
              {cancelAlert}
              {saleRefund && (
                <SaleRefundEditor
                  scope={scope}
                  source={saleRefund}
                  sourceAvailable={Boolean(center && !workspace.isError)}
                  onClose={() => setSaleRefund(undefined)}
                  onRefresh={async (result, assertCurrent) => {
                    const { personId, currency } = saleRefund;
                    const rightsKey = profileRightsKey(scope, personId);
                    await Promise.all([
                      invalidateFinanceViews(queries, scope, personId, currency),
                      invalidateMemberReservationViews(queries, scope, personId),
                      invalidateProductSalesViews(queries, scope),
                    ]);
                    assertCurrent();
                    const finance = cacheVerifiedReadback(
                      queries,
                      [...financeKeys.person(scope, personId, currency), undefined],
                      result.finance,
                    );
                    if (result.rights)
                      await cacheVerifiedReadback(queries, rightsKey, result.rights);
                    else queries.removeQueries({ queryKey: rightsKey, exact: true });
                    await finance;
                    assertCurrent();
                    await readFirstDirectoryPage();
                  }}
                  onLockChange={changeLock}
                  onAccessLost={accessLost}
                />
              )}
            </div>
          )
        }
        pagination={
          <ProfilePagination
            label={t(($) => $.finance.sections)}
            busy={directory.isFetching}
            previous={
              page > 0
                ? {
                    label: t(($) => $.finance.previous),
                    onPress: () => setPage((value) => value - 1),
                  }
                : undefined
            }
            next={
              nextCursor
                ? {
                    label: t(($) => $.finance.next),
                    onPress: () => {
                      setCursors((value) => [...value.slice(0, page + 1), nextCursor]);
                      setPage((value) => value + 1);
                    },
                  }
                : undefined
            }
          />
        }
      />
      {personalContent}
    </>
  );
}
