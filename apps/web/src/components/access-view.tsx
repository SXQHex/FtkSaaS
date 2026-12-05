import { useTranslation } from "react-i18next";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, UserPlusIcon, SearchIcon, LockKeyholeIcon, CheckIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { InputGroup, InputGroupInput, InputGroupAddon } from "@ftksaas/ui/components/input-group";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";

export type InvitationFilter = "open" | "closed" | "all";
export type AccountFilter = "all" | "linked" | "unlinked";
export interface AccessInvitationRow {
  id: string;
  personId: string;
  personName: string | null;
  email: string | null;
  state: "pending" | "expired" | "accepted" | "revoked" | "unknown";
  sentLabel: string | null;
  sentDate: string | null;
  sentAt: string | null;
  expiresLabel: string | null;
  expiresDate: string | null;
  expiresAt: string;
  remainingDays: number | null;
  resendCount?: number;
  canResend: boolean;
  canRevoke: boolean;
}
export interface AccessAccountRow {
  id: string;
  personId: string;
  linkId?: string;
  name: string;
  email: string | null;
  inactive: boolean;
  binding: "linked" | "pending" | "unlinked" | "unknown";
  linkedLabel: string | null;
  lastSigninLabel: string | null;
  canRemove: boolean;
  canInvite: boolean;
}
export interface AccessSummary {
  linked: string | null;
  totalMembers?: string | null;
  pending: string | null;
  expired: string | null;
  unlinked: string | null;
  invitationBadge: number | null;
  accountBadge: number | null;
}
export type AccessAction =
  | { kind: "cancel"; invitation: AccessInvitationRow }
  | { kind: "resend"; invitation: AccessInvitationRow }
  | { kind: "unlink"; account: AccessAccountRow }
  | { kind: "invite"; account: AccessAccountRow };

// Only composition and display: no demo expiry/resend rules or account-access
// decisions are inferred here. Counts and actions come from scoped readers.
export function AccessView({
  invitations,
  accounts,
  summary,
  state,
  invitationState = state,
  accountState = state,
  invitationFilter,
  accountFilter,
  search,
  resultMessage,
  onInvitationFilter,
  onAccountFilter,
  onSearch,
  onAction,
  onInvite,
  scope,
  onRetry,
  invitationPaging,
  accountPaging,
  locked = false,
}: {
  invitations: AccessInvitationRow[];
  accounts: AccessAccountRow[];
  summary: AccessSummary;
  state: "ready" | "loading" | "error";
  invitationState?: "ready" | "loading" | "error";
  accountState?: "ready" | "loading" | "error";
  invitationFilter: InvitationFilter;
  accountFilter: AccountFilter;
  search: string;
  resultMessage?: string;
  onInvitationFilter?: (filter: InvitationFilter) => void;
  onAccountFilter?: (filter: AccountFilter) => void;
  onSearch?: (search: string) => void;
  onAction?: (action: AccessAction) => void;
  onInvite?: () => void;
  scope: { orgId: string; centerId: string };
  onRetry?: () => void;
  locked?: boolean;
  invitationPaging?: AccessPaging;
  accountPaging?: AccessPaging;
}) {
  const { t } = useTranslation();
  const unknown = t(($) => $.access.unknown);
  const empty = (message: string) => (
    <Empty className="p-8">
      <EmptyDescription>{message}</EmptyDescription>
    </Empty>
  );
  const summaries = [
    {
      key: "linked" as const,
      label: t(($) => $.access.linkedMembers),
      description: t(($) => $.access.linkedDescription),
    },
    {
      key: "pending" as const,
      label: t(($) => $.access.pendingInvitations),
      description: t(($) => $.access.pendingDescription),
    },
    {
      key: "expired" as const,
      label: t(($) => $.access.expiredInvitations),
      description: t(($) => $.access.expiredDescription),
    },
    {
      key: "unlinked" as const,
      label: t(($) => $.access.unlinkedMembers),
      description: t(($) => $.access.unlinkedDescription),
    },
  ];
  return (
    <div
      className="w-full min-w-0 max-w-[76rem] pt-5 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] pb-12 text-sm leading-[1.5] min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))]"
      inert={locked}
    >
      <Link
        to="/o/$orgId/c/$centerId/people"
        params={scope}
        disabled={locked}
        className="mb-2 inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        {t(($) => $.people.title)}
      </Link>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance">
            {t(($) => $.access.title)}
          </h1>
          <p className="mt-1 text-sm leading-[1.5] text-muted-foreground">
            {t(($) => $.access.description)}
          </p>
        </div>
        <Button
          className="has-data-[icon=inline-start]:pl-4"
          isDisabled={!onInvite}
          onPress={onInvite}
        >
          <UserPlusIcon data-icon="inline-start" />
          {t(($) => $.people.invite)}
        </Button>
      </header>
      <div role="status" aria-atomic="true">
        {resultMessage && (
          <Alert
            role="none"
            className="pointer-events-none fixed start-1/2 bottom-[max(1.5rem,env(safe-area-inset-bottom,0px))] z-40 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg border-0 bg-primary px-4 py-2.5 text-primary-foreground shadow-[0_0.5rem_1.5rem_oklch(0_0_0/20%)]"
          >
            <AlertDescription className="font-medium text-primary-foreground">
              {resultMessage}
            </AlertDescription>
          </Alert>
        )}
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 min-[901px]:grid-cols-4">
        {summaries.map((item) => (
          <Card key={item.key} size="sm" className="gap-0 py-3">
            <CardHeader>
              <p className="text-xs leading-[1.5] text-muted-foreground">{item.label}</p>
            </CardHeader>
            <CardContent>
              <data
                value={summary[item.key] ?? ""}
                className="mt-0.5 block text-[1.375rem] leading-[1.3] font-semibold tabular-nums"
              >
                {summary[item.key] ?? unknown}
                {item.key === "linked" && summary.totalMembers && (
                  <span className="text-sm font-normal text-muted-foreground">
                    {" "}
                    / {summary.totalMembers}
                  </span>
                )}
              </data>
              <p className="mt-0.5 text-xs leading-[1.5] text-muted-foreground">
                {item.description}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      {state === "error" && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            {t(($) => $.access.readError)}
            <Button variant="outline" size="sm" isDisabled={!onRetry} onPress={onRetry}>
              {t(($) => $.people.retry)}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Card className="min-w-0 gap-0 py-0">
        <Tabs defaultSelectedKey="invitations" className="min-w-0 gap-0">
          <div className="overflow-x-auto border-b px-5 pt-4 pb-3">
            <TabsList
              variant="segmented"
              aria-label={t(($) => $.access.sections)}
              className="w-max"
            >
              <TabsTrigger id="invitations">
                {t(($) => $.access.invitations)}
                <Badge variant="counter" className="ms-0.5">
                  {summary.invitationBadge ?? "?"}
                </Badge>
              </TabsTrigger>
              <TabsTrigger id="accounts">
                {t(($) => $.access.accounts)}
                <Badge variant="counter" className="ms-0.5">
                  {summary.accountBadge ?? "?"}
                </Badge>
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent id="invitations" className="min-w-0">
            <CardContent className="flex min-w-0 flex-col gap-3 px-0 pt-3 pb-1 [&>[data-slot=table-container]]:px-(--card-spacing)">
              <ToggleGroup
                variant="segmented"
                size="segmented"
                spacing={0.5}
                className="mx-5"
                aria-label={t(($) => $.access.invitationStatus)}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={new Set([invitationFilter])}
                onSelectionChange={(keys) =>
                  onInvitationFilter?.(String([...keys][0]) as InvitationFilter)
                }
              >
                <ToggleGroupItem id="open" isDisabled={!onInvitationFilter}>
                  {t(($) => $.access.open)}
                </ToggleGroupItem>
                <ToggleGroupItem id="closed" isDisabled={!onInvitationFilter}>
                  {t(($) => $.access.closed)}
                </ToggleGroupItem>
                <ToggleGroupItem id="all" isDisabled={!onInvitationFilter}>
                  {t(($) => $.people.all)}
                </ToggleGroupItem>
              </ToggleGroup>
              <Table
                aria-label={t(($) => $.access.invitations)}
                aria-busy={invitationState === "loading"}
                scrollRegionLabel={t(($) => $.access.invitations)}
                className="min-w-[44rem] table-fixed leading-[1.5] [&_td:not(:last-child)]:wrap-anywhere [&_td:not(:last-child)]:whitespace-normal [&_th]:leading-[1.5]"
              >
                <TableHeader>
                  <TableHead isRowHeader className="w-1/4 min-[901px]:w-[22.75%]">
                    {t(($) => $.access.invitedPerson)}
                  </TableHead>
                  <TableHead className="w-[14.25%] min-[901px]:w-[19%]">
                    {t(($) => $.access.sent)}
                  </TableHead>
                  <TableHead className="w-[12%] min-[901px]:w-[14.75%]">
                    {t(($) => $.access.validity)}
                  </TableHead>
                  <TableHead className="w-[14.5%] min-[901px]:w-[13%]">
                    {t(($) => $.people.status)}
                  </TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.access.actions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody
                  items={invitationState === "ready" ? invitations : []}
                  renderEmptyState={() =>
                    empty(
                      t(($) =>
                        invitationState === "loading"
                          ? $.access.loading
                          : invitationState === "error"
                            ? $.access.readError
                            : $.access.noInvitations,
                      ),
                    )
                  }
                >
                  {(item) => (
                    <TableRow id={item.id} className="hover:bg-transparent">
                      <TableCell>
                        <div className="grid min-w-0 leading-[1.3]">
                          <span>
                            {item.email ?? item.personName ?? t(($) => $.access.contactUnavailable)}
                          </span>
                          {item.email && item.personName && (
                            <span className="text-xs text-muted-foreground">{item.personName}</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col tabular-nums">
                          {item.sentDate && item.sentAt ? (
                            <time dateTime={item.sentAt} title={item.sentLabel ?? undefined}>
                              {item.sentDate}
                            </time>
                          ) : (
                            <>
                              <span aria-hidden="true" className="text-muted-foreground">
                                -
                              </span>
                              <span className="sr-only">{unknown}</span>
                            </>
                          )}
                          {item.resendCount !== undefined && item.resendCount > 0 && (
                            <span className="text-xs text-muted-foreground">
                              {t(($) => $.access.resentCount, { count: item.resendCount })}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col tabular-nums">
                          {item.expiresDate ? (
                            <time dateTime={item.expiresAt} title={item.expiresLabel ?? undefined}>
                              {item.expiresDate}
                            </time>
                          ) : (
                            <>
                              <span aria-hidden="true" className="text-muted-foreground">
                                -
                              </span>
                              <span className="sr-only">{unknown}</span>
                            </>
                          )}
                          <span className="text-xs leading-[1.5] text-muted-foreground">
                            {item.remainingDays === null ? (
                              "-"
                            ) : item.remainingDays === 0 ? (
                              <span className="font-medium text-(--now)">
                                {t(($) => $.access.expiresToday)}
                              </span>
                            ) : (
                              t(($) => $.access.remainingDays, { count: item.remainingDays })
                            )}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.state === "accepted"
                              ? "success"
                              : item.state === "pending"
                                ? "outline"
                                : "secondary"
                          }
                        >
                          {item.state === "accepted" && <CheckIcon />}
                          {t(($) => $.access.invitationStates[item.state])}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {(item.state === "pending" || item.state === "expired") && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                isDisabled={!onAction || !item.canResend}
                                aria-label={`${t(($) => $.access.resend)} — ${item.personName ?? unknown}`}
                                onPress={() => onAction?.({ kind: "resend", invitation: item })}
                              >
                                {t(($) => $.access.resend)}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                isDisabled={!onAction || !item.canRevoke}
                                aria-label={`${t(($) => $.access.cancelInvitation)} — ${item.personName ?? unknown}`}
                                onPress={() => onAction?.({ kind: "cancel", invitation: item })}
                              >
                                {t(($) => $.access.cancelInvitation)}
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter className="flex flex-wrap justify-between gap-x-3 gap-y-2 py-2.5 pt-2.5!">
              <p className="text-[0.8125rem] leading-[1.5] text-muted-foreground">
                {t(($) => $.access.invitationFooter)}
              </p>
              {invitationPaging && <AccessPagination {...invitationPaging} />}
            </CardFooter>
          </TabsContent>
          <TabsContent id="accounts" className="min-w-0">
            <CardContent className="flex min-w-0 flex-col gap-3 px-0 pt-3 pb-1 [&>[data-slot=table-container]]:px-(--card-spacing)">
              <div className="mx-5 flex flex-wrap items-center gap-x-3 gap-y-2">
                <InputGroup variant="outline-subtle" className="min-[901px]:max-w-56">
                  <InputGroupAddon className="ps-2.5">
                    <SearchIcon />
                  </InputGroupAddon>
                  <InputGroupInput
                    aria-label={t(($) => $.people.search)}
                    placeholder={t(($) => $.people.search)}
                    value={search}
                    onChange={(event) => onSearch?.(event.target.value)}
                    readOnly={!onSearch}
                  />
                </InputGroup>
                <ToggleGroup
                  variant="segmented"
                  size="segmented"
                  spacing={0.5}
                  aria-label={t(($) => $.access.accountStatus)}
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={new Set([accountFilter])}
                  onSelectionChange={(keys) =>
                    onAccountFilter?.(String([...keys][0]) as AccountFilter)
                  }
                >
                  <ToggleGroupItem id="all" isDisabled={!onAccountFilter}>
                    {t(($) => $.people.all)}
                  </ToggleGroupItem>
                  <ToggleGroupItem id="linked" isDisabled={!onAccountFilter}>
                    {t(($) => $.access.accountStates.linked)}
                  </ToggleGroupItem>
                  <ToggleGroupItem id="unlinked" isDisabled={!onAccountFilter}>
                    {t(($) => $.access.notLinked)}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              <Table
                aria-label={t(($) => $.access.accounts)}
                aria-busy={accountState === "loading"}
                scrollRegionLabel={t(($) => $.access.accounts)}
                className="min-w-[44rem] table-fixed leading-[1.5] [&_td:not(:last-child)]:wrap-anywhere [&_td:not(:last-child)]:whitespace-normal [&_th]:leading-[1.5]"
              >
                <TableHeader>
                  <TableHead isRowHeader className="w-[28.75%]">
                    {t(($) => $.people.member)}
                  </TableHead>
                  <TableHead className="w-[16.75%]">{t(($) => $.access.account)}</TableHead>
                  <TableHead className="w-[14.375%]">{t(($) => $.access.linkedAt)}</TableHead>
                  <TableHead className="w-[13.75%]">{t(($) => $.access.lastSignin)}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t(($) => $.access.actions)}</span>
                  </TableHead>
                </TableHeader>
                <TableBody
                  items={accountState === "ready" ? accounts : []}
                  renderEmptyState={() =>
                    empty(
                      t(($) =>
                        accountState === "loading"
                          ? $.access.loading
                          : accountState === "error"
                            ? $.access.readError
                            : $.people.empty,
                      ),
                    )
                  }
                >
                  {(item) => (
                    <TableRow id={item.id} className="hover:bg-transparent">
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Avatar size="sm">
                            <AvatarFallback className="group-data-[size=sm]/avatar:text-[0.625rem]">
                              {item.name
                                .split(/\s+/u)
                                .slice(0, 2)
                                .map((part) => part[0])
                                .join("")}
                            </AvatarFallback>
                          </Avatar>
                          <div className="grid min-h-[2.1125rem] min-w-0 content-center leading-[1.3]">
                            <span>
                              {item.name}
                              {item.inactive && (
                                <Badge variant="secondary" className="ml-1">
                                  {t(($) => $.people.states.inactive)}
                                </Badge>
                              )}
                            </span>
                            {item.email && (
                              <span className="text-xs text-muted-foreground">{item.email}</span>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.binding === "linked"
                              ? "success"
                              : item.binding === "pending"
                                ? "outline"
                                : "secondary"
                          }
                        >
                          {item.binding === "linked" && <CheckIcon />}
                          {t(($) => $.access.accountStates[item.binding])}
                        </Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {item.binding === "linked"
                          ? (item.linkedLabel ?? t(($) => $.access.notShared))
                          : "-"}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {item.binding === "linked"
                          ? (item.lastSigninLabel ?? t(($) => $.access.notShared))
                          : "-"}
                      </TableCell>
                      <TableCell>
                        {item.binding === "linked" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            isDisabled={!onAction || !item.canRemove}
                            aria-label={`${t(($) => $.access.unlink)} — ${item.name}`}
                            onPress={() => onAction?.({ kind: "unlink", account: item })}
                          >
                            {t(($) => $.access.unlink)}
                          </Button>
                        ) : (
                          <Button
                            variant={item.binding === "pending" ? "ghost" : "outline-subtle"}
                            size="sm"
                            isDisabled={!onAction || !item.canInvite}
                            aria-label={`${t(($) => (item.binding === "pending" ? $.access.resendInvitation : $.access.sendLinkInvitation))} — ${item.name}`}
                            onPress={() => onAction?.({ kind: "invite", account: item })}
                          >
                            {t(($) =>
                              item.binding === "pending"
                                ? $.access.resendInvitation
                                : $.access.sendLinkInvitation,
                            )}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter className="flex flex-wrap justify-between gap-x-3 gap-y-2 py-2.5 pt-2.5!">
              <p className="text-[0.8125rem] leading-[1.5] text-muted-foreground">
                <LockKeyholeIcon className="mr-1 inline-block size-4 align-[-3px]" />
                {t(($) => $.access.accountFooter)}
              </p>
              {accountPaging && <AccessPagination {...accountPaging} />}
            </CardFooter>
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
export interface AccessPaging {
  hasPrevious: boolean;
  hasNext: boolean;
  busy?: boolean;
  onPrevious: () => void;
  onNext: () => void;
}
function AccessPagination({ hasPrevious, hasNext, busy, onPrevious, onNext }: AccessPaging) {
  const { t } = useTranslation();
  if (!hasPrevious && !hasNext) return null;
  return (
    <Pagination aria-label={t(($) => $.access.pagination)} className="m-0 w-auto">
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious
            asButton
            text={false}
            size="icon-sm"
            aria-label={t(($) => $.people.previous)}
            isDisabled={busy || !hasPrevious}
            onPress={onPrevious}
          />
        </PaginationItem>
        <PaginationItem>
          <PaginationNext
            asButton
            text={false}
            size="icon-sm"
            aria-label={t(($) => $.people.next)}
            isDisabled={busy || !hasNext}
            onPress={onNext}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
