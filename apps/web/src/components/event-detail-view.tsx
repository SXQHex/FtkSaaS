import type { ComponentProps, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, BanIcon, PencilIcon, UserPlusIcon } from "lucide-react";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Card, CardHeader, CardTitle, CardContent } from "@ftksaas/ui/components/card";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Progress } from "@ftksaas/ui/components/progress";
import { cn } from "@ftksaas/ui/lib/utils";
import type { EventState } from "@ftksaas/api-contracts";

export type EventDetailAction =
  | "edit"
  | "publish"
  | "complete"
  | "cancel"
  | "register"
  | "cancel_registration"
  | "payment"
  | "verify_duty";
type BadgeVariant = ComponentProps<typeof Badge>["variant"];
type Status = { label: string; variant: BadgeVariant };
export interface EventParticipantRow {
  id: string;
  name: string;
  rights: string;
  payment: Status & { exactLabel?: string };
  attendance: Status | null;
  warning?: string;
  cancelled: boolean;
  paymentAvailable: boolean;
  paymentCollect: boolean;
  canCancel: boolean;
}
export interface EventDutyRow {
  id: string;
  name: string;
  performed: boolean | null;
  verified: boolean;
  canVerify: boolean;
}

export function EventPersonAvatar({ name, prefix = false }: { name: string; prefix?: boolean }) {
  const { i18n } = useTranslation();
  const initials = prefix
    ? Array.from(name).slice(0, 2).join("")
    : name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => Array.from(part)[0])
        .join("");
  return (
    <Avatar size="sm" aria-hidden="true" className="ring-1 ring-border ring-inset">
      <AvatarFallback className="text-[0.625rem]">
        {initials.toLocaleUpperCase(i18n.language)}
      </AvatarFallback>
    </Avatar>
  );
}

function EventPaymentBadge({ payment }: { payment: EventParticipantRow["payment"] }) {
  return (
    <Badge variant={payment.variant} className="h-auto min-h-5.5 max-w-full whitespace-normal">
      {payment.exactLabel ? (
        <>
          <span aria-hidden="true">{payment.label}</span>
          <span className="sr-only">{payment.exactLabel}</span>
        </>
      ) : (
        payment.label
      )}
    </Badge>
  );
}

function EventAsideCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="gap-0 rounded-xl pt-4 pb-0 leading-normal">
      <CardHeader>
        <CardTitle>
          <h2 className="leading-[1.4] tracking-[-0.01em]">{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-3.5 pb-4">{children}</CardContent>
    </Card>
  );
}

function Capacity({
  count,
  maximum,
  venue,
  roomCapacity,
}: {
  count: number | null;
  maximum: number | null;
  venue: string | null;
  roomCapacity?: number;
}) {
  const { t } = useTranslation();
  const remaining = maximum === null || count === null ? null : Math.max(0, maximum - count);
  const showSeats = maximum !== null && maximum <= 120 && count !== null;
  return (
    <>
      <div className="text-[2rem] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
        {count ?? "—"}
        <span className="text-[1.1rem] font-normal text-muted-foreground">
          {" "}
          / {maximum ?? t(($) => $.events.unlimited)}
        </span>
      </div>
      <p className="mb-3 text-muted-foreground">
        {maximum === null
          ? t(($) => $.eventDetail.drawing.unlimitedVenue)
          : remaining === null
            ? t(($) => $.eventDetail.unread)
            : remaining === 0
              ? t(($) => $.eventDetail.drawing.full)
              : t(($) => $.eventDetail.drawing.remaining, { count: remaining })}
      </p>
      {maximum !== null && count !== null && maximum > 0 && (
        <>
          <Progress
            aria-label={t(($) => $.eventDetail.capacity)}
            value={Math.min(count, maximum)}
            maxValue={maximum}
            className={cn(showSeats && "block *:data-[slot=progress-track]:hidden")}
          >
            {showSeats && (
              <div aria-hidden="true" className="grid grid-cols-12 gap-1">
                {Array.from({ length: maximum }, (_, index) => (
                  <Badge
                    key={index}
                    variant={index < count ? "default" : "outline"}
                    className={cn(
                      "h-7 w-full rounded-[0.3125rem] p-0",
                      index >= count && "border-0 shadow-[inset_0_0_0_1.5px_var(--primary)]",
                    )}
                  />
                ))}
              </div>
            )}
          </Progress>
          <div className="mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1 text-xs leading-normal text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Badge aria-hidden="true" className="size-2.5 rounded-[3px] p-0" />
              {t(($) => $.eventDetail.drawing.heldSeats, { count })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Badge
                aria-hidden="true"
                variant="outline"
                className="size-2.5 rounded-[3px] border-0 p-0 shadow-[inset_0_0_0_1.5px_var(--primary)]"
              />
              {t(($) => $.eventDetail.drawing.freeSeats, { count: remaining ?? 0 })}
            </span>
          </div>
        </>
      )}
      <p className="mt-3 text-xs leading-normal text-muted-foreground">
        {venue === null
          ? t(($) => $.eventDetail.drawing.externalCapacity)
          : roomCapacity === undefined
            ? t(($) => $.eventDetail.drawing.roomCapacityUnknown)
            : t(($) => $.eventDetail.drawing.roomCapacity, { venue, count: roomCapacity })}
      </p>
    </>
  );
}

const actionIcons = { cancel: BanIcon, edit: PencilIcon };

export function EventDetailView({
  name,
  state,
  kind,
  facts,
  rows,
  duties,
  capacity,
  practiceProducts,
  fee,
  attendance,
  notice,
  scope,
  tab,
  onTab,
  onAction,
  enabledActions,
  permits = () => true,
  locked = false,
}: {
  name: string;
  state: EventState;
  kind: string;
  facts: { label: string; value: string }[];
  rows: EventParticipantRow[] | null;
  duties: EventDutyRow[] | null;
  capacity: ComponentProps<typeof Capacity>;
  practiceProducts: string[] | null;
  fee: string;
  attendance: ReactNode;
  notice?: ReactNode;
  scope: { orgId: string; centerId: string };
  tab: "participants" | "attendance";
  onTab: (value: "participants" | "attendance") => void;
  onAction: (action: EventDetailAction, id?: string) => void;
  enabledActions: EventDetailAction[];
  /** Actions outside the person's permissions are left out instead of shown as disabled. */
  permits?: (action: EventDetailAction) => boolean;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const enabled = (action: EventDetailAction) => !locked && enabledActions.includes(action);
  const stateActions =
    state === "draft"
      ? (["edit", "publish"] as const)
      : state === "published"
        ? (["cancel", "edit", "complete"] as const)
        : [];
  const actions = stateActions.filter(permits);
  const cancelledCount = rows?.filter((row) => row.cancelled).length ?? 0;
  return (
    <div className="w-full min-w-0 max-w-304 text-sm leading-normal">
      <Link
        to="/o/$orgId/c/$centerId/events"
        params={scope}
        disabled={locked}
        className="mb-2 inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        {t(($) => $.events.title)}
      </Link>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance wrap-anywhere">
            {name}
          </h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge
              variant={
                state === "draft" ? "secondary" : state === "occurred" ? "success" : "outline"
              }
            >
              {state === "cancelled" ? (
                <span className="text-destructive">{t(($) => $.events.cancelledRow)}</span>
              ) : (
                t(($) => $.events.filters[state])
              )}
            </Badge>
            <Badge variant="secondary">{kind}</Badge>
          </div>
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => {
              const Icon =
                action === "cancel" || action === "edit" ? actionIcons[action] : undefined;
              return (
                <Button
                  key={action}
                  variant={
                    action === "cancel"
                      ? "destructive-outline-subtle"
                      : action === "edit"
                        ? "outline-subtle"
                        : "default"
                  }
                  className="has-data-[icon=inline-start]:pl-4"
                  isDisabled={!enabled(action)}
                  onPress={() => onAction(action)}
                >
                  {Icon && <Icon data-icon="inline-start" />}
                  {action === "publish"
                    ? t(($) => $.eventDetail.drawing.publish)
                    : t(($) => $.eventDetail.actions[action])}
                </Button>
              );
            })}
          </div>
        )}
      </header>
      {notice}
      {state === "draft" && (
        <Alert className="mb-4">
          <AlertDescription>{t(($) => $.eventDetail.drawing.draftNotice)}</AlertDescription>
        </Alert>
      )}
      {state === "cancelled" && (
        <Alert className="mb-4" variant="destructive">
          <BanIcon />
          <AlertDescription>{t(($) => $.events.cancelledRow)}</AlertDescription>
        </Alert>
      )}
      <Card className="mb-4 rounded-xl p-0 leading-normal">
        <CardContent className="p-0">
          <dl className="grid grid-cols-2 min-[901px]:grid-cols-4">
            {facts.map((fact) => (
              <div
                key={fact.label}
                className="grid min-w-0 content-start gap-0.5 px-5 py-3 not-first:border-s max-[900px]:nth-3:border-s-0 max-[900px]:nth-[n+3]:border-t"
              >
                <dt className="text-xs leading-normal text-muted-foreground">{fact.label}</dt>
                <dd className="font-medium wrap-anywhere">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <div className="grid min-w-0 items-start gap-4 min-[901px]:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="min-w-0 gap-0 rounded-xl p-0">
          <Tabs
            className="gap-0"
            selectedKey={tab}
            onSelectionChange={(key) => {
              if (!locked && (key === "participants" || key === "attendance")) onTab(key);
            }}
          >
            <CardHeader className="border-b pt-4 pb-3 [.border-b]:pb-3">
              <TabsList variant="segmented" aria-label={t(($) => $.eventDetail.sections)}>
                <TabsTrigger id="participants" isDisabled={locked}>
                  {t(($) => $.eventDetail.participants)}
                  {capacity.count !== null && (
                    <Badge variant="counter" className="ms-0.5 tabular-nums">
                      {capacity.count}
                    </Badge>
                  )}
                </TabsTrigger>
                <TabsTrigger id="attendance" isDisabled={locked}>
                  {t(($) => $.eventDetail.attendance)}
                </TabsTrigger>
              </TabsList>
            </CardHeader>
            <TabsContent id="participants">
              <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3">
                <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                  {capacity.count === null
                    ? t(($) => $.eventDetail.unread)
                    : t(($) => $.eventDetail.drawing.registered, { count: capacity.count })}
                  {cancelledCount > 0 && (
                    <>
                      , {t(($) => $.eventDetail.drawing.cancelledCount, { count: cancelledCount })}
                    </>
                  )}
                </p>
                {permits("register") && (
                  <Button
                    variant="outline-subtle"
                    size="sm"
                    className="has-data-[icon=inline-start]:pl-3"
                    isDisabled={!enabled("register")}
                    onPress={() => onAction("register")}
                  >
                    <UserPlusIcon data-icon="inline-start" />
                    {t(($) => $.eventDetail.actions.register)}
                  </Button>
                )}
              </CardContent>
              <CardContent className="min-w-0 pb-2 has-[>[data-slot=table-container]]:px-0 *:data-[slot=table-container]:px-(--card-spacing)">
                {rows === null ? (
                  <p role="status" className="py-6">
                    {t(($) => $.eventDetail.unread)}
                  </p>
                ) : (
                  <Table
                    aria-label={t(($) => $.eventDetail.participants)}
                    scrollRegionLabel={t(($) => $.eventDetail.participants)}
                    className="min-w-136 leading-normal"
                  >
                    <TableHeader className="**:data-[slot=table-head]:leading-normal">
                      <TableHead isRowHeader>{t(($) => $.eventDetail.member)}</TableHead>
                      <TableHead
                        className={cn(practiceProducts !== null && "w-17 min-[901px]:w-22")}
                      >
                        {t(($) => $.eventDetail.rights)}
                      </TableHead>
                      <TableHead className={cn(practiceProducts !== null && "w-19.5")}>
                        {t(($) => $.eventDetail.payment)}
                      </TableHead>
                      <TableHead className={cn(practiceProducts !== null && "w-22.25")}>
                        {t(($) => $.eventDetail.attendance)}
                      </TableHead>
                      <TableHead className={cn(practiceProducts !== null && "w-27.75")}>
                        <span className="sr-only">{t(($) => $.eventDetail.operations)}</span>
                      </TableHead>
                    </TableHeader>
                    <TableBody
                      className="data-empty:h-auto data-empty:text-left"
                      renderEmptyState={() => (
                        <Empty className="items-start border-none p-0 md:p-0">
                          <EmptyDescription className="text-left">
                            {state === "draft"
                              ? t(($) => $.eventDetail.drawing.emptyDraft)
                              : t(($) => $.eventDetail.drawing.empty)}
                          </EmptyDescription>
                        </Empty>
                      )}
                    >
                      {rows.map((row) => (
                        <TableRow
                          key={row.id}
                          id={row.id}
                          className={cn(
                            "hover:bg-transparent",
                            practiceProducts !== null && "h-16.75",
                            row.warning && "h-18.5 max-[900px]:h-26.25",
                            row.cancelled && "text-muted-foreground",
                          )}
                        >
                          <TableCell className="whitespace-normal">
                            <div className="flex items-center gap-2.5">
                              <EventPersonAvatar name={row.name} />
                              <div className="grid min-w-0 leading-[1.3]">
                                <span>{row.name}</span>
                                {row.warning && (
                                  <span className="text-xs leading-[1.3] text-destructive">
                                    {row.warning}
                                  </span>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell
                            className={cn(
                              "whitespace-normal text-muted-foreground",
                              practiceProducts !== null && "wrap-anywhere",
                            )}
                          >
                            {row.rights}
                          </TableCell>
                          <TableCell>
                            {row.paymentAvailable && !row.paymentCollect ? (
                              <Button
                                aria-label={`${row.payment.exactLabel ?? row.payment.label}. ${t(($) => $.eventDetail.actions.payment)}`}
                                variant="ghost"
                                className="min-h-6 border-0 p-0"
                                isDisabled={!enabled("payment")}
                                onPress={() => onAction("payment", row.id)}
                              >
                                <EventPaymentBadge payment={row.payment} />
                              </Button>
                            ) : (
                              <EventPaymentBadge payment={row.payment} />
                            )}
                          </TableCell>
                          <TableCell>
                            {row.attendance ? (
                              <div className="w-max">
                                <Badge variant={row.attendance.variant}>
                                  {row.attendance.label}
                                </Badge>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {(row.paymentCollect || row.canCancel) && (
                              <div className="ms-auto flex w-max justify-end gap-6">
                                {row.paymentCollect && permits("payment") && (
                                  <Button
                                    size="sm"
                                    variant="outline-subtle"
                                    isDisabled={!enabled("payment")}
                                    onPress={() => onAction("payment", row.id)}
                                  >
                                    {t(($) => $.eventDetail.drawing.collect)}
                                  </Button>
                                )}
                                {row.canCancel && permits("cancel_registration") && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    isDisabled={!enabled("cancel_registration")}
                                    onPress={() => onAction("cancel_registration", row.id)}
                                  >
                                    {t(($) => $.eventDetail.actions.cancel_registration)}
                                  </Button>
                                )}
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </TabsContent>
            <TabsContent id="attendance">{attendance}</TabsContent>
          </Tabs>
        </Card>
        <aside className="grid min-w-0 gap-4" aria-label={t(($) => $.eventDetail.extra)}>
          <EventAsideCard title={t(($) => $.eventDetail.capacity)}>
            <Capacity {...capacity} />
          </EventAsideCard>
          <EventAsideCard title={t(($) => $.eventDetail.duties)}>
            <div className="grid gap-3">
              {duties === null ? (
                <p>{t(($) => $.eventDetail.unread)}</p>
              ) : duties.length === 0 ? (
                <p className="text-muted-foreground">{t(($) => $.eventDetail.noDuties)}</p>
              ) : (
                duties.map((duty) => (
                  <div key={duty.id} className="flex items-center gap-3">
                    <EventPersonAvatar name={duty.name} prefix />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium wrap-anywhere">{duty.name}</p>
                      <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                        {duty.verified
                          ? duty.performed
                            ? t(($) => $.eventDetail.drawing.dutyVerified)
                            : t(($) => $.eventDetail.dutyNotPerformed)
                          : duty.canVerify
                            ? t(($) => $.eventDetail.drawing.dutyWaiting)
                            : t(($) => $.eventDetail.drawing.dutyAfterAttendance)}
                      </p>
                    </div>
                    {duty.verified && duty.performed ? (
                      <Button
                        variant="ghost"
                        className="min-h-6 border-0 p-0"
                        isDisabled={!duty.canVerify || !enabled("verify_duty")}
                        onPress={() => onAction("verify_duty", duty.id)}
                      >
                        <Badge variant="success">{t(($) => $.eventDetail.drawing.verified)}</Badge>
                      </Button>
                    ) : (
                      permits("verify_duty") &&
                      (state === "published" || duty.canVerify) && (
                        <Button
                          variant="outline-subtle"
                          size="sm"
                          isDisabled={!duty.canVerify || !enabled("verify_duty")}
                          onPress={() => onAction("verify_duty", duty.id)}
                        >
                          {t(($) => $.eventDetail.actions.verify_duty)}
                        </Button>
                      )
                    )}
                  </div>
                ))
              )}
              <p className="text-xs leading-normal text-muted-foreground">
                {t(($) => $.eventDetail.drawing.dutyHint)}
              </p>
            </div>
          </EventAsideCard>
          <EventAsideCard title={t(($) => $.eventDetail.conditions)}>
            <div className="grid gap-2">
              {practiceProducts === null ? (
                <>
                  <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {t(($) => $.events.columns.fee)}
                  </p>
                  <p className="font-medium tabular-nums">{fee}</p>
                  <p className="mt-1 text-[0.8125rem] leading-normal text-muted-foreground">
                    {t(($) => $.eventDetail.drawing.document)}
                  </p>
                  <p className="font-medium">{t(($) => $.events.unknown)}</p>
                </>
              ) : (
                <>
                  <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {t(($) => $.eventDetail.drawing.allowedProducts)}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {practiceProducts.map((product, index) => (
                      <Badge key={index} variant="secondary">
                        {product}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-xs leading-normal text-muted-foreground">
                    {t(($) => $.eventDetail.drawing.practiceHint)}
                  </p>
                </>
              )}
            </div>
          </EventAsideCard>
        </aside>
      </div>
    </div>
  );
}
