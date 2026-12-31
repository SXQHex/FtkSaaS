import { useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon, LinkIcon, MergeIcon, UploadIcon, UserPlusIcon } from "lucide-react";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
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
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Progress } from "@ftksaas/ui/components/progress";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";
import { cn } from "@ftksaas/ui/lib/utils";
import { formatDisplayNumber } from "../lib/display-number";
import { StateView } from "../features/states/state-view";
import { ReadRetryButton } from "./read-retry-button";

export interface PeopleRow {
  id: string;
  name: string;
  email: string | null;
  state: "active" | "inactive" | "none" | "unknown";
  entitlement: {
    label: string;
    available?: string;
    total?: string;
    low?: boolean;
    timedLabel?: string;
    timedExpired?: boolean;
  } | null;
  nextSession: string | null;
  nextLabel?: string;
  debt: string | null;
  debtLabel?: string;
  debtOutstanding?: boolean;
}
export type PeopleFilter = "all" | "active" | "inactive";

function PeopleRightsCell({ row }: { row: PeopleRow }) {
  const { t } = useTranslation();
  const entitlement = row.entitlement;
  if (!entitlement) {
    return <span className="text-muted-foreground">{t(($) => $.people.unknown)}</span>;
  }

  const { available, total, label, low, timedLabel, timedExpired } = entitlement;
  if (available === undefined || total === undefined) {
    return (
      <span className={cn(timedExpired && "text-muted-foreground")}>{timedLabel ?? label}</span>
    );
  }

  const limit = BigInt(total);
  const percentage = Number((BigInt(available) * 100n + limit / 2n) / limit);
  const ratio = `${formatDisplayNumber(BigInt(available))} / ${formatDisplayNumber(limit)}`;
  return (
    <>
      <div className="flex items-center gap-2 leading-normal tabular-nums">
        <Progress
          className="w-14 shrink-0 **:data-[slot=progress-track]:h-1 **:data-[slot=progress-indicator]:rounded-full"
          aria-label={t(($) => $.people.entitlementFor, { name: row.name })}
          valueLabel={ratio}
          value={percentage}
        />
        <span className="wrap-normal">{ratio}</span>
        {low && (
          <Badge className="ms-1 shrink-0" variant="outline">
            {t(($) => $.people.low)}
          </Badge>
        )}
      </div>
      {timedLabel && <span className="text-muted-foreground">{timedLabel}</span>}
    </>
  );
}

// Page composition only. Membership, balances and invitation outcomes are supplied
// by their scoped readers; this view never derives them from fixture/demo rules.
export function PeopleView({
  rows,
  state,
  refreshing = false,
  replacing = false,
  search,
  filter,
  showMemberSummary,
  selectedId,
  packageLabel,
  onPackageRetry,
  activeSummary,
  onCapacityRetry,
  hasPrevious,
  hasNext,
  onSearch,
  onFilter,
  onSelect,
  onPrevious,
  onNext,
  onRetry,
  actions,
  onInvite,
  mergeCount,
  onMergeCountRetry,
  onProfile,
  profileHref,
  allocation,
  filterUnavailable = false,
  interactionLocked = false,
  noticeContent,
}: {
  rows: PeopleRow[];
  state: "loading" | "ready" | "error";
  /** Rows stay visible while a background read replaces them. */
  refreshing?: boolean;
  /** The rows still answer the previous filter, search or page. */
  replacing?: boolean;
  search: string;
  filter: PeopleFilter;
  showMemberSummary: boolean;
  selectedId?: string;
  activeSummary?: string;
  packageLabel?: string;
  /** Each present only while its own value could not be read. */
  onPackageRetry?: () => void;
  onCapacityRetry?: () => void;
  onMergeCountRetry?: () => void;
  onRetry?: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
  onSearch: (value: string) => void;
  onFilter?: (value: PeopleFilter) => void;
  onSelect: (id: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  /** Only the actions this person may use are present. */
  actions: { invitations?: string; merge?: string; import?: () => void };
  onInvite?: () => void;
  mergeCount?: number;
  onProfile: (id: string) => void;
  profileHref: (id: string) => string;
  /** Absent without the sale permission; the button is then not offered. */
  allocation?: { onAllocate?: (id: string) => void };
  filterUnavailable?: boolean;
  interactionLocked?: boolean;
  noticeContent?: ReactNode;
}) {
  const { t } = useTranslation();
  const mergeCountId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const mergeCountLabel = mergeCount === undefined ? undefined : formatDisplayNumber(mergeCount);
  const selected = rows.find((row) => row.id === selectedId);
  const filtersApplied = Boolean(search.trim()) || filter !== "all";
  const listState =
    state === "ready" ? (filtersApplied || hasPrevious ? "noResults" : "empty") : state;
  const inviteInEmptyState = listState === "empty" && rows.length === 0 && !!onInvite;
  const unknown = t(($) => $.people.unknown);
  const status = (row: PeopleRow) => t(($) => $.people.states[row.state]);
  const initial = (row: PeopleRow) =>
    row.name
      .split(/\s+/u)
      .slice(0, 2)
      .map((part) => part[0])
      .join("");
  const details = selected && (
    <>
      <div className="flex items-center gap-3">
        <Avatar className="size-16 after:mix-blend-normal dark:after:mix-blend-normal">
          <AvatarFallback className="text-xl" aria-hidden="true">
            {initial(selected)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <h2 className="text-base font-semibold wrap-break-word">{selected.name}</h2>
          <Badge variant={selected.state === "active" ? "outline" : "secondary"} className="mt-1">
            {status(selected)}
          </Badge>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm leading-normal [&_dt]:text-muted-foreground [&_dd]:min-w-0 [&_dd]:wrap-break-word">
        <dt>{t(($) => $.people.entitlement)}</dt>
        <dd className="flex items-center gap-1 *:data-[slot=button]:-my-1.5">
          {packageLabel ?? selected.entitlement?.label ?? unknown}
          {onPackageRetry && <ReadRetryButton onPress={onPackageRetry} />}
        </dd>
        <dt>{t(($) => $.people.nextShort)}</dt>
        <dd className="tabular-nums" title={selected.nextSession ?? undefined}>
          {selected.nextLabel ?? selected.nextSession ?? unknown}
        </dd>
        <dt>{t(($) => $.people.debt)}</dt>
        <dd
          data-outstanding={selected.debtOutstanding || undefined}
          className="tabular-nums data-[outstanding=true]:font-medium data-[outstanding=true]:text-[color-mix(in_oklab,var(--destructive),var(--foreground)_10%)]"
        >
          {selected.debtLabel ?? selected.debt ?? unknown}
        </dd>
        <dt>{t(($) => $.people.email)}</dt>
        <dd>{selected.email ?? t(($) => $.people.contactHidden)}</dd>
      </dl>
    </>
  );
  const detailActions = selected && (
    <>
      {allocation && (
        <Button
          variant="outline-subtle"
          size="sm"
          isDisabled={!allocation.onAllocate}
          onPress={() => allocation.onAllocate?.(selected.id)}
        >
          {t(($) => $.people.allocate)}
        </Button>
      )}
      <LinkButton size="sm" href={profileHref(selected.id)}>
        {t(($) => $.people.profile)}
      </LinkButton>
    </>
  );
  return (
    <div
      className="flex w-full min-w-0 max-w-304 flex-col gap-4 text-sm leading-normal"
      inert={interactionLocked}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold text-balance tracking-[-0.02em]">
            {t(($) => $.people.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.people.description)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {actions.invitations && (
            <LinkButton variant="outline-subtle" href={actions.invitations}>
              <LinkIcon />
              {t(($) => $.people.invitations)}
            </LinkButton>
          )}
          {mergeCountLabel !== undefined && (
            <span id={mergeCountId} hidden>
              {t(($) => $.people.mergePendingCount, { total: mergeCountLabel })}
            </span>
          )}
          {actions.merge && (
            <LinkButton
              variant="outline-subtle"
              href={actions.merge}
              aria-describedby={mergeCountLabel === undefined ? undefined : mergeCountId}
            >
              <MergeIcon />
              {t(($) => $.people.merge)}
              {mergeCountLabel !== undefined && (
                <Badge variant="counter" aria-hidden="true">
                  {mergeCountLabel}
                </Badge>
              )}
            </LinkButton>
          )}
          {onMergeCountRetry && <ReadRetryButton onPress={onMergeCountRetry} />}
          {actions.import && (
            <Button variant="outline-subtle" onPress={actions.import}>
              <UploadIcon />
              {t(($) => $.people.import)}
            </Button>
          )}
          {onInvite && !inviteInEmptyState && (
            <Button onPress={onInvite}>
              <UserPlusIcon />
              {t(($) => $.people.invite)}
            </Button>
          )}
        </div>
      </div>
      {noticeContent}
      {filterUnavailable && (
        <p className="text-xs text-muted-foreground">{t(($) => $.people.filterUnavailable)}</p>
      )}
      <div className="grid min-w-0 items-start gap-4 min-[1181px]:grid-cols-[minmax(0,1fr)_22rem]">
        <Card className="min-w-0 gap-0 pt-0">
          <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <InputGroup variant="outline-subtle" className="w-full min-[901px]:max-w-56">
              <InputGroupAddon className="ps-2.5">
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                id="people-directory-search"
                ref={searchInput}
                aria-label={t(($) => $.people.search)}
                placeholder={t(($) => $.people.search)}
                value={search}
                onChange={(event) => onSearch(event.target.value)}
                autoComplete="off"
              />
            </InputGroup>
            <ToggleGroup
              variant="segmented"
              size="segmented"
              spacing={0.5}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={new Set([filter])}
              onSelectionChange={(keys) => onFilter?.(String([...keys][0]) as PeopleFilter)}
              aria-label={t(($) => $.people.status)}
            >
              <ToggleGroupItem id="all">{t(($) => $.people.all)}</ToggleGroupItem>
              <ToggleGroupItem id="active" isDisabled={filterUnavailable}>
                {t(($) => $.people.states.active)}
              </ToggleGroupItem>
              <ToggleGroupItem id="inactive" isDisabled={filterUnavailable}>
                {t(($) => $.people.states.inactive)}
              </ToggleGroupItem>
            </ToggleGroup>
            {onRetry && (
              <ReadRetryButton
                isDisabled={interactionLocked}
                onPress={() => {
                  // The icon leaves once the list is read; the filter keeps the focus.
                  searchInput.current?.focus();
                  onRetry();
                }}
              />
            )}
          </CardHeader>
          <CardContent
            className="min-w-0 px-0 pb-1 *:data-[slot=table-container]:@container *:data-[slot=table-container]:px-(--card-spacing)"
            aria-busy={state === "loading" || refreshing}
          >
            <Table
              aria-label={t(($) => $.people.title)}
              className={cn("min-w-136 table-fixed", replacing && "opacity-60")}
              scrollRegionLabel={t(($) => $.people.title)}
              selectionMode={showMemberSummary ? "single" : "none"}
              selectionBehavior="replace"
              selectedKeys={showMemberSummary && selectedId ? [selectedId] : []}
              onRowAction={showMemberSummary ? undefined : (id) => onProfile(String(id))}
              onSelectionChange={(keys) => {
                if (keys === "all") return;
                const id = [...keys][0];
                if (id !== undefined) onSelect(String(id));
              }}
            >
              <TableHeader className="**:data-[slot=table-head]:leading-normal">
                <TableHead isRowHeader className="w-[32%] min-[1181px]:w-[34.08%]">
                  {t(($) => $.people.member)}
                </TableHead>
                <TableHead className="w-[10.75%] min-[1181px]:w-[10.28%]">
                  {t(($) => $.people.status)}
                </TableHead>
                <TableHead className="w-[32.35%] min-[1181px]:w-[31.83%]">
                  {t(($) => $.people.entitlement)}
                </TableHead>
                <TableHead className="w-[16.18%] min-[1181px]:w-[15.49%]">
                  {t(($) => $.people.nextSession)}
                </TableHead>
                <TableHead className="last:pr-3 last:text-left">
                  {t(($) => $.people.debt)}
                </TableHead>
              </TableHeader>
              <TableBody
                items={state === "ready" ? rows : []}
                renderEmptyState={() =>
                  listState === "error" ? (
                    <p role="alert" className="py-5 text-center text-muted-foreground">
                      {t(($) => $.people.readError)}
                    </p>
                  ) : (
                    <div className="sticky inset-s-0 w-[100cqi] max-w-full">
                      <StateView
                        kind={listState}
                        compact
                        showLoadingHeading={false}
                        loadingDelayMs={400}
                        title={
                          listState === "empty"
                            ? t(($) => $.people.emptyDirectoryTitle)
                            : listState === "loading"
                              ? t(($) => $.people.loading)
                              : undefined
                        }
                        description={
                          listState === "empty"
                            ? t(($) => $.people.emptyDirectoryDescription)
                            : undefined
                        }
                        actions={
                          listState === "noResults" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              isDisabled={interactionLocked}
                              onPress={() => {
                                searchInput.current?.focus();
                                if (filtersApplied) {
                                  onSearch("");
                                  onFilter?.("all");
                                } else onPrevious();
                              }}
                            >
                              {t(($) => (filtersApplied ? $.states.clear : $.people.previous))}
                            </Button>
                          ) : listState === "empty" && onInvite ? (
                            <Button size="sm" isDisabled={interactionLocked} onPress={onInvite}>
                              {t(($) => $.people.invite)}
                            </Button>
                          ) : undefined
                        }
                      />
                    </div>
                  )
                }
              >
                {(row) => (
                  <TableRow
                    id={row.id}
                    textValue={row.name}
                    className={cn(
                      "cursor-pointer hover:bg-muted/60 data-selected:bg-accent data-selected:hover:bg-accent",
                      !showMemberSummary && row.id === selectedId && "bg-accent hover:bg-accent",
                    )}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <Avatar
                          size="sm"
                          className="after:mix-blend-normal dark:after:mix-blend-normal"
                        >
                          <AvatarFallback className="text-[0.625rem]!" aria-hidden="true">
                            {initial(row)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="grid min-w-0 leading-[1.3]">
                          <span>{row.name}</span>
                          {row.email && (
                            <span className="truncate text-xs leading-[1.3] text-muted-foreground">
                              {row.email}
                            </span>
                          )}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={row.state === "active" ? "outline" : "secondary"}>
                        {status(row)}
                      </Badge>
                    </TableCell>
                    <TableCell className="wrap-anywhere whitespace-normal">
                      <PeopleRightsCell row={row} />
                    </TableCell>
                    <TableCell className="wrap-anywhere whitespace-normal tabular-nums">
                      <span
                        className={row.nextLabel === "-" ? "text-muted-foreground" : undefined}
                        title={row.nextSession ?? undefined}
                      >
                        {row.nextLabel ?? row.nextSession ?? unknown}
                      </span>
                    </TableCell>
                    <TableCell
                      data-outstanding={row.debtOutstanding || undefined}
                      className="wrap-anywhere whitespace-normal tabular-nums last:pr-3 last:text-left data-[outstanding=true]:font-medium data-[outstanding=true]:text-[color-mix(in_oklab,var(--destructive),var(--foreground)_10%)]"
                    >
                      <span className={row.debtLabel === "-" ? "text-muted-foreground" : undefined}>
                        {row.debtLabel ?? row.debt ?? unknown}
                      </span>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
          <CardFooter className="flex flex-wrap justify-between gap-x-3 gap-y-2 border-t py-2.5 pt-2.5!">
            <p
              className="text-[0.8125rem] leading-normal text-muted-foreground tabular-nums max-[420px]:basis-full"
              role="status"
            >
              {[
                state === "ready" && t(($) => $.people.shown, { count: rows.length }),
                activeSummary,
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
            {onCapacityRetry && <ReadRetryButton onPress={onCapacityRetry} />}
            <Pagination aria-label={t(($) => $.people.pagination)} className="m-0 w-auto">
              <PaginationContent className="gap-2">
                <PaginationItem>
                  <PaginationPrevious
                    asButton
                    text={false}
                    aria-label={t(($) => $.people.previous)}
                    variant="outline-subtle"
                    size="icon-sm"
                    className="size-8"
                    isDisabled={!hasPrevious || state === "loading" || refreshing}
                    onPress={onPrevious}
                  />
                </PaginationItem>
                <PaginationItem>
                  <PaginationNext
                    asButton
                    text={false}
                    aria-label={t(($) => $.people.next)}
                    variant="outline-subtle"
                    size="icon-sm"
                    className="size-8"
                    isDisabled={!hasNext || state === "loading" || refreshing}
                    onPress={onNext}
                  />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </CardFooter>
        </Card>
        <aside
          aria-label={t(($) => $.people.summary)}
          className="sticky top-18 hidden min-w-0 min-[1181px]:block"
        >
          <Card className="gap-0 pt-0">
            <CardContent className="pt-3.5 pb-4">
              {details ?? (
                <p className="py-5 text-center text-muted-foreground">
                  {t(($) => $.people.selectPerson)}
                </p>
              )}
            </CardContent>
            {selected && (
              <CardFooter className="flex flex-wrap justify-between gap-2 border-t py-2.5 pt-2.5!">
                {detailActions}
              </CardFooter>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
