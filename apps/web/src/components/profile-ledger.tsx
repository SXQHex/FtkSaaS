import { useDisplayDateTimeFormat } from "../lib/display-time-zone";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "@/lib/scoped-backend";
import { BackendError, keepsReadContent, temporaryReadRetry } from "@/lib/backend";
import { formatDisplayNumber } from "@/lib/display-number";
import { ReadRetryButton } from "./read-retry-button";
import { readEntitlementLedger } from "@/features/member-profile/entitlement-ledger";
import { cn } from "@ftksaas/ui/lib/utils";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button } from "@ftksaas/ui/components/button";
import {
  Item,
  ItemGroup,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Pagination, PaginationContent, PaginationItem } from "@ftksaas/ui/components/pagination";

export function ProfileLedger({
  scope,
  personId,
  sales,
  available,
  pending,
  revision,
  timezone,
  onAccessLost,
}: {
  scope: ClientScope;
  personId: string;
  sales: { id: string; label: string; productName?: string }[];
  available: boolean;
  pending: boolean;
  revision: number;
  timezone: string;
  onAccessLost: (error: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const [saleSelection, setSaleSelection] = useState("");
  const soleSale = sales.length === 1 ? sales[0] : undefined;
  const sale = soleSale ?? sales.find((row) => row.id === saleSelection);
  const saleId = sale?.id ?? "";
  const selected = available && !!sale;
  const ledger = useInfiniteQuery({
    queryKey: [
      "profile-ledger",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      personId,
      saleId,
      revision,
    ],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (
      page: Awaited<ReturnType<typeof readEntitlementLedger>>,
      _pages,
      _cursor,
      cursors,
    ) => (page.next_cursor && !cursors.includes(page.next_cursor) ? page.next_cursor : undefined),
    queryFn: async (readContext) => {
      try {
        return await readEntitlementLedger(
          scope,
          personId,
          saleId,
          readContext.pageParam,
          readContext,
        );
      } catch (error) {
        if (
          (error instanceof BackendError &&
            ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
          (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
        )
          onAccessLost(error);
        throw error;
      }
    },
    enabled: Boolean(selected),
    ...temporaryReadRetry,
  });
  const pages = selected && keepsReadContent(ledger) ? ledger.data?.pages : undefined;
  const entries = pages?.flatMap((page) => page.items);
  const rows = soleSale ? entries?.toReversed() : entries;
  const invalidCursor = !!pages?.at(-1)?.next_cursor && !ledger.hasNextPage;
  const complete = !!pages && !pages.at(-1)?.next_cursor;
  const attendanceRows =
    soleSale && complete ? (rows?.filter((row) => row.posted_by_attendance) ?? []) : [];
  const attendanceTotal = attendanceRows.reduce((sum, row) => sum + BigInt(row.balance_delta), 0n);
  const visibleRows = attendanceRows.length
    ? rows?.filter((row) => !row.posted_by_attendance)
    : rows;
  const signed = (value: number | bigint) =>
      formatDisplayNumber(value, { signDisplay: "exceptZero" }),
    dates = displayDateTime(
      soleSale
        ? { dateStyle: "medium", timeZone: timezone }
        : { dateStyle: "short", timeStyle: "short", timeZone: timezone },
    );
  return (
    <section className="flex min-w-0 flex-col gap-3 pb-3">
      <div className="-mb-1 flex items-center gap-1">
        <h2 className="leading-[1.4] font-semibold tracking-[-0.01em]">
          {t(($) => $.memberProfile.ledger)}
        </h2>
        {selected && (ledger.isError || invalidCursor) && (
          <ReadRetryButton
            isDisabled={ledger.isFetching}
            onPress={() => {
              void ledger.refetch();
            }}
          />
        )}
      </div>
      {available && sales.length > 1 && (
        <Field className="max-w-sm">
          <FieldLabel htmlFor="profile-ledger-sale">
            {t(($) => $.memberProfile.ledgerPackage)}
          </FieldLabel>
          <NativeSelect
            id="profile-ledger-sale"
            value={saleId}
            onChange={(event) => setSaleSelection(event.target.value)}
          >
            <NativeSelectOption value="">{t(($) => $.finance.choose)}</NativeSelectOption>
            {sales.map((row) => (
              <NativeSelectOption key={row.id} value={row.id}>
                {row.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      )}
      <ItemGroup className={soleSale ? "gap-0" : undefined}>
        {!!attendanceRows.length && (
          <Item
            role="listitem"
            className="min-w-0 flex-nowrap gap-3 rounded-none border-0 px-0 py-3"
          >
            <ItemContent className="min-w-0 gap-0">
              <ItemTitle className="block leading-normal">
                {t(($) => $.memberProfile.ledgerClosedLessons)}
              </ItemTitle>
              <ItemDescription size="sm">
                {t(($) => $.memberProfile.ledgerAggregate)}
              </ItemDescription>
            </ItemContent>
            <span className="shrink-0 tabular-nums">{signed(attendanceTotal)}</span>
          </Item>
        )}
        {visibleRows?.map((row) => (
          <Item
            key={row.id}
            role="listitem"
            className={
              soleSale
                ? "relative flex-nowrap gap-3 rounded-none border-0 border-t border-border px-0 py-3 first:border-t-0"
                : "flex-wrap px-0"
            }
          >
            <ItemContent className={soleSale ? "min-w-0 gap-0" : undefined}>
              <ItemTitle className={soleSale ? "block leading-normal wrap-anywhere" : undefined}>
                {row.kind === "grant" && soleSale?.productName
                  ? t(($) => $.memberProfile.ledgerGrantForPackage, { name: soleSale.productName })
                  : t(($) => $.memberProfile.ledgerKinds[row.kind])}
              </ItemTitle>
              <ItemDescription size={soleSale ? "sm" : undefined}>
                <time dateTime={row.created_at}>{dates.format(new Date(row.created_at))}</time>
                {row.previous_id && (
                  <span className={soleSale ? "sr-only" : undefined}>
                    {" · "}
                    {t(($) => $.memberProfile.linkedLedger)}
                  </span>
                )}
              </ItemDescription>
              <ItemDescription className={cn("line-clamp-none break-all", soleSale && "sr-only")}>
                {t(($) => $.memberProfile.ledgerSource, {
                  id: row.source.id,
                  source: t(($) =>
                    row.source.type === "sales"
                      ? $.memberProfile.ledgerSources.sale
                      : row.source.type === "reservations"
                        ? $.memberProfile.ledgerSources.reservation
                        : row.source.type === "event_registrations"
                          ? $.memberProfile.ledgerSources.event
                          : $.memberProfile.ledgerSources.record,
                  ),
                })}
              </ItemDescription>
            </ItemContent>
            {soleSale ? (
              <span className="shrink-0 tabular-nums">
                <span aria-hidden="true">
                  {row.balance_delta === 0 && row.quantity > 0
                    ? formatDisplayNumber(row.quantity)
                    : signed(row.balance_delta)}
                </span>
                <span className="sr-only">
                  {t(($) => $.memberProfile.ledgerValues, {
                    quantity: row.quantity,
                    delta: signed(row.balance_delta),
                  })}
                </span>
              </span>
            ) : (
              <span className="basis-full text-sm tabular-nums sm:basis-auto">
                {t(($) => $.memberProfile.ledgerValues, {
                  quantity: row.quantity,
                  delta: signed(row.balance_delta),
                })}
              </span>
            )}
          </Item>
        ))}
      </ItemGroup>
      {((!available && pending) || (selected && ledger.isPending)) && <Skeleton className="h-16" />}
      {selected && ledger.isError && !pages && (
        <p className="text-sm text-muted-foreground">{t(($) => $.memberProfile.ledgerError)}</p>
      )}
      {!selected && !pending && (!available || sales.length === 0) && (
        <p className="text-sm text-muted-foreground">
          {t(($) => (available ? $.memberProfile.ledgerNoSource : $.memberProfile.readRequired))}
        </p>
      )}
      {rows?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t(($) => $.memberProfile.noRecords)}</p>
      )}
      {pages && ledger.hasNextPage && (
        <Pagination aria-label={t(($) => $.memberProfile.ledger)} className="justify-start">
          <PaginationContent>
            <PaginationItem>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground"
                isDisabled={ledger.isFetching}
                onPress={() => {
                  void ledger.fetchNextPage();
                }}
              >
                {t(($) => $.memberProfile.moreLedger)}
                <ChevronDownIcon data-icon="inline-end" />
              </Button>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </section>
  );
}
