import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { WalletIcon } from "lucide-react";
import {
  Card,
  CardHeader,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Button } from "@ftksaas/ui/components/button";
import { earningsName } from "./earnings-presentation";
import { Badge } from "@ftksaas/ui/components/badge";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
export type EarningsTab = "instructors" | "lines" | "payments";
export interface EarningsInstructorRow {
  id: string;
  name: string;
  shortName: string;
  model?: string;
  agreement: string;
  agreementIds: string[];
  agreementDetail: string;
  sessions: string;
  earned: string;
  paid: string;
  balances: { currency: string; remaining?: string; excess?: string; advance?: string }[];
}
export interface EarningsLineRow {
  id: string;
  date: string;
  shortDate: string;
  session: string;
  instructor: string;
  basis: string;
  calculation: string;
  version: number | null;
  detail: string;
  variant: "secondary" | "outline" | "success";
  amount: string;
  paid: string;
  remaining: string;
  state: string;
}
export interface EarningsPaymentRow {
  id: string;
  date: string;
  shortDate: string;
  instructor: string;
  operation: string;
  amount: string;
  note: string;
  details?: string[];
  method: string;
  reference?: string | null;
  current?: string;
  canCorrect: boolean;
}
export function EarningsView({
  tab,
  onTab,
  instructor,
  onInstructor,
  instructors,
  period,
  periods,
  onPeriod,
  summary,
  people,
  lines,
  payments,
  onPay,
  onAgreement,
  agreementStatus,
  onCorrect,
  notice,
  pagination,
  count,
  locked = false,
}: {
  tab: EarningsTab;
  onTab: (value: EarningsTab) => void;
  instructor: string;
  onInstructor: (value: string) => void;
  instructors: { id: string; name: string }[];
  period: string;
  periods: { id: string; label: string }[];
  onPeriod: (value: string) => void;
  summary?: Record<"earned" | "paid" | "remaining" | "overpaid", string> & {
    count: number;
    hasDebt: boolean;
    hasExcess: boolean;
  };
  people: EarningsInstructorRow[] | null;
  lines: EarningsLineRow[] | null;
  payments: EarningsPaymentRow[] | null;
  onPay: (personId?: string) => void;
  onAgreement: (personId: string) => void;
  agreementStatus: (row: EarningsInstructorRow) => ReactNode;
  onCorrect: (id: string) => void;
  notice?: ReactNode;
  pagination?: ReactNode;
  count?: string;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const empty = (rows: unknown[] | null) => (
    <Empty>
      <EmptyDescription>
        {rows === null ? t(($) => $.earnings.unread) : t(($) => $.earnings.emptyTabs[tab])}
      </EmptyDescription>
    </Empty>
  );
  const tableClass = "min-w-[34rem] leading-normal [&_th]:leading-normal [&_td]:whitespace-normal";
  const hints = {
    earned: t(($) => $.earnings.metricHints.earned, { count: summary?.count ?? 0 }),
    paid: t(($) => $.earnings.metricHints.paid),
    remaining: summary?.hasDebt
      ? t(($) => $.earnings.metricHints.remaining)
      : t(($) => $.earnings.noDebt),
    overpaid: summary?.hasExcess
      ? t(($) => $.earnings.metricHints.overpaid)
      : t(($) => $.earnings.noOverpaid),
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => $.earnings.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.earnings.description)}
          </p>
        </div>
        <Button
          className="rounded-lg has-data-[icon=inline-start]:pl-4"
          onPress={() => onPay()}
          isDisabled={locked}
        >
          <WalletIcon data-icon="inline-start" />
          {t(($) => $.earnings.pay)}
        </Button>
      </header>
      <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
        {(["earned", "paid", "remaining", "overpaid"] as const).map((key) => (
          <Card key={key} className="grid min-w-0 gap-0.5 px-4 py-3">
            <CardDescription className="text-xs leading-normal">
              {t(($) => $.earnings.metrics[key])}
            </CardDescription>
            <b className="text-[1.375rem]/[1.3] font-semibold wrap-anywhere tabular-nums">
              <span
                className={key === "remaining" && summary?.hasDebt ? "text-destructive" : undefined}
              >
                {summary?.[key] ?? "—"}
              </span>
            </b>
            <p className="text-xs leading-normal text-muted-foreground">
              {summary ? hints[key] : "—"}
            </p>
          </Card>
        ))}
      </div>
      {notice}
      <Card className="min-w-0 gap-0 py-0">
        <Tabs
          className="min-w-0 gap-0"
          selectedKey={tab}
          onSelectionChange={(key) => {
            if (!locked && (key === "instructors" || key === "lines" || key === "payments"))
              onTab(key);
          }}
        >
          <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <TabsList
              variant="segmented"
              className="max-w-full justify-start rounded-lg max-[360px]:[&>button]:px-2"
              aria-label={t(($) => $.earnings.tabsLabel)}
            >
              {(["instructors", "lines", "payments"] as const).map((key) => (
                <TabsTrigger key={key} id={key} className="transition-colors" isDisabled={locked}>
                  {t(($) => $.earnings.tabs[key])}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="ml-auto flex min-w-0 flex-wrap gap-2">
              <NativeSelect
                aria-label={t(($) => $.earnings.instructor)}
                value={instructor}
                onChange={(event) => onInstructor(event.target.value)}
                disabled={locked}
                size="md"
                className="w-42 [&>select]:border-(--control-outline-border) [&>select]:rounded-lg [&>select]:pl-3"
              >
                <NativeSelectOption value="">
                  {t(($) => $.earnings.allInstructors)}
                </NativeSelectOption>
                {instructors.map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {earningsName(row.name)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <ToggleGroup
                variant="segmented"
                size="segmented"
                spacing={0.5}
                aria-label={t(($) => $.earnings.period)}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[period]}
                onSelectionChange={(keys) => {
                  const key = [...keys][0];
                  if (typeof key === "string") onPeriod(key);
                }}
                isDisabled={locked}
              >
                {periods.map((row) => (
                  <ToggleGroupItem key={row.id} id={row.id} aria-label={row.label}>
                    {row.label.split(" ")[0]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </CardHeader>
          <CardContent className="min-w-0 px-0 pb-1 [&_[data-slot=table-container]]:px-5">
            <TabsContent id="instructors">
              <Table
                scrollRegionLabel={t(($) => $.earnings.tabs.instructors)}
                aria-label={t(($) => $.earnings.tabs.instructors)}
                className={tableClass}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.earnings.instructor)}</TableHead>
                  <TableHead>{t(($) => $.earnings.agreement)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.earnings.sessions)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.earnings.title)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.earnings.metrics.paid)}</TableHead>
                  <TableHead className="text-right">
                    {t(($) => $.earnings.metrics.remaining)}
                  </TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.earnings.actions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody renderEmptyState={() => empty(people)}>
                  {(people ?? []).map((row) => (
                    <TableRow key={row.id} id={row.id} textValue={row.name}>
                      <TableCell>
                        <span className="grid leading-[1.3]">
                          <span>{row.name}</span>
                          <small className="text-xs leading-[1.3] text-muted-foreground">
                            {row.shortName}
                          </small>
                        </span>
                      </TableCell>
                      <TableCell
                        focusMode="child"
                        className="py-[7.5px] tabular-nums min-[1100px]:w-[31%] max-[600px]:min-w-[6.25rem]"
                      >
                        <Button
                          variant="link"
                          aria-label={row.model ? row.model + " · " + row.agreement : row.agreement}
                          className="min-h-6 justify-start border-0 p-0 pt-[3px] leading-normal text-left font-normal text-inherit"
                          onPress={() => onAgreement(row.id)}
                          isDisabled={locked}
                        >
                          {row.model ?? row.agreement}
                        </Button>
                        {row.agreementIds.length ? (
                          agreementStatus(row)
                        ) : (
                          <p className="text-xs leading-normal text-muted-foreground">
                            {row.agreementDetail}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.sessions}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.earned}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.paid}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.balances.length
                          ? row.balances.map((item) => (
                              <div key={item.currency}>
                                {item.remaining && (
                                  <b className="font-medium text-destructive">{item.remaining}</b>
                                )}
                                {item.excess && <Badge variant="secondary">{item.excess}</Badge>}
                                {item.advance && <div>{item.advance}</div>}
                                {!item.remaining && !item.excess && !item.advance && (
                                  <span className="text-muted-foreground">-</span>
                                )}
                              </div>
                            ))
                          : "—"}
                      </TableCell>
                      <TableCell focusMode="child">
                        <Button
                          size="sm"
                          variant="outline-subtle"
                          className="rounded-lg whitespace-nowrap"
                          isDisabled={locked}
                          onPress={() => onPay(row.id)}
                        >
                          {t(($) => $.earnings.pay)}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TabsContent>
            <TabsContent id="lines" className="pb-6">
              <Table
                scrollRegionLabel={t(($) => $.earnings.tabs.lines)}
                aria-label={t(($) => $.earnings.tabs.lines)}
                className={tableClass}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.earnings.date)}</TableHead>
                  <TableHead>{t(($) => $.earnings.session)}</TableHead>
                  <TableHead>{t(($) => $.earnings.instructor)}</TableHead>
                  <TableHead>{t(($) => $.earnings.basis)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.earnings.amount)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.earnings.metrics.paid)}</TableHead>
                  <TableHead className="text-right">
                    {t(($) => $.earnings.metrics.remaining)}
                  </TableHead>
                  <TableHead className="last:pr-3 last:text-left">
                    {t(($) => $.earnings.state)}
                  </TableHead>
                </TableHeader>
                <TableBody renderEmptyState={() => empty(lines)}>
                  {(lines ?? []).map((row) => (
                    <TableRow key={row.id} id={row.id} textValue={`${row.date} ${row.session}`}>
                      <TableCell className="tabular-nums">
                        <span title={row.date}>{row.shortDate}</span>
                      </TableCell>
                      <TableCell>
                        <span className="grid leading-[1.3]">
                          <span>{row.session}</span>
                          {row.detail && (
                            <small className="text-xs leading-[1.3] text-muted-foreground">
                              {row.detail}
                            </small>
                          )}
                        </span>
                      </TableCell>
                      <TableCell>{row.instructor}</TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        <span className="block max-w-72 whitespace-normal" title={row.basis}>
                          {row.calculation}
                        </span>
                        {row.version !== null && (
                          <span className="block text-xs leading-normal">v{row.version}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.amount}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.paid}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.remaining}</TableCell>
                      <TableCell className="last:pr-3 last:text-left">
                        <Badge variant={row.variant}>{row.state}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TabsContent>
            <TabsContent id="payments">
              <Table
                scrollRegionLabel={t(($) => $.earnings.tabs.payments)}
                aria-label={t(($) => $.earnings.tabs.payments)}
                className={tableClass}
              >
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.earnings.date)}</TableHead>
                  <TableHead>{t(($) => $.earnings.instructor)}</TableHead>
                  <TableHead>{t(($) => $.earnings.operation)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.earnings.amount)}</TableHead>
                  <TableHead>{t(($) => $.earnings.note)}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.earnings.actions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody renderEmptyState={() => empty(payments)}>
                  {(payments ?? []).map((row) => (
                    <TableRow
                      key={row.id}
                      className={row.canCorrect ? undefined : "text-muted-foreground"}
                      id={row.id}
                      textValue={`${row.date} ${row.instructor}`}
                    >
                      <TableCell className="tabular-nums">
                        <span title={row.date}>
                          {!row.canCorrect && "↳ "}
                          {row.shortDate}
                        </span>
                      </TableCell>
                      <TableCell>{row.instructor}</TableCell>
                      <TableCell>
                        <span title={row.reference ?? undefined}>{row.operation}</span>
                        {row.canCorrect && (
                          <>
                            {" "}
                            · <span>{row.method}</span>
                          </>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.amount}</TableCell>
                      <TableCell className="text-muted-foreground">
                        <div className="max-w-72 whitespace-normal wrap-anywhere">{row.note}</div>
                        {row.details?.map((detail) => (
                          <div className="text-xs" key={detail}>
                            {detail}
                          </div>
                        ))}
                      </TableCell>
                      <TableCell focusMode="child">
                        {row.canCorrect && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onPress={() => onCorrect(row.id)}
                            isDisabled={locked}
                          >
                            {t(($) => $.earnings.correct)}
                          </Button>
                        )}
                        {row.current && (
                          <span className="block text-xs leading-normal text-muted-foreground tabular-nums">
                            {row.current}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TabsContent>
          </CardContent>
        </Tabs>
        <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 text-[0.8125rem] leading-normal text-muted-foreground [.border-t]:pt-2.5 [&>nav]:mr-0 [&>nav]:w-auto">
          {count && <span className="tabular-nums">{count}</span>}
          <p>{t(($) => $.earnings.footer)}</p>
          {pagination}
        </CardFooter>
      </Card>
    </div>
  );
}
