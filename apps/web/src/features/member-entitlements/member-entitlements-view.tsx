import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Progress, ProgressLabel } from "@ftksaas/ui/components/progress";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Badge } from "@ftksaas/ui/components/badge";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
export type MemberLedgerRead<Row> = Row[] | "loading" | "choose" | "unread";
export interface MemberPackageSummary {
  id: string;
  name: string;
  validity: string;
  state: string;
  counts?: { available: number; reserved: number; consumed: number };
  usage?: { consumed: number; total: number };
  note?: string;
}
export interface MemberRightMovement {
  id: string;
  date: string;
  title: string;
  quantity: string;
}
export interface MemberPaymentMovement {
  id: string;
  date: string;
  title: string;
  amount: string;
}

const formatCount = new Intl.NumberFormat("tr-TR");

function packageDistribution(counts: MemberPackageSummary["counts"], total: number) {
  if (!counts || total <= 0) return;
  const { available, reserved, consumed } = counts;
  if (Math.min(available, reserved, consumed) < 0 || available + reserved + consumed !== total)
    return;

  const consumedEnd = `${(consumed / total) * 100}%`;
  const reservedEnd = `${((consumed + reserved) / total) * 100}%`;
  return `linear-gradient(to right, var(--border) 0 ${consumedEnd}, color-mix(in oklab, var(--primary) 45%, var(--muted)) ${consumedEnd} ${reservedEnd}, var(--primary) ${reservedEnd} 100%)`;
}

export function MemberEntitlementsView({
  packages,
  packagesLoading,
  selected,
  onSelect,
  movements,
  movementPagination,
  payments,
  paymentPagination,
  paymentControl,
  balance,
  previous,
  notice,
  retry,
}: {
  packages: MemberPackageSummary[] | null;
  packagesLoading: boolean;
  selected: string;
  onSelect: (id: string) => void;
  movements: MemberLedgerRead<MemberRightMovement>;
  movementPagination?: ReactNode;
  payments: MemberLedgerRead<MemberPaymentMovement>;
  paymentPagination?: ReactNode;
  paymentControl?: ReactNode;
  balance: ReactNode;
  previous: { id: string; name: string; validity: string; state: string }[] | null;
  notice?: ReactNode;
  retry: ReactNode;
}) {
  const { t } = useTranslation();
  const source = packages?.find((row) => row.id === selected);
  const counts = source?.counts;
  const distribution = packageDistribution(counts, source?.usage?.total ?? 0);
  return (
    <div className="@container mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 pt-6 pb-4">
      <header>
        <h1 className="text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">
          {t(($) => $.memberEntitlements.title)}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(($) => $.memberEntitlements.description)}
        </p>
      </header>
      {notice}
      {packages && packages.length > 1 && (
        <NativeSelect
          className="w-full @md:w-80"
          aria-label={t(($) => $.memberEntitlements.choosePackage)}
          value={selected}
          onChange={(event) => onSelect(event.target.value)}
        >
          <NativeSelectOption value="">
            {t(($) => $.memberEntitlements.choosePackage)}
          </NativeSelectOption>
          {packages.map((row) => (
            <NativeSelectOption key={row.id} value={row.id}>
              {row.name} · {row.validity}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      {packagesLoading ? (
        <Card className="min-w-0">
          <CardContent>
            <MemberReadSkeleton label={t(($) => $.memberEntitlements.loading)} />
          </CardContent>
        </Card>
      ) : (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>
                {source?.name ??
                  t(($) =>
                    packages?.length === 0
                      ? $.memberEntitlements.emptyPackages
                      : packages && packages.length > 1
                        ? $.memberEntitlements.choosePackage
                        : $.memberEntitlements.packageUnread,
                  )}
              </h2>
            </CardTitle>
            {source && (
              <CardDescription>
                {source.validity} · <Badge variant="outline">{source.state}</Badge>
              </CardDescription>
            )}
          </CardHeader>
          <CardContent>
            {counts && (
              <div className="grid grid-cols-1 gap-3 @lg:grid-cols-3">
                {(["available", "reserved", "consumed"] as const).map((key) => (
                  <Card key={key} className="gap-0.5 py-3">
                    <CardHeader className="px-4 [&_[data-slot=card-description]]:text-xs">
                      <CardDescription>
                        {t(($) => $.memberEntitlements.metrics[key])}
                      </CardDescription>
                      <CardTitle className="text-[1.375rem] leading-[1.3] tabular-nums">
                        <span>{formatCount.format(counts[key])}</span>
                        {key === "available" && source?.usage && (
                          <small className="text-sm font-normal text-muted-foreground">
                            {" / "}
                            {formatCount.format(source.usage.total)}
                          </small>
                        )}
                      </CardTitle>
                      <CardDescription>
                        {t(($) => $.memberEntitlements.metricHints[key])}
                      </CardDescription>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            )}
            {source?.usage && (
              <Progress
                className={
                  distribution
                    ? "mt-4 [&_[data-slot=progress-indicator]]:hidden [&_[data-slot=progress-track]]:bg-[image:var(--package-distribution)]"
                    : "mt-4"
                }
                style={
                  distribution
                    ? ({ "--package-distribution": distribution } as CSSProperties)
                    : undefined
                }
                value={Math.min(source.usage.consumed, source.usage.total)}
                maxValue={source.usage.total}
              >
                <ProgressLabel>
                  {t(($) => $.memberEntitlements.usageValue, source.usage)}
                </ProgressLabel>
              </Progress>
            )}
            {source?.note && <p className="mt-3 text-sm text-muted-foreground">{source.note}</p>}
          </CardContent>
        </Card>
      )}
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>
            <h2>{t(($) => $.memberEntitlements.movements)}</h2>
          </CardTitle>
          <CardDescription>{t(($) => $.memberEntitlements.balanceChange)}</CardDescription>
        </CardHeader>
        <CardContent>
          {movements === "loading" ? (
            <MemberReadSkeleton label={t(($) => $.memberEntitlements.loading)} />
          ) : typeof movements === "string" ? (
            <p className="text-sm text-muted-foreground">
              {movements === "choose"
                ? t(($) => $.memberEntitlements.movementsChoose)
                : t(($) => $.memberEntitlements.movementsUnread)}
            </p>
          ) : movements.length === 0 ? (
            <Empty>
              <EmptyDescription>{t(($) => $.memberEntitlements.emptyMovements)}</EmptyDescription>
            </Empty>
          ) : (
            <ItemGroup className="gap-0 divide-y">
              {movements.map((row) => (
                <Item
                  role="listitem"
                  key={row.id}
                  className="flex-nowrap rounded-none border-0 px-0"
                >
                  <ItemContent className="min-w-0">
                    <ItemTitle>{row.title}</ItemTitle>
                    <ItemDescription>{row.date}</ItemDescription>
                  </ItemContent>
                  <span className="tabular-nums">{row.quantity}</span>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
        {movementPagination && <CardFooter>{movementPagination}</CardFooter>}
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>
            <h2>{t(($) => $.memberEntitlements.payments)}</h2>
          </CardTitle>
          <CardDescription>{t(($) => $.memberEntitlements.paymentsHint)}</CardDescription>
        </CardHeader>
        <CardContent className="min-w-0 [&_[data-slot=table-container]]:max-h-[min(65dvh,36rem)]">
          {paymentControl}
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
            <span>{t(($) => $.memberEntitlements.balance)}</span>
            <div className="min-w-0 font-semibold wrap-anywhere tabular-nums sm:text-end">
              {balance}
            </div>
          </div>
          {payments === "loading" ? (
            <MemberReadSkeleton label={t(($) => $.memberEntitlements.paymentsLoading)} />
          ) : typeof payments === "string" ? (
            <p className="text-sm text-muted-foreground">
              {payments === "choose"
                ? t(($) => $.memberEntitlements.paymentsChoose)
                : t(($) => $.memberEntitlements.paymentsUnread)}
            </p>
          ) : (
            <Table
              aria-label={t(($) => $.memberEntitlements.payments)}
              scrollRegionLabel={t(($) => $.memberEntitlements.paymentTableScroll)}
              className="min-w-[18rem] sm:min-w-[28rem]"
            >
              <TableHeader className="sticky top-0 z-20 bg-card">
                <TableHead
                  isRowHeader
                  className="sticky start-0 z-30 bg-card pl-0 text-xs font-normal text-muted-foreground"
                >
                  {t(($) => $.memberEntitlements.date)}
                </TableHead>
                <TableHead className="text-xs font-normal text-muted-foreground">
                  {t(($) => $.memberEntitlements.operation)}
                </TableHead>
                <TableHead className="text-end text-xs font-normal text-muted-foreground">
                  {t(($) => $.memberEntitlements.amount)}
                </TableHead>
              </TableHeader>
              <TableBody
                renderEmptyState={() => (
                  <Empty>
                    <EmptyDescription>
                      {t(($) => $.memberEntitlements.emptyPayments)}
                    </EmptyDescription>
                  </Empty>
                )}
              >
                {payments.map((row) => (
                  <TableRow key={row.id} id={row.id}>
                    <TableCell className="sticky start-0 z-10 bg-card py-3 pl-0 whitespace-nowrap tabular-nums">
                      {row.date}
                    </TableCell>
                    <TableCell>{row.title}</TableCell>
                    <TableCell className="py-3 text-end whitespace-nowrap tabular-nums">
                      {row.amount}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {paymentPagination && <CardFooter>{paymentPagination}</CardFooter>}
      </Card>
      {previous !== null && previous.length > 0 && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>
              <h2>{t(($) => $.memberEntitlements.previousPackages)}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ItemGroup className="gap-0 divide-y">
              {previous.map((row) => (
                <Item role="listitem" key={row.id} className="rounded-none border-0 px-0">
                  <ItemContent>
                    <ItemTitle>{row.name}</ItemTitle>
                    <ItemDescription>{row.validity}</ItemDescription>
                  </ItemContent>
                  <Badge variant="outline">{row.state}</Badge>
                </Item>
              ))}
            </ItemGroup>
          </CardContent>
        </Card>
      )}
      {retry}
    </div>
  );
}
