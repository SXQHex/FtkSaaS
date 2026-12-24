import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PlusIcon, SearchIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { InputGroup, InputGroupInput, InputGroupAddon } from "@ftksaas/ui/components/input-group";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Switch } from "@ftksaas/ui/components/switch";
import { Badge } from "@ftksaas/ui/components/badge";

export type ProductFilter = "all" | "on" | "off" | "archived";
export interface ProductRow {
  id: string;
  name: string;
  kind: string;
  scope: string;
  usage: string[];
  allowance: string;
  conditions: string;
  price: string;
  unitPrice: string | null;
  activeRights: number | null;
  salesState: ProductFilter | null;
  versionNumber: number | null;
  hasDraft: boolean;
}
export interface ProductSummary {
  onSale: number | null;
  live: number | null;
  recentSales: string | null;
  recentRevenue: string | null;
  activeHolders: string | null;
}

// Presentation only: readers provide scoped facts, totals and permitted actions.
export function ProductsView({
  rows,
  summary,
  state,
  search,
  filter,
  filtersAvailable = false,
  catalogOnly = false,
  count,
  notice,
  onSearch,
  onFilter,
  onSelect,
  onSaleChange,
  onAdd,
  pagination,
}: {
  rows: ProductRow[];
  summary: ProductSummary;
  state: "ready" | "loading" | "error";
  search: string;
  filter: ProductFilter;
  filtersAvailable?: boolean;
  /** Price catalog for a reader who does not manage packages: no totals, filters or sale state. */
  catalogOnly?: boolean;
  count: string;
  notice?: ReactNode;
  onSearch?: (value: string) => void;
  onFilter?: (value: ProductFilter) => void;
  onSelect?: (id: string) => void;
  onSaleChange?: (id: string, onSale: boolean) => void;
  onAdd?: () => void;
  pagination?: ReactNode;
}) {
  const { t } = useTranslation();
  const unknown = t(($) => $.products.unknown);
  const stats = [
    {
      label: t(($) => $.products.onSale),
      value: summary.onSale?.toLocaleString("tr-TR"),
      total: summary.live?.toLocaleString("tr-TR"),
      hint: t(($) => $.products.packageUnit),
    },
    {
      label: t(($) => $.products.recentSales),
      value: summary.recentSales,
      hint: t(($) => $.products.soldUnit),
    },
    {
      label: t(($) => $.products.recentRevenue),
      value: summary.recentRevenue,
      hint: t(($) => $.products.netAmount),
    },
    {
      label: t(($) => $.products.activeHolders),
      value: summary.activeHolders,
      hint: t(($) => $.products.memberUnit),
    },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-tight">
            {t(($) => $.products.title)}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t(($) => $.products.description)}</p>
        </div>
        {!catalogOnly && (
          <Button className="px-4" onPress={onAdd} isDisabled={!onAdd}>
            <PlusIcon data-icon="inline-start" />
            {t(($) => $.products.add)}
          </Button>
        )}
      </header>
      {!catalogOnly && (
        <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
          {stats.map((stat) => (
            <article key={stat.label} className="min-w-0">
              <Card className="grid min-h-[95px] h-full gap-0.5 px-4 py-3">
                <p className="text-xs text-muted-foreground">{stat.label}</p>
                <div className="text-[1.375rem]/[1.3] font-semibold wrap-anywhere tabular-nums">
                  {stat.value ?? unknown}
                  {stat.total && (
                    <small className="ms-1 text-sm font-normal text-muted-foreground">
                      / {stat.total}
                    </small>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{stat.hint}</p>
              </Card>
            </article>
          ))}
        </div>
      )}
      {notice}
      <Card className="min-w-0 gap-0 pt-3" aria-busy={state === "loading"}>
        <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
          <InputGroup className="h-8 w-full rounded-lg border border-border bg-background shadow-xs min-[560px]:max-w-56">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              name="productSearch"
              aria-label={t(($) => $.products.search)}
              placeholder={t(($) => $.products.search)}
              value={search}
              disabled={!onSearch}
              onChange={(event) => onSearch?.(event.target.value)}
              autoComplete="off"
            />
          </InputGroup>
          {!catalogOnly && (
            <ToggleGroup
              variant="segmented"
              size="segmented"
              spacing={0.5}
              selectionMode="single"
              disallowEmptySelection
              className="max-w-full flex-wrap [&_[data-slot=toggle-group-item]]:px-3"
              aria-label={t(($) => $.products.status)}
              selectedKeys={new Set([filter])}
              onSelectionChange={(keys) => onFilter?.(String([...keys][0]) as ProductFilter)}
            >
              <ToggleGroupItem id="all">{t(($) => $.products.all)}</ToggleGroupItem>
              <ToggleGroupItem id="on" isDisabled={!filtersAvailable}>
                {t(($) => $.products.onSale)}
              </ToggleGroupItem>
              <ToggleGroupItem id="off" isDisabled={!filtersAvailable}>
                {t(($) => $.products.offSale)}
              </ToggleGroupItem>
              <ToggleGroupItem id="archived" isDisabled={!filtersAvailable}>
                {t(($) => $.products.archived)}
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </CardHeader>
        <CardContent className="min-w-0 pb-1">
          <Table
            aria-label={t(($) => $.products.title)}
            aria-busy={state === "loading"}
            className="min-w-[34rem] table-fixed [&_td]:px-0 [&_td]:whitespace-normal [&_th]:px-0 [&_td+td]:ps-3 [&_th+th]:ps-3 [&_th:last-child]:text-left [&_td:last-child]:text-left min-[901px]:[&_tbody_tr]:h-16"
            onRowAction={onSelect && ((key) => onSelect(String(key)))}
          >
            <TableHeader>
              <TableHead isRowHeader className="w-[20%]">
                {t(($) => $.products.package)}
              </TableHead>
              <TableHead className="w-[17%]">{t(($) => $.products.scope)}</TableHead>
              <TableHead className="w-[29%]">{t(($) => $.products.validity)}</TableHead>
              <TableHead className="w-[14%] text-right">{t(($) => $.products.price)}</TableHead>
              {!catalogOnly && (
                <TableHead className="w-[10%] whitespace-normal text-right">
                  {t(($) => $.products.activeRights)}
                </TableHead>
              )}
              {!catalogOnly && <TableHead>{t(($) => $.products.onSale)}</TableHead>}
            </TableHeader>
            <TableBody
              items={state === "ready" ? rows : []}
              renderEmptyState={() => (
                <Empty>
                  <EmptyDescription>
                    {t(($) =>
                      state === "loading"
                        ? $.products.loading
                        : state === "error"
                          ? $.products.readError
                          : $.products.empty,
                    )}
                  </EmptyDescription>
                </Empty>
              )}
            >
              {(row) => (
                <TableRow id={row.id} textValue={row.name}>
                  <TableCell>
                    <span>{row.name}</span>
                    <p className="text-xs text-muted-foreground">
                      {row.kind}
                      {row.versionNumber !== null &&
                        ` · ${t(($) => $.products.versionLabel, { version: row.versionNumber })}`}
                      {row.salesState === "archived" && ` · ${t(($) => $.products.inArchive)}`}
                      {row.hasDraft && ` · ${t(($) => $.products.draftBadge)}`}
                    </p>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1" title={row.scope}>
                      {row.usage.map((label) => (
                        <Badge key={label} variant="secondary" className="h-5 text-[0.6875rem]">
                          {label}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {row.allowance}
                    <p className="text-xs text-muted-foreground">{row.conditions}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.price}
                    {row.unitPrice && (
                      <p className="text-xs text-muted-foreground">
                        {t(($) => $.products.perLesson, { price: row.unitPrice })}
                      </p>
                    )}
                  </TableCell>
                  {!catalogOnly && (
                    <TableCell className="text-right tabular-nums">
                      {row.activeRights === 0 ? (
                        <span className="text-muted-foreground">{row.activeRights}</span>
                      ) : (
                        (row.activeRights?.toLocaleString("tr-TR") ?? unknown)
                      )}
                    </TableCell>
                  )}
                  {!catalogOnly && (
                    <TableCell>
                      {row.salesState === "archived" ? (
                        <Badge variant="secondary">{t(($) => $.products.archived)}</Badge>
                      ) : row.salesState === null ? (
                        unknown
                      ) : (
                        <Switch
                          size="lg"
                          aria-label={t(($) => $.products.rowSaleState, { name: row.name })}
                          isSelected={row.salesState === "on"}
                          isDisabled={!onSaleChange}
                          onChange={(onSale) => onSaleChange?.(row.id, onSale)}
                        />
                      )}
                    </TableCell>
                  )}
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 px-5 text-[0.8125rem] text-muted-foreground [.border-t]:pt-2.5">
          <span>{count}</span>
          {!catalogOnly && <span>{t(($) => $.products.saleNote)}</span>}
          {pagination}
        </CardFooter>
      </Card>
    </div>
  );
}
