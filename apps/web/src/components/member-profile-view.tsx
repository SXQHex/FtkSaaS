import { createDisplayDateTimeFormat } from "../lib/display-date-time";
import { useCallback, type ReactNode, type Ref } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, PlusIcon, CreditCardIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent } from "@ftksaas/ui/components/card";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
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
import { MemberProfileSidebar, type ProfileContact } from "./member-profile-sidebar";
import type { MemberProfileCalendarLink } from "@ftksaas/api-contracts";
import { cn } from "@ftksaas/ui/lib/utils";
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
  total?: string;
  destructive?: boolean;
}
export interface ProfileEntitlement {
  id: string;
  name: string;
  productName?: string;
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
  creditMuted?: boolean;
  onCancel?: () => void;
  retry?: ReactNode;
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
/** Her bölüm kendi okumasının durumunu taşır; yineleme düğmesi yalnız o bölümü okur. */
export type ProfileSections = Record<
  "person" | "rights" | "reservations" | "payments",
  { loading: boolean; replacing?: boolean; retry?: ReactNode }
>;
const profileDayFormat = createDisplayDateTimeFormat({
  dateStyle: "medium",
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
  ledgerPanel,
  showLedger,
  negative,
  reservations,
  reservationFilter,
  onReservationFilter,
  payments,
  paymentsUnavailable,
  debt,
  contacts,
  contactsAccountManaged,
  calendarLink,
  timezone,
  scope,
  navigationDisabled,
  sections,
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
  ledgerPanel?: ReactNode;
  showLedger: boolean;
  negative: {
    limit: string;
    used: string;
    reserved?: string;
    unitValue: string | null;
    action?: ProfileAction;
    notice?: ReactNode;
    loading?: boolean;
    retry?: ReactNode;
  } | null;
  reservations: ProfileReservation[] | null;
  reservationFilter: "all" | "upcoming" | "past";
  onReservationFilter: (value: "all" | "upcoming" | "past") => void;
  payments: ProfilePayment[] | null;
  paymentsUnavailable?: string;
  debt: string | null;
  contacts: ProfileContact[] | null;
  contactsAccountManaged: boolean;
  calendarLink?: MemberProfileCalendarLink;
  timezone?: string;
  scope: { orgId: string; centerId: string };
  navigationDisabled: boolean;
  sections: ProfileSections;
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
            : entitlement || action.kind === "deactivate" || action.kind === "negative"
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
        {action.kind === "collect" && !small && <CreditCardIcon data-icon="inline-start" />}
        {action.label ?? actionLabel(action.kind)}
      </Button>
    ));
  const headerActions = (["allocate", "collect", "deactivate", "activate"] as const).flatMap(
    (kind) => actions.filter((action) => action.kind === kind),
  );
  const entitlementActions = actions.filter((x) => x.kind === "renew" || x.kind === "change");
  const unread = (loading: boolean) =>
    loading ? (
      <Skeleton className="h-16" />
    ) : (
      <p className="text-sm text-muted-foreground">{t(($) => $.memberProfile.readRequired)}</p>
    );
  const labels = {
    available: t(($) => $.memberProfile.available),
    upcoming: t(($) => $.memberProfile.upcoming),
    debt: t(($) => $.memberProfile.debt),
    attendance: t(($) => $.memberProfile.attendance),
  };
  return (
    <div
      className="w-full min-w-0 max-w-304 text-sm leading-normal"
      aria-busy={sections.person.loading}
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
          <AvatarFallback className="border border-border text-lg">{initials}</AvatarFallback>
        </Avatar>
        <div className="min-w-48 flex-1">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance wrap-anywhere">
            {name}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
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
            {sections.person.retry}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">{buttons(headerActions)}</div>
      </header>
      <div
        data-profile-metrics
        className="mb-4 grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4"
      >
        {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
          <Card key={key} size="sm" className="py-3">
            <CardContent>
              <dl className="grid min-w-0 gap-0.5">
                <dt className="text-xs leading-normal text-muted-foreground">{labels[key]}</dt>
                <dd
                  className={cn(
                    "text-[1.375rem] leading-[1.3] font-semibold tabular-nums wrap-anywhere",
                    metrics[key].destructive && "text-destructive",
                  )}
                >
                  {metrics[key].value ??
                    (sections.person.loading ? (
                      <Skeleton className="my-1 h-5 w-16" />
                    ) : (
                      t(($) => $.memberProfile.unknown)
                    ))}
                  {metrics[key].total !== undefined && (
                    <span className="text-sm font-normal text-muted-foreground">
                      {" / "}
                      {metrics[key].total}
                    </span>
                  )}
                </dd>
                <dd className="text-xs leading-normal text-muted-foreground wrap-anywhere">
                  {metrics[key].detail ??
                    (sections.person.loading ? (
                      <Skeleton className="my-0.5 h-3.5 w-24" />
                    ) : (
                      metrics[key].value === null && t(($) => $.memberProfile.readRequired)
                    ))}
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
                  className="text-center min-[361px]:whitespace-normal min-[361px]:group-data-[variant=segmented]/tabs-list:flex-initial"
                >
                  {t(($) => $.memberProfile.tabs.reservations)}
                </TabsTrigger>
                <TabsTrigger id="payments" ref={tab === "payments" ? revealSelectedTab : undefined}>
                  {t(($) => $.memberProfile.tabs.payments)}
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent id="rights">
              <div className="flex flex-col gap-4 px-5 pt-3.5 pb-1">
                <div className="-mb-2 flex flex-wrap items-center justify-between gap-3 min-[361px]:flex-nowrap">
                  <div className="flex items-center gap-1">
                    <h2 className="leading-[1.4] font-semibold tracking-[-0.01em]">
                      {t(($) => $.memberProfile.current)}
                    </h2>
                    {sections.rights.retry}
                  </div>
                  <div className="flex flex-wrap gap-2 min-[361px]:shrink-0">
                    {buttons(entitlementActions, true)}
                  </div>
                </div>
                {entitlements === null && unread(sections.rights.loading)}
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
                          <ItemTitle className="block min-w-0 leading-normal wrap-anywhere">
                            <span>{row.name}</span>
                            <span className="font-normal text-muted-foreground tabular-nums">
                              {" · "}
                              <time dateTime={row.validity.start}>
                                {row.kind === "timed" &&
                                row.validity.start.slice(0, 7) === row.validity.end.slice(0, 7)
                                  ? Number(row.validity.start.slice(8))
                                  : profileDayFormat.format(new Date(row.validity.start))}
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
                          <div className="-ms-2.5 mt-1 mb-2 flex flex-wrap gap-x-2 gap-y-1">
                            {buttons(row.actions, true, true)}
                          </div>
                        )}
                        {row.kind === "credit" && row.counts ? (
                          <MemberCreditBreakdown counts={row.counts} />
                        ) : row.kind === "timed" && !row.note ? (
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
                {negative && (
                  <section className="flex flex-col gap-2 pt-3.75 pb-4">
                    <div className="flex flex-wrap items-center gap-1">
                      <h2 className="leading-[1.4] font-semibold tracking-[-0.01em]">
                        {t(($) => $.memberProfile.negative)}
                      </h2>
                      {negative.retry}
                      {negative.action && (
                        <div className="ms-auto">{buttons([negative.action], true)}</div>
                      )}
                    </div>
                    {negative.notice}
                    {negative.loading ? (
                      <Skeleton className="h-10" />
                    ) : (
                      <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[0.8125rem] text-muted-foreground">
                        {(["limit", "used", "unitValue", "reserved"] as const).map(
                          (key) =>
                            (key !== "reserved" || negative.reserved) && (
                              <div
                                key={key}
                                className="flex items-baseline gap-1"
                                style={
                                  key === "unitValue" && !negative.unitValue
                                    ? { minInlineSize: "6.625rem" }
                                    : undefined
                                }
                              >
                                <dt>
                                  {t(($) => $.memberProfile.negativeFields[key])}
                                  {key === "limit" &&
                                    negative.limit === "0" &&
                                    t(($) => $.memberProfile.negativeFields.closed)}
                                </dt>
                                <dd className="-order-1 font-semibold text-foreground tabular-nums">
                                  {negative[key] ?? t(($) => $.memberProfile.unknown)}
                                </dd>
                              </div>
                            ),
                        )}
                      </dl>
                    )}
                  </section>
                )}
                {showLedger && ledgerPanel}
                {Boolean(past?.length) && (
                  <section>
                    <h2 className="pb-2 leading-[1.4] font-semibold tracking-[-0.01em]">
                      {t(($) => $.memberProfile.past)}
                    </h2>
                    <ItemGroup>
                      {past!.map((row) => (
                        <Item key={row.id} role="listitem" className="px-0">
                          <ItemContent>
                            <ItemTitle>{row.title}</ItemTitle>
                            <ItemDescription>{row.date}</ItemDescription>
                          </ItemContent>
                          <span className="text-sm tabular-nums">{row.detail}</span>
                        </Item>
                      ))}
                    </ItemGroup>
                  </section>
                )}
              </div>
            </TabsContent>
            <TabsContent id="reservations">
              <div className="pt-3.5 pb-2">
                <div className="flex items-center justify-between gap-3 px-5 pb-2">
                  <div className="flex items-center gap-1">
                    <h2 className="leading-[1.4] font-semibold">
                      {t(($) => $.memberProfile.reservationHistory)}
                    </h2>
                    {sections.reservations.retry}
                  </div>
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
                        className="h-6.5 rounded-md text-[0.8125rem]"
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
                  className="min-w-0 overflow-x-auto px-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring *:data-[slot=table-container]:w-max *:data-[slot=table-container]:min-w-full *:data-[slot=table-container]:overflow-visible"
                >
                  <Table
                    aria-label={t(($) => $.memberProfile.reservationHistory)}
                    className={cn(
                      "min-w-136 leading-normal [&_th]:leading-normal",
                      sections.reservations.replacing && "opacity-60",
                    )}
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
                        reservations === null
                          ? unread(sections.reservations.loading)
                          : t(($) => $.memberProfile.noRecords)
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
                          <TableCell
                            className={cn(
                              "tabular-nums",
                              row.creditMuted && "text-muted-foreground",
                            )}
                          >
                            {row.credit}
                          </TableCell>
                          <TableCell
                            className={row.onCancel ? "pl-[max(26px,1.75rem)]" : undefined}
                          >
                            {row.retry}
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
                {reservationFooter && <div className="px-5">{reservationFooter}</div>}
              </div>
            </TabsContent>
            <TabsContent id="payments">
              <div className="pt-3.5 pb-2 *:data-[slot=table-container]:px-5">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-2">
                  <div className="flex items-center gap-1">
                    <h2 className="leading-[1.4] font-semibold">
                      {t(($) => $.memberProfile.paymentHistory)}
                    </h2>
                    {sections.payments.retry}
                  </div>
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
                  className={cn(
                    "min-w-136 leading-normal [&_th]:leading-normal",
                    sections.payments.replacing && "opacity-60",
                  )}
                >
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.memberProfile.columns.date)}</TableHead>
                    <TableHead>{t(($) => $.memberProfile.columns.kind)}</TableHead>
                    <TableHead>{t(($) => $.memberProfile.columns.detail)}</TableHead>
                    <TableHead className="text-end last:pr-3">
                      {t(($) => $.memberProfile.columns.amount)}
                    </TableHead>
                  </TableHeader>
                  <TableBody
                    renderEmptyState={() =>
                      payments === null
                        ? (paymentsUnavailable ?? unread(sections.payments.loading))
                        : t(($) => $.memberProfile.noRecords)
                    }
                  >
                    {(payments ?? []).map((row) => (
                      <TableRow key={row.id} id={row.id} className="hover:bg-transparent">
                        <TableCell className="tabular-nums">
                          <time dateTime={row.dateTime}>{row.date}</time>
                        </TableCell>
                        <TableCell>{row.kind}</TableCell>
                        <TableCell className="text-muted-foreground">{row.detail}</TableCell>
                        <TableCell className="text-end tabular-nums last:pr-3">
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
                      <TableCell className="px-2 text-end tabular-nums last:pr-3">
                        <span className={cn(metrics.debt.destructive && "text-destructive")}>
                          {debt ?? t(($) => $.memberProfile.unknown)}
                        </span>
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
                {paymentPagination && <div className="px-5">{paymentPagination}</div>}
              </div>
            </TabsContent>
          </Tabs>
        </Card>
        <MemberProfileSidebar
          contacts={contacts}
          contactsAccountManaged={contactsAccountManaged}
          calendarLink={calendarLink}
          timezone={timezone}
          loading={sections.person.loading}
          tools={studentTools}
        />
      </div>
    </div>
  );
}
