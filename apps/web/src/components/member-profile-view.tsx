import { useCallback, type ReactNode, type Ref } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, PlusIcon, CreditCardIcon, LockKeyholeIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardTitle, CardContent } from "@ftksaas/ui/components/card";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableFooter,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import {
  Item,
  ItemGroup,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { MemberCreditBreakdown, type MemberCreditCounts } from "./member-credit-breakdown";
export type ProfileTab = "rights" | "reservations" | "payments";
export type MemberAction =
  | "allocate"
  | "renew"
  | "change"
  | "freeze"
  | "unfreeze"
  | "cancelFreeze"
  | "extend"
  | "adjust"
  | "negative"
  | "terminate"
  | "collect"
  | "deactivate"
  | "activate"
  | "cancelReservation";
export interface ProfileAction {
  kind: MemberAction;
  onPress?: () => void;
  disabled?: boolean;
  label?: string;
}
export interface ProfileMetric {
  value: string | null;
  detail: string | null;
}
export interface ProfileEntitlement {
  id: string;
  name: string;
  period: string;
  validity: { start: string; end: string };
  state: string;
  kind: "credit" | "timed";
  counts?: MemberCreditCounts;
  active: boolean;
  note?: string;
  policyNote?: string;
  actions: ProfileAction[];
  freezes?: { id: string; period: string; state: string; action?: ProfileAction; note?: string }[];
}
export interface ProfileReservation {
  id: string;
  lesson: string;
  date: string;
  dateTime?: string;
  reservation: string;
  reservationVariant: "outline" | "secondary";
  attendance: string;
  attendanceVariant?: "success" | "secondary" | "destructive";
  attendanceExplanation?: string;
  credit: string;
  onCancel?: () => void;
}
export interface ProfilePayment {
  id: string;
  date: string;
  dateTime: string;
  kind: string;
  detail: string;
  amount: string;
  incomingPayment: boolean;
}
export interface ProfileHistory {
  id: string;
  title: string;
  date: string;
  detail: string;
}
const profileDayFormat = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export function MemberProfileView({
  name,
  initials,
  stateLabel,
  joined,
  actions,
  studentTools,
  metrics,
  tab,
  onTab,
  entitlements,
  past,
  ledger,
  ledgerPanel,
  negative,
  reservations,
  reservationFilter,
  onReservationFilter,
  payments,
  debt,
  contacts,
  contactsAccountManaged,
  scope,
  navigationDisabled,
  notice,
  loading = false,
  paymentScope,
  paymentPagination,
  reservationFooter,
  reservationRegionRef,
  reservationFiltersDisabled = false,
}: {
  name: string;
  initials: string;
  stateLabel: string;
  joined: string | null;
  actions: ProfileAction[];
  studentTools?: ReactNode;
  metrics: {
    available: ProfileMetric;
    upcoming: ProfileMetric;
    debt: ProfileMetric;
    attendance: ProfileMetric;
  };
  tab: ProfileTab;
  onTab: (tab: ProfileTab) => void;
  entitlements: ProfileEntitlement[] | null;
  past: ProfileHistory[] | null;
  ledger: ProfileHistory[] | null;
  ledgerPanel?: ReactNode;
  negative: {
    limit: string;
    used: string;
    unitValue: string | null;
    action?: ProfileAction;
    selector?: ReactNode;
  } | null;
  reservations: ProfileReservation[] | null;
  reservationFilter: "all" | "upcoming" | "past";
  onReservationFilter: (value: "all" | "upcoming" | "past") => void;
  payments: ProfilePayment[] | null;
  debt: string | null;
  contacts:
    | { id: string; label: string; value: string; verified: boolean; source: string | null }[]
    | null;
  contactsAccountManaged: boolean;
  scope: { orgId: string; centerId: string };
  navigationDisabled: boolean;
  notice?: ReactNode;
  loading?: boolean;
  paymentScope?: ReactNode;
  paymentPagination?: ReactNode;
  reservationFooter?: ReactNode;
  reservationRegionRef?: Ref<HTMLDivElement>;
  reservationFiltersDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const revealSelectedTab = useCallback((element: HTMLDivElement | null) => {
    const options = { block: "nearest", inline: "nearest", container: "nearest" } as const;
    element?.scrollIntoView(options);
  }, []);
  const actionLabel = (kind: MemberAction) => t(($) => $.memberProfile.actions[kind]);
  const buttons = (list: ProfileAction[], small = false, entitlement = false) =>
    list.map((action) => (
      <Button
        key={action.kind}
        variant={
          action.kind === "allocate" || action.kind === "activate"
            ? "default"
            : entitlement || action.kind === "deactivate"
              ? "ghost"
              : "outline-subtle"
        }
        size={small ? "sm" : "default"}
        className={
          action.kind === "terminate"
            ? "text-destructive hover:text-destructive"
            : small
              ? undefined
              : "has-data-[icon=inline-start]:pl-4"
        }
        isDisabled={action.disabled || !action.onPress}
        onPress={action.onPress}
      >
        {action.kind === "allocate" && <PlusIcon data-icon="inline-start" />}
        {action.kind === "collect" && <CreditCardIcon data-icon="inline-start" />}
        {action.label ?? actionLabel(action.kind)}
      </Button>
    ));
  const headerActions = (["allocate", "collect", "deactivate", "activate"] as const).flatMap(
    (kind) => actions.filter((action) => action.kind === kind),
  );
  const entitlementActions = actions.filter((x) => x.kind === "renew" || x.kind === "change");
  const labels = {
    available: t(($) => $.memberProfile.available),
    upcoming: t(($) => $.memberProfile.upcoming),
    debt: t(($) => $.memberProfile.debt),
    attendance: t(($) => $.memberProfile.attendance),
  };
  return (
    <div
      className="w-full min-w-0 max-w-[76rem] pt-5 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] pb-12 text-sm leading-[1.5] min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))]"
      aria-busy={loading}
    >
      <Link
        to="/o/$orgId/c/$centerId/people"
        params={scope}
        disabled={navigationDisabled}
        className="mb-2 inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        {t(($) => $.memberProfile.back)}
      </Link>
      <header className="mb-4 flex min-w-0 flex-wrap items-center gap-4">
        <Avatar className="size-14 shrink-0">
          <AvatarFallback className="text-lg">{initials}</AvatarFallback>
        </Avatar>
        <div className="min-w-48 flex-1">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance wrap-anywhere">
            {name}
          </h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge
              variant={
                headerActions.some(({ kind }) => kind === "deactivate") ? "outline" : "secondary"
              }
            >
              {stateLabel}
            </Badge>
            {joined && (
              <Badge variant="secondary">
                {t(($) => $.memberProfile.joined, { date: joined })}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">{buttons(headerActions)}</div>
      </header>
      {notice}
      <div
        data-profile-metrics
        className="mb-4 grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4"
      >
        {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
          <Card key={key} size="sm" className="py-3">
            <CardContent>
              <dl className="grid min-w-0 gap-0.5">
                <dt className="text-xs leading-[1.5] text-muted-foreground">{labels[key]}</dt>
                <dd className="text-[1.375rem] leading-[1.3] font-semibold tabular-nums wrap-anywhere">
                  {metrics[key].value ?? t(($) => $.memberProfile.unknown)}
                </dd>
                <dd className="text-xs leading-[1.5] text-muted-foreground wrap-anywhere">
                  {metrics[key].detail ?? t(($) => $.memberProfile.readRequired)}
                </dd>
              </dl>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid min-w-0 items-start gap-4 min-[901px]:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="min-w-0 gap-0 py-0">
          <Tabs
            className="gap-0"
            selectedKey={tab}
            onSelectionChange={(key) => onTab(key as ProfileTab)}
          >
            <div className="min-w-0 overflow-x-auto border-b px-5 pt-4 pb-3">
              <TabsList
                variant="segmented"
                aria-label={t(($) => $.memberProfile.sections)}
                className="w-max min-[361px]:max-w-full"
              >
                <TabsTrigger id="rights" ref={tab === "rights" ? revealSelectedTab : undefined}>
                  {t(($) => $.memberProfile.tabs.rights)}
                </TabsTrigger>
                <TabsTrigger
                  id="reservations"
                  ref={tab === "reservations" ? revealSelectedTab : undefined}
                  className="min-[361px]:whitespace-normal min-[361px]:group-data-[variant=segmented]/tabs-list:flex-initial"
                >
                  {t(($) => $.memberProfile.tabs.reservations)}
                </TabsTrigger>
                <TabsTrigger id="payments" ref={tab === "payments" ? revealSelectedTab : undefined}>
                  {t(($) => $.memberProfile.tabs.payments)}
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent id="rights">
              <div className="flex flex-col gap-4 px-5 pt-3.5 pb-4">
                <div className="-mb-2 flex flex-wrap items-start justify-between gap-3 min-[361px]:flex-nowrap">
                  <h2 className="leading-[1.4] font-semibold">
                    {t(($) => $.memberProfile.current)}
                  </h2>
                  <div className="flex flex-wrap gap-2 min-[361px]:shrink-0">
                    {buttons(entitlementActions, true)}
                  </div>
                </div>
                {entitlements === null && (
                  <p className="text-sm text-muted-foreground">
                    {t(($) => $.memberProfile.readRequired)}
                  </p>
                )}
                {entitlements?.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t(($) => $.memberProfile.noEntitlement)}
                  </p>
                )}
                <ItemGroup className="gap-0 divide-y divide-border">
                  {(entitlements ?? []).map((row) => (
                    <Item
                      key={row.id}
                      role="listitem"
                      className="min-w-0 items-start rounded-none border-0 px-0 py-3.5 first:pt-0 last:pb-0"
                    >
                      <ItemContent>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <ItemTitle className="block min-w-0 leading-[1.5] wrap-anywhere">
                            <span>{row.name}</span>
                            <span className="font-normal text-muted-foreground tabular-nums">
                              {" · "}
                              <time dateTime={row.validity.start}>
                                {profileDayFormat.format(new Date(row.validity.start))}
                              </time>
                              {" - "}
                              <time dateTime={row.validity.end}>
                                {profileDayFormat.format(new Date(row.validity.end))}
                              </time>
                            </span>
                          </ItemTitle>
                          <Badge variant={row.active ? "success" : "secondary"}>{row.state}</Badge>
                        </div>
                        {row.actions.length > 0 && (
                          <div className="-ms-2.5 mb-3 flex flex-wrap gap-x-2 gap-y-1">
                            {buttons(row.actions, true, true)}
                          </div>
                        )}
                        {row.kind === "credit" && row.counts ? (
                          <MemberCreditBreakdown counts={row.counts} />
                        ) : row.kind === "timed" ? (
                          <p className="text-sm">{t(($) => $.memberProfile.timedHint)}</p>
                        ) : null}
                        {row.note && (
                          <p className="mt-2 text-sm text-muted-foreground">{row.note}</p>
                        )}
                        {row.policyNote && (
                          <p className="mt-2 text-sm text-muted-foreground">{row.policyNote}</p>
                        )}
                        {Boolean(row.freezes?.length) && (
                          <section
                            className="mt-3 space-y-2"
                            aria-label={t(($) => $.memberProfile.freezePeriods)}
                          >
                            <h3 className="text-sm font-medium">
                              {t(($) => $.memberProfile.freezePeriods)}
                            </h3>
                            <ItemGroup>
                              {row.freezes!.map((freeze) => (
                                <Item key={freeze.id} role="listitem" size="sm" variant="muted">
                                  <ItemContent>
                                    <ItemTitle>{freeze.period}</ItemTitle>
                                    <ItemDescription>{freeze.state}</ItemDescription>
                                    {freeze.note && (
                                      <p className="text-sm text-muted-foreground">{freeze.note}</p>
                                    )}
                                  </ItemContent>
                                  {freeze.action && buttons([freeze.action], true)}
                                </Item>
                              ))}
                            </ItemGroup>
                          </section>
                        )}
                      </ItemContent>
                    </Item>
                  ))}
                </ItemGroup>
                <section className="flex flex-col gap-3 border-t pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-semibold">{t(($) => $.memberProfile.negative)}</h2>
                    {negative?.action && buttons([negative.action], true)}
                  </div>
                  {negative?.selector}
                  {negative ? (
                    <dl className="flex flex-wrap gap-4 text-sm">
                      {(["limit", "used", "unitValue"] as const).map((key) => (
                        <div key={key}>
                          <dt className="text-muted-foreground">
                            {t(($) => $.memberProfile.negativeFields[key])}
                          </dt>
                          <dd className="font-medium tabular-nums">
                            {negative[key] ?? t(($) => $.memberProfile.unknown)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {t(($) => $.memberProfile.readRequired)}
                    </p>
                  )}
                </section>
                {(
                  [
                    ["ledger", ledger],
                    ["past", past],
                  ] as const
                )
                  .filter(([key, rows]) => key === "ledger" || Boolean(rows?.length))
                  .map(([key, rows]) => (
                    <section key={key} className="border-t pt-4">
                      <h2 className="mb-3 font-semibold">{t(($) => $.memberProfile[key])}</h2>
                      {key === "ledger" && ledgerPanel ? (
                        ledgerPanel
                      ) : (
                        <>
                          <ItemGroup>
                            {(rows ?? []).map((row) => (
                              <Item key={row.id} role="listitem" className="px-0">
                                <ItemContent>
                                  <ItemTitle>{row.title}</ItemTitle>
                                  <ItemDescription>{row.date}</ItemDescription>
                                </ItemContent>
                                <span className="text-sm tabular-nums">{row.detail}</span>
                              </Item>
                            ))}
                          </ItemGroup>
                          {rows === null && (
                            <p className="text-sm text-muted-foreground">
                              {t(($) => $.memberProfile.readRequired)}
                            </p>
                          )}
                          {rows?.length === 0 && (
                            <p className="text-sm text-muted-foreground">
                              {t(($) => $.memberProfile.noRecords)}
                            </p>
                          )}
                        </>
                      )}
                    </section>
                  ))}
              </div>
            </TabsContent>
            <TabsContent id="reservations">
              <div className="px-5 pt-3.5 pb-2">
                <div className="flex items-center justify-between gap-3 pb-2">
                  <h2 className="leading-[1.4] font-semibold">
                    {t(($) => $.memberProfile.reservationHistory)}
                  </h2>
                  <ToggleGroup
                    variant="segmented"
                    size="sm"
                    spacing={0.5}
                    className="shrink-0"
                    selectionMode="single"
                    disallowEmptySelection
                    aria-label={t(($) => $.memberProfile.filter)}
                    selectedKeys={new Set([reservationFilter])}
                    onSelectionChange={(keys) => {
                      const key = [...keys][0];
                      if (key === "all" || key === "upcoming" || key === "past")
                        onReservationFilter(key);
                    }}
                  >
                    {(["all", "upcoming", "past"] as const).map((key) => (
                      <ToggleGroupItem
                        key={key}
                        id={key}
                        isDisabled={reservationFiltersDisabled}
                        className="h-[26px] rounded-md text-[0.8125rem]"
                      >
                        {t(($) => $.memberProfile.filters[key])}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>
                <div
                  ref={reservationRegionRef}
                  role="region"
                  aria-label={t(($) => $.memberProfile.reservationHistory)}
                  tabIndex={0}
                  className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <Table
                    aria-label={t(($) => $.memberProfile.reservationHistory)}
                    className="min-w-[34rem] leading-[1.5] [&_th]:leading-[1.5]"
                  >
                    <TableHeader>
                      <TableHead isRowHeader>{t(($) => $.memberProfile.columns.lesson)}</TableHead>
                      <TableHead>{t(($) => $.memberProfile.columns.reservation)}</TableHead>
                      <TableHead>{t(($) => $.memberProfile.columns.attendance)}</TableHead>
                      <TableHead>{t(($) => $.memberProfile.columns.credit)}</TableHead>
                      <TableHead>
                        <span className="sr-only">{t(($) => $.memberProfile.columns.actions)}</span>
                      </TableHead>
                    </TableHeader>
                    <TableBody
                      renderEmptyState={() =>
                        t(($) =>
                          reservations === null
                            ? $.memberProfile.readRequired
                            : $.memberProfile.noRecords,
                        )
                      }
                    >
                      {(reservations ?? []).map((row) => (
                        <TableRow key={row.id} id={row.id} className="hover:bg-transparent">
                          <TableCell>
                            <div className="grid leading-[1.3]">
                              <span>{row.lesson}</span>
                              <span className="text-xs leading-[1.3] text-muted-foreground tabular-nums">
                                {row.dateTime ? (
                                  <time dateTime={row.dateTime}>{row.date}</time>
                                ) : (
                                  row.date
                                )}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={row.reservationVariant}>{row.reservation}</Badge>
                          </TableCell>
                          <TableCell>
                            {row.attendanceVariant ? (
                              <Badge variant={row.attendanceVariant}>{row.attendance}</Badge>
                            ) : (
                              <>
                                <span
                                  aria-hidden={row.attendanceExplanation ? true : undefined}
                                  className="text-muted-foreground"
                                >
                                  {row.attendance}
                                </span>
                                {row.attendanceExplanation && (
                                  <span className="sr-only">{row.attendanceExplanation}</span>
                                )}
                              </>
                            )}
                          </TableCell>
                          <TableCell className="tabular-nums">{row.credit}</TableCell>
                          <TableCell
                            className={row.onCancel ? "pl-[max(26px,1.75rem)]" : undefined}
                          >
                            {row.onCancel && (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`${t(($) => $.memberProfile.actions.cancelReservation)} · ${row.lesson} · ${row.date}`}
                                onPress={row.onCancel}
                              >
                                {t(($) => $.memberProfile.actions.cancelReservation)}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {reservationFooter}
              </div>
            </TabsContent>
            <TabsContent id="payments">
              <div className="px-5 pt-3.5 pb-2">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
                  <h2 className="leading-[1.4] font-semibold">
                    {t(($) => $.memberProfile.paymentHistory)}
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {buttons(
                      actions.filter((x) => x.kind === "collect"),
                      true,
                    )}
                  </div>
                </div>
                <Table
                  aria-label={t(($) => $.memberProfile.paymentHistory)}
                  scrollRegionLabel={t(($) => $.memberProfile.paymentHistory)}
                  className="min-w-[34rem] leading-[1.5] [&_th]:leading-[1.5]"
                >
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.memberProfile.columns.date)}</TableHead>
                    <TableHead>{t(($) => $.memberProfile.columns.kind)}</TableHead>
                    <TableHead>{t(($) => $.memberProfile.columns.detail)}</TableHead>
                    <TableHead className="last:pe-3">
                      {t(($) => $.memberProfile.columns.amount)}
                    </TableHead>
                  </TableHeader>
                  <TableBody
                    renderEmptyState={() =>
                      t(($) =>
                        payments === null
                          ? $.memberProfile.readRequired
                          : $.memberProfile.noRecords,
                      )
                    }
                  >
                    {(payments ?? []).map((row) => (
                      <TableRow key={row.id} id={row.id} className="hover:bg-transparent">
                        <TableCell className="tabular-nums">
                          <time dateTime={row.dateTime}>{row.date}</time>
                        </TableCell>
                        <TableCell>{row.kind}</TableCell>
                        <TableCell className="text-muted-foreground">{row.detail}</TableCell>
                        <TableCell className="last:pe-3 tabular-nums">
                          <span className={row.incomingPayment ? "text-(--success)" : undefined}>
                            {row.amount}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter className="bg-transparent">
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={3} className="px-2">
                        {t(($) => $.memberProfile.debt)}
                      </TableCell>
                      <TableCell className="px-2 tabular-nums last:pe-2">
                        {debt ?? t(($) => $.memberProfile.unknown)}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
                {paymentPagination}
                {paymentScope}
              </div>
            </TabsContent>
          </Tabs>
        </Card>
        <aside className="grid min-w-0 gap-4">
          <Card className="gap-0">
            <CardHeader>
              <CardTitle className="leading-[1.4] tracking-[-0.01em]">
                <h2>{t(($) => $.memberProfile.contact)}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-3.5">
              <dl className="divide-y divide-border">
                {(contacts ?? []).map((row) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2.5"
                  >
                    <dt className="col-start-1 text-xs leading-[1.5] text-muted-foreground">
                      {row.label}
                    </dt>
                    <dd className="col-start-1 text-sm leading-[1.5] wrap-anywhere">{row.value}</dd>
                    {row.source && (
                      <dd className="col-start-1 mt-1 text-xs text-muted-foreground">
                        {row.source}
                      </dd>
                    )}
                    <dd className="col-start-2 row-start-1 row-span-2">
                      <Badge variant={row.verified ? "success" : "secondary"}>
                        {t(($) =>
                          row.verified ? $.memberProfile.verified : $.memberProfile.unverified,
                        )}
                      </Badge>
                    </dd>
                  </div>
                ))}
              </dl>
              {contacts === null && (
                <p className="text-sm text-muted-foreground">
                  {t(($) => $.memberProfile.readRequired)}
                </p>
              )}
              {contacts?.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  {t(($) => $.memberProfile.noRecords)}
                </p>
              )}
              <p className="mt-2 flex items-start gap-2 text-xs leading-[1.5] text-muted-foreground">
                <LockKeyholeIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                {t(($) =>
                  contactsAccountManaged
                    ? $.memberProfile.accountContactHint
                    : $.memberProfile.contactHint,
                )}
              </p>
            </CardContent>
          </Card>
          {studentTools && <div className="flex flex-wrap gap-2">{studentTools}</div>}
        </aside>
      </div>
    </div>
  );
}
