import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CreditCardIcon, SearchIcon } from "lucide-react";
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
  CardDescription,
} from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { InputGroup, InputGroupInput, InputGroupAddon } from "@ftksaas/ui/components/input-group";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Badge } from "@ftksaas/ui/components/badge";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Separator } from "@ftksaas/ui/components/separator";
import { cn } from "@ftksaas/ui/lib/utils";
import { ReadRetryButton } from "@/components/read-retry-button";

export type FinanceTab = "movements" | "debts" | "credits";
export type FinanceFilter = "all" | "sale" | "collection" | "other";
export type FinanceAction =
  | "collect"
  | "correct"
  | "cancel"
  | "change-method"
  | "sale-refund"
  | "credit-refund"
  | "offset"
  | "adjust";
export interface FinanceRowAction {
  kind: FinanceAction;
  onPress: () => void;
}
export interface FinanceMovementRow {
  id: string;
  date: string;
  dateTime?: string;
  fullDate?: string;
  person: string;
  onOpenPerson?: () => void;
  kind: string;
  detail: string;
  amount: string;
  state?: string;
  incomingPayment?: boolean;
  cancelled?: boolean;
  actions: FinanceRowAction[];
}
export interface FinanceDebtRow {
  id: string;
  person: string;
  onOpenPerson?: () => void;
  lastSale: string | null;
  amount: string;
  actions: FinanceRowAction[];
}
export interface FinanceCreditRow {
  id: string;
  person: string;
  onOpenPerson?: () => void;
  amount: string;
  debt: string | null;
  onDebtRetry?: () => void;
  actions: FinanceRowAction[];
}
export interface FinanceSummary {
  periodLabel: string;
  sales: string | null;
  collections: string | null;
  debt: string | null;
  credit: string | null;
  debtCount: string | null;
  creditCount: string | null;
}
export function FinanceView({
  tab,
  onTab,
  summary,
  replacing = false,
  onRetry,
  movements,
  debts,
  credits,
  state,
  search,
  filter,
  method,
  onSearch,
  onFilter,
  onMethod,
  onCollect,
  counts,
  notice,
  pagination,
  nativeKinds = false,
}: {
  tab: FinanceTab;
  onTab: (value: FinanceTab) => void;
  /** Yalnız merkez görünümünde; kişi görünümünün dönem toplamı yoktur. */
  summary?: FinanceSummary;
  /** Yeni sayfa veya süzgeç okunurken eski satırlar soluk kalır. */
  replacing?: boolean;
  onRetry?: () => void;
  movements: FinanceMovementRow[];
  debts: FinanceDebtRow[];
  credits: FinanceCreditRow[];
  state: "ready" | "loading" | "error";
  search: string;
  filter: FinanceFilter;
  method: string;
  onSearch?: (value: string) => void;
  onFilter?: (value: FinanceFilter) => void;
  onMethod?: (value: string) => void;
  onCollect?: () => void;
  counts: Record<FinanceTab, string>;
  notice?: ReactNode;
  pagination?: ReactNode;
  nativeKinds?: boolean;
}) {
  const { t } = useTranslation(),
    unknown = t(($) => $.finance.unknown);
  const person = (row: { person: string; onOpenPerson?: () => void }) =>
    row.onOpenPerson ? (
      <Button
        variant="link"
        className="min-h-0 p-0 font-normal text-inherit"
        onPress={row.onOpenPerson}
      >
        {row.person}
      </Button>
    ) : (
      row.person
    );
  const actions = (items: FinanceRowAction[]) => (
    <div className="flex justify-end gap-1">
      {items.map((action) => (
        <Button
          key={action.kind}
          variant={action.kind === "collect" ? "outline" : "ghost"}
          size="sm"
          className="min-h-8 px-3 whitespace-nowrap"
          isDisabled={replacing}
          onPress={action.onPress}
        >
          {t(($) => $.finance.actions[action.kind])}
        </Button>
      ))}
    </div>
  );
  const empty = () => (
    <Empty>
      <EmptyDescription>
        {t(($) => (state === "loading" ? $.finance.loading : $.finance.empty))}
      </EmptyDescription>
    </Empty>
  );
  // Dar ekranda kayan tablonun dışında kalır; metin ve ikon kesilmez.
  const unread = state === "error" && (
    <div className="flex items-center gap-1 px-5 py-4 text-muted-foreground">
      <p>{t(($) => $.finance.unread)}</p>
      {onRetry && <ReadRetryButton onPress={onRetry} />}
    </div>
  );
  const missing = state === "loading" ? "—" : unknown;
  const stats = summary && [
    {
      label: t(($) => $.finance.periodSales, { period: summary.periodLabel }),
      value: summary.sales,
      hint: t(($) => $.financeDirectory.salesHint),
    },
    {
      label: t(($) => $.finance.periodCollections, { period: summary.periodLabel }),
      value: summary.collections,
      tone: "text-(--success)",
      hint: t(($) => $.financeDirectory.collectionsHint),
    },
    {
      label: t(($) => $.finance.openDebt),
      value: summary.debt,
      tone: "text-destructive",
      hint: t(($) => $.finance.debtHint),
    },
    {
      label: t(($) => $.finance.memberCredit),
      value: summary.credit,
      hint: t(($) => $.finance.creditHint),
    },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div
            className={cn(
              onRetry &&
                state !== "error" &&
                "flex items-center gap-1 *:data-[slot=button]:-my-1.5",
            )}
          >
            <h1 className="text-2xl leading-tight font-semibold tracking-tight">
              {t(($) => $.finance.title)}
            </h1>
            {onRetry && state !== "error" && <ReadRetryButton onPress={onRetry} />}
          </div>
          <p className="mt-1 text-sm leading-[1.5] text-muted-foreground">
            {t(($) => $.finance.description)}
          </p>
        </div>
        <Button className="rounded-lg px-4" onPress={onCollect} isDisabled={!onCollect}>
          <CreditCardIcon data-icon="inline-start" />
          {t(($) => $.finance.actions.collect)}
        </Button>
      </header>
      {stats && (
        <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
          {stats.map((stat) => (
            <article key={stat.label} className="min-w-0">
              <Card className="grid h-full min-h-[95px] content-start gap-0.5 px-4 py-3">
                <CardDescription className="text-xs leading-[1.5]">{stat.label}</CardDescription>
                <dl>
                  <dt className="sr-only">{stat.label}</dt>
                  <dd className="text-[1.375rem]/[1.3] font-semibold wrap-anywhere tabular-nums">
                    <span className={stat.value ? stat.tone : undefined}>
                      {stat.value ?? missing}
                    </span>
                  </dd>
                </dl>
                <p className="text-xs leading-[1.5] text-muted-foreground">{stat.hint}</p>
              </Card>
            </article>
          ))}
        </div>
      )}
      {notice}
      <Card className="min-w-0 gap-0 py-0" aria-busy={state === "loading"}>
        <Tabs
          selectedKey={tab}
          onSelectionChange={(key) => onTab(key as FinanceTab)}
          className="min-w-0 gap-0"
        >
          <CardHeader className="overflow-x-auto pt-4 pb-3">
            <TabsList
              variant="segmented"
              aria-label={t(($) => $.finance.sections)}
              className="max-w-full justify-start rounded-lg"
            >
              <TabsTrigger id="movements">{t(($) => $.finance.movements)}</TabsTrigger>
              <TabsTrigger id="debts" className="max-[480px]:shrink! max-[480px]:whitespace-normal">
                {t(($) => $.finance.openDebts)}
                {summary && (
                  <Badge
                    variant="secondary"
                    className="h-[18px] min-w-5 justify-center px-1.5 text-[0.6875rem]"
                  >
                    {summary.debtCount ?? (state === "loading" ? "—" : "?")}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger id="credits">
                {t(($) => $.finance.credits)}
                {summary && (
                  <Badge
                    variant="secondary"
                    className="h-[18px] min-w-5 justify-center px-1.5 text-[0.6875rem]"
                  >
                    {summary.creditCount ?? (state === "loading" ? "—" : "?")}
                  </Badge>
                )}
              </TabsTrigger>
            </TabsList>
          </CardHeader>
          <Separator />
          {tab === "movements" && onSearch && (
            <search
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3"
              aria-label={t(($) => $.finance.filters)}
            >
              <InputGroup className="h-8 w-full rounded-lg border border-border bg-background shadow-xs min-[761px]:w-56">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput
                  name="financeSearch"
                  value={search}
                  aria-label={t(($) => $.finance.search)}
                  placeholder={t(($) => $.finance.search)}
                  onChange={(event) => onSearch(event.target.value)}
                />
              </InputGroup>
              <ToggleGroup
                variant="segmented"
                size="segmented"
                spacing={0.5}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={new Set([filter])}
                className="max-w-full min-w-0 max-[600px]:w-full"
                aria-label={t(($) => $.finance.operationKind)}
                onSelectionChange={(keys) => onFilter?.(String([...keys][0]) as FinanceFilter)}
              >
                <ToggleGroupItem id="all" className="max-[600px]:grow max-[600px]:px-1.5">
                  {t(($) => $.finance.all)}
                </ToggleGroupItem>
                <ToggleGroupItem id="sale" className="max-[600px]:grow max-[600px]:px-1.5">
                  {t(($) => $.finance.sale)}
                </ToggleGroupItem>
                <ToggleGroupItem id="collection" className="max-[600px]:grow max-[600px]:px-1.5">
                  {t(($) => $.finance.collection)}
                </ToggleGroupItem>
                <ToggleGroupItem
                  id="other"
                  className="max-[600px]:min-w-0 max-[600px]:shrink max-[600px]:basis-[36%] max-[600px]:px-1.5 max-[600px]:text-center max-[600px]:leading-none max-[600px]:whitespace-normal"
                >
                  {t(($) => $.finance.other)}
                </ToggleGroupItem>
              </ToggleGroup>
              <NativeSelect
                size="md"
                className="w-36 [&_select]:rounded-lg [&_select]:border-border"
                name="methodFilter"
                value={method}
                aria-label={t(($) => $.finance.method)}
                onChange={(event) => onMethod?.(event.target.value)}
              >
                <NativeSelectOption value="">{t(($) => $.finance.allMethods)}</NativeSelectOption>
                <NativeSelectOption value="cash">{t(($) => $.finance.cash)}</NativeSelectOption>
                <NativeSelectOption value="card_pos">{t(($) => $.finance.card)}</NativeSelectOption>
                <NativeSelectOption value="bank_transfer">
                  {t(($) => $.finance.bank)}
                </NativeSelectOption>
              </NativeSelect>
            </search>
          )}
          <TabsContent id="movements" className="min-w-0">
            {unread}
            <CardContent className="min-w-0 pb-1" hidden={state === "error"}>
              <Table
                aria-label={t(($) => $.finance.movements)}
                scrollRegionLabel={t(($) => $.finance.movements)}
                className={cn(
                  "min-w-[34rem] max-[600px]:[&_tbody_tr]:h-[67px] max-[600px]:[&_td]:whitespace-normal min-[1100px]:table-fixed",
                  replacing && "opacity-60",
                )}
              >
                <TableHeader>
                  <TableHead className="min-[1100px]:w-[8%]">{t(($) => $.finance.date)}</TableHead>
                  <TableHead isRowHeader className="min-[1100px]:w-[16%]">
                    {t(($) => $.finance.member)}
                  </TableHead>
                  <TableHead className="min-[1100px]:w-[13%]">
                    {t(($) => $.finance.operation)}
                  </TableHead>
                  <TableHead className="min-[1100px]:w-[33%]">
                    {t(($) => $.finance.methodDetail)}
                  </TableHead>
                  <TableHead className="text-right min-[1100px]:w-[9%]">
                    {t(($) => $.finance.amount)}
                  </TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.finance.rowActions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody items={state === "ready" ? movements : []} renderEmptyState={empty}>
                  {(row) => (
                    <TableRow id={row.id}>
                      <TableCell className="tabular-nums">
                        {row.dateTime ? (
                          <time dateTime={row.dateTime} title={row.fullDate}>
                            {row.date}
                          </time>
                        ) : (
                          row.date
                        )}
                      </TableCell>
                      <TableCell>{person(row)}</TableCell>
                      <TableCell>
                        {row.kind}
                        {row.state && (
                          <Badge variant="outline" className="ms-2">
                            {row.state}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{row.detail}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span
                          className={
                            row.cancelled
                              ? "text-muted-foreground line-through"
                              : row.incomingPayment
                                ? "text-(--success)"
                                : undefined
                          }
                        >
                          {row.amount}
                        </span>
                      </TableCell>
                      <TableCell className="max-[600px]:align-top max-[600px]:pt-2">
                        {actions(row.actions)}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 text-[0.8125rem] text-muted-foreground [&>nav]:mr-0 [&>nav]:w-auto">
              <span>{counts.movements}</span>
              <span>{t(($) => $.finance.historyNote)}</span>
              {pagination}
            </CardFooter>
          </TabsContent>
          <TabsContent id="debts" className="min-w-0">
            {unread}
            <CardContent className="min-w-0 pt-2 pb-1" hidden={state === "error"}>
              <Table
                aria-label={t(($) => $.finance.openDebts)}
                scrollRegionLabel={t(($) => $.finance.openDebts)}
                className={cn("min-w-136", replacing && "opacity-60")}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.finance.member)}</TableHead>
                  {nativeKinds && <TableHead>{t(($) => $.financeDirectory.sourceSale)}</TableHead>}
                  <TableHead className="text-right">{t(($) => $.finance.openDebt)}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.finance.rowActions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody items={state === "ready" ? debts : []} renderEmptyState={empty}>
                  {(row) => (
                    <TableRow id={row.id}>
                      <TableCell>{person(row)}</TableCell>
                      {nativeKinds && (
                        <TableCell className="text-muted-foreground">
                          {row.lastSale ?? unknown}
                        </TableCell>
                      )}
                      <TableCell className="text-right font-medium tabular-nums text-destructive">
                        {row.amount}
                      </TableCell>
                      {/* Uzun "Üye alacağını kullan" düğmesi dar ekranda hücreyi doldurur; odaklanan
                          hücreye düğmelerin dışında en az 24 piksellik dokunma alanı kalır. */}
                      <TableCell
                        className={
                          row.actions.some(({ kind }) => kind === "offset")
                            ? "max-[600px]:pl-6"
                            : undefined
                        }
                      >
                        {actions(row.actions)}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 text-[0.8125rem] text-muted-foreground [&>nav]:mr-0 [&>nav]:w-auto">
              <span>{counts.debts}</span>
              {pagination}
            </CardFooter>
          </TabsContent>
          <TabsContent id="credits" className="min-w-0">
            {unread}
            <CardContent className="min-w-0 pt-2 pb-1" hidden={state === "error"}>
              <Table
                aria-label={t(($) => $.finance.credits)}
                scrollRegionLabel={t(($) => $.finance.credits)}
                className={cn("min-w-136", replacing && "opacity-60")}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.finance.member)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.finance.credit)}</TableHead>
                  <TableHead>{t(($) => $.finance.openDebt)}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.finance.rowActions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody items={state === "ready" ? credits : []} renderEmptyState={empty}>
                  {(row) => (
                    <TableRow id={row.id}>
                      <TableCell>{person(row)}</TableCell>
                      <TableCell className="text-right tabular-nums text-(--success)">
                        {row.amount}
                      </TableCell>
                      <TableCell>
                        <span className="flex items-center gap-1">
                          {row.debt ?? (row.onDebtRetry ? unknown : "—")}
                          {row.onDebtRetry && <ReadRetryButton onPress={row.onDebtRetry} />}
                        </span>
                      </TableCell>
                      <TableCell>{actions(row.actions)}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 text-[0.8125rem] text-muted-foreground [&>nav]:mr-0 [&>nav]:w-auto">
              <span>{counts.credits}</span>
              <span>{t(($) => $.finance.creditNote)}</span>
              {pagination}
            </CardFooter>
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
