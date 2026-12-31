import { useId, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftIcon,
  BanIcon,
  CheckIcon,
  PencilIcon,
  PlayIcon,
  UserPlusIcon,
  SearchIcon,
  type LucideIcon,
} from "lucide-react";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Spinner } from "@ftksaas/ui/components/spinner";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { PendingButton } from "./completion-notice";
import { ReadRetryButton } from "./read-retry-button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Badge } from "@ftksaas/ui/components/badge";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ftksaas/ui/components/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@ftksaas/ui/components/input-group";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Field, FieldLabel, FieldGroup } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { Tooltip, TooltipTrigger } from "@ftksaas/ui/components/tooltip";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import type {
  AttendanceResult,
  ReservationView,
  SeatOfferView,
  SessionCapacityView,
} from "@ftksaas/api-contracts";
import { SessionDetailSummary, SessionPersonAvatar } from "./session-detail-summary";
import { cn } from "@ftksaas/ui/lib/utils";

function SessionDetailIconButton({
  label,
  icon: Icon,
  isDisabled,
  pending = false,
  ...props
}: Pick<ComponentProps<typeof Button>, "variant" | "size" | "isDisabled" | "onPress"> & {
  label: string;
  pending?: boolean;
  icon: LucideIcon;
}) {
  const button = (
    <Button aria-label={label} isDisabled={isDisabled} {...props}>
      {pending ? <Spinner /> : <Icon />}
    </Button>
  );
  return isDisabled ? (
    button
  ) : (
    <TooltipTrigger>
      {button}
      <Tooltip>{label}</Tooltip>
    </TooltipTrigger>
  );
}

type SectionReadState = "loading" | "unread" | "ready";

export function SectionLoading() {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex flex-col gap-2 pb-2">
      <span className="sr-only">{t(($) => $.sessionDetail.loading)}</span>
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  );
}

export function SessionCursorButtons({
  previous,
  next,
  disabled,
  label,
}: {
  previous?: () => void;
  next?: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const { t } = useTranslation();
  if (!previous && !next) return null;
  return (
    <Pagination
      aria-label={label ?? t(($) => $.sessionDetail.pagination)}
      className="m-0 w-auto justify-start"
    >
      <PaginationContent>
        {previous && (
          <PaginationItem>
            <PaginationPrevious
              asButton
              text={false}
              variant="outline-surface"
              aria-label={t(($) => $.sessionDetail.previous)}
              isDisabled={disabled}
              onPress={previous}
            />
          </PaginationItem>
        )}
        {next && (
          <PaginationItem>
            <PaginationNext
              asButton
              text={false}
              variant="outline-surface"
              aria-label={t(($) => $.sessionDetail.next)}
              isDisabled={disabled}
              onPress={next}
            />
          </PaginationItem>
        )}
      </PaginationContent>
    </Pagination>
  );
}

export interface SessionPersonRow {
  id: string;
  name: string;
  category: string;
  rights: { label: string; detail?: string };
  reservation: string;
  reservationState: ReservationView["state"];
  attendance?: string;
  onCancel?: () => void;
}
export interface SessionWaitRow {
  id: string;
  position: string;
  name: string;
  details: string;
  joined: string;
  state: string;
  replyBy?: string;
  blockReason?: string;
  action?: ReactNode;
}
export interface SessionOfferRow {
  id: string;
  name: string;
  state: string;
  offerState: Exclude<SeatOfferView["state"], "active"> | "left" | "closed";
  resolvedAt: string;
  note?: string;
}
export function SessionDetailView({
  title,
  onRetry,
  tab,
  onTab,
  badges,
  facts,
  capacity,
  instructors,
  scheduleHref,
  actions,
  participants,
  participantCount,
  attendance,
  waitlist,
  waitlistCount,
  offers,
  fallback,
  overlays,
}: {
  title: string;
  /** Set when the last read of the session failed. */
  onRetry?: () => void;
  tab: "participants" | "attendance" | "waitlist";
  onTab: (tab: "participants" | "attendance" | "waitlist") => void;
  badges: string[];
  /** A value still being read is left out. */
  facts: { label: string; value?: string; onRetry?: () => void }[];
  capacity: SessionCapacityView;
  instructors: { id: string; name: string }[];
  scheduleHref: string;
  actions?: {
    cancel?: () => void;
    edit?: () => void;
    start?: () => void;
    instructor?: () => void;
    locked?: boolean;
  };
  participants: ReactNode;
  participantCount?: number;
  attendance: ReactNode;
  waitlist: ReactNode;
  waitlistCount?: number;
  offers?: ReactNode;
  fallback?: ReactNode;
  overlays?: ReactNode;
}) {
  const { t } = useTranslation();
  const detail = (
    <div className="flex w-full min-w-0 max-w-304 flex-col gap-4">
      <div className="flex min-w-0 flex-col items-start gap-2">
        <LinkButton
          href={scheduleHref}
          variant="muted-link"
          size="sm"
          className="min-h-5 gap-1.5 border-0 px-0 py-0 has-data-[icon=inline-start]:pl-0"
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t(($) => $.sessionDetail.back)}
        </LinkButton>
        <header className="flex w-full flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] wrap-anywhere">
                {title}
              </h1>
              {onRetry && <ReadRetryButton onPress={onRetry} />}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {badges.map((badge, i) => (
                <Badge key={`${i}:${badge}`} variant={i ? "secondary" : "outline"}>
                  {badge}
                </Badge>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive-outline-subtle"
              className="has-data-[icon=inline-start]:pl-4"
              isDisabled={actions?.locked || !actions?.cancel}
              onPress={actions?.cancel}
            >
              <BanIcon data-icon="inline-start" />
              {t(($) => $.sessionDetail.cancelSession)}
            </Button>
            <Button
              variant="outline-subtle"
              className="has-data-[icon=inline-start]:pl-4"
              isDisabled={actions?.locked || !actions?.edit}
              onPress={actions?.edit}
            >
              <PencilIcon data-icon="inline-start" />
              {t(($) => $.sessionDetail.editSession)}
            </Button>
            <Button
              className="has-data-[icon=inline-start]:pl-4"
              isDisabled={actions?.locked || !actions?.start}
              onPress={actions?.start}
            >
              <PlayIcon data-icon="inline-start" />
              {t(($) => $.sessionDetail.startAttendance)}
            </Button>
          </div>
        </header>
        {offers}
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          <dl className="grid grid-cols-2 gap-px bg-border min-[901px]:grid-cols-4">
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0 bg-card px-(--card-spacing) py-3">
                <dt className="text-xs leading-normal text-muted-foreground">{fact.label}</dt>
                <dd className="mt-0.5 flex items-center gap-1 leading-normal font-medium tabular-nums wrap-anywhere">
                  {fact.value ?? <Skeleton className="my-0.5 h-4 w-20" />}
                  {fact.onRetry && <ReadRetryButton onPress={fact.onRetry} />}
                </dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <div className="grid min-w-0 items-start gap-4 min-[901px]:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="min-w-0 gap-0 pb-0">
          <Tabs
            selectedKey={tab}
            onSelectionChange={(key) => {
              if (key === "participants" || key === "attendance" || key === "waitlist") onTab(key);
            }}
            keyboardActivation="manual"
            className="min-w-0 gap-0"
          >
            <CardHeader className="min-w-0 border-b [.border-b]:pb-3">
              <div className="-m-1 min-w-0 overflow-x-auto p-1 max-[900px]:-me-4">
                <TabsList
                  variant="segmented"
                  aria-label={t(($) => $.sessionDetail.sections)}
                  className="w-max min-w-0 max-w-full rounded-lg"
                >
                  <TabsTrigger
                    className="group-data-[variant=segmented]/tabs-list:gap-2.5 group-data-[variant=segmented]/tabs-list:rounded-md forced-colors:data-selected:outline-2 max-[380px]:group-data-[variant=segmented]/tabs-list:px-2"
                    id="participants"
                  >
                    {t(($) => $.sessionDetail.participants)}
                    {participantCount !== undefined && (
                      <Badge
                        variant="secondary"
                        className="h-4.5 min-w-5 justify-center px-1 text-[0.6875rem] text-foreground tabular-nums"
                        aria-hidden="true"
                      >
                        {participantCount}
                      </Badge>
                    )}
                  </TabsTrigger>
                  <TabsTrigger
                    className="group-data-[variant=segmented]/tabs-list:rounded-md forced-colors:data-selected:outline-2 max-[380px]:group-data-[variant=segmented]/tabs-list:px-2"
                    id="attendance"
                  >
                    {t(($) => $.sessionDetail.attendance)}
                  </TabsTrigger>
                  <TabsTrigger
                    className="min-w-0 text-center whitespace-normal group-data-[variant=segmented]/tabs-list:shrink group-data-[variant=segmented]/tabs-list:gap-2.5 group-data-[variant=segmented]/tabs-list:rounded-md forced-colors:data-selected:outline-2 max-[380px]:group-data-[variant=segmented]/tabs-list:px-2 min-[901px]:whitespace-nowrap"
                    id="waitlist"
                  >
                    {t(($) => $.sessionDetail.waitlist)}
                    {waitlistCount !== undefined && (
                      <Badge
                        variant="secondary"
                        className="h-4.5 min-w-5 justify-center px-1 text-[0.6875rem] text-foreground tabular-nums"
                        aria-hidden="true"
                      >
                        {waitlistCount}
                      </Badge>
                    )}
                  </TabsTrigger>
                </TabsList>
              </div>
            </CardHeader>
            <TabsContent id="participants">{participants}</TabsContent>
            <TabsContent id="attendance">{attendance}</TabsContent>
            <TabsContent id="waitlist">{waitlist}</TabsContent>
          </Tabs>
        </Card>
        <SessionDetailSummary
          capacity={capacity}
          instructors={instructors}
          locked={actions?.locked}
          onChangeInstructor={actions?.instructor}
        />
      </div>
    </div>
  );
  return (
    <>
      {fallback ?? detail}
      {overlays}
    </>
  );
}

export function SessionParticipants({
  rows,
  counts,
  replacing = false,
  state,
  onRetry,
  search,
  onSearch,
  onQuery,
  onAdd,
  locked,
  notice,
  pagination,
  filteredPerson,
  onClear,
}: {
  rows: SessionPersonRow[];
  counts?: { active: number; cancelled: number };
  /** Earlier rows stay, dimmed, until the requested ones arrive. */
  replacing?: boolean;
  state: SectionReadState;
  onRetry?: () => void;
  search: string;
  onSearch: (value: string) => void;
  onQuery: () => void;
  onAdd?: () => void;
  locked?: boolean;
  notice?: ReactNode;
  pagination?: ReactNode;
  filteredPerson?: string;
  onClear?: () => void;
}) {
  const { t } = useTranslation(),
    searchHint = useId();
  return (
    <div className="flex min-w-0 flex-col">
      <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onQuery();
          }}
          className="min-w-0 basis-full min-[901px]:w-56 min-[901px]:basis-auto"
        >
          <p id={searchHint} className="sr-only">
            {t(($) => $.sessionDetail.participantScope)}
          </p>
          <InputGroup variant="outline">
            <InputGroupAddon>
              <InputGroupButton
                type="submit"
                size="icon-xs"
                isDisabled={locked}
                aria-label={t(($) => $.sessionDetail.search)}
              >
                <SearchIcon aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
            <InputGroupInput
              aria-label={t(($) => $.sessionDetail.personSearch)}
              aria-describedby={searchHint}
              placeholder={t(($) => $.sessionDetail.personSearch)}
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              disabled={locked}
            />
          </InputGroup>
        </form>
        {(counts || onRetry) && (
          <div className="flex items-center gap-1 text-[0.8125rem] text-muted-foreground tabular-nums">
            {counts ? (
              <p>{t(($) => $.sessionDetail.participantCounts, counts)}</p>
            ) : (
              state === "unread" && <p>{t(($) => $.sessionDetail.participantsUnread)}</p>
            )}
            {onRetry && <ReadRetryButton onPress={onRetry} />}
          </div>
        )}
        <Button
          variant="outline-subtle"
          size="sm"
          className="ms-auto has-data-[icon=inline-start]:pl-3"
          isDisabled={locked || !onAdd}
          onPress={onAdd}
        >
          <UserPlusIcon data-icon="inline-start" />
          {t(($) => $.sessionDetail.addParticipant)}
        </Button>
      </CardContent>
      <CardContent className="min-w-0 pb-2 pe-0 min-[901px]:pe-(--card-spacing)">
        {filteredPerson && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {t(($) => $.sessionDetail.filteredPerson, { name: filteredPerson })}
            </Badge>
            <Button size="sm" variant="ghost" isDisabled={locked} onPress={onClear}>
              {t(($) => $.sessionDetail.clearPerson)}
            </Button>
          </div>
        )}
        <div className="empty:hidden mb-3 pe-(--card-spacing) min-[901px]:pe-0">{notice}</div>
        {state === "loading" && <SectionLoading />}
        <Table
          aria-label={t(($) => $.sessionDetail.participants)}
          scrollRegionLabel={t(($) => $.sessionDetail.participants)}
          className={cn("min-w-136", state !== "ready" && "hidden", replacing && "opacity-60")}
        >
          <TableHeader className="**:data-[slot=table-head]:leading-normal">
            <TableHead isRowHeader className="w-26 min-w-26 min-[901px]:w-36">
              {t(($) => $.sessionDetail.person)}
            </TableHead>
            <TableHead className="w-16 min-[901px]:w-21.5">
              {t(($) => $.sessionDetail.category)}
            </TableHead>
            <TableHead>{t(($) => $.sessionDetail.rights)}</TableHead>
            <TableHead>{t(($) => $.sessionDetail.reservation)}</TableHead>
            <TableHead>{t(($) => $.sessionDetail.attendance)}</TableHead>
          </TableHeader>
          <TableBody
            renderEmptyState={() => (
              <Empty>
                <EmptyDescription>{t(($) => $.sessionDetail.emptyParticipants)}</EmptyDescription>
              </Empty>
            )}
          >
            {rows.map((row) => (
              <TableRow
                key={row.id}
                id={row.id}
                data-cancelled={row.reservationState === "cancelled" || undefined}
                className="data-cancelled:text-muted-foreground"
              >
                <TableCell className="py-3">
                  <div className="flex items-center gap-2.5">
                    <SessionPersonAvatar name={row.name} />
                    {row.rights.detail || row.onCancel ? (
                      <DialogTrigger>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-6 justify-start border-0 p-0 font-normal whitespace-nowrap"
                          aria-label={t(($) => $.sessionDetail.participantDetails, {
                            name: row.name,
                          })}
                          isDisabled={locked}
                        >
                          <span>{row.name}</span>
                        </Button>
                        <Dialog showCloseButton={false}>
                          <DialogHeader>
                            <DialogTitle>
                              {t(($) => $.sessionDetail.participantDetails, { name: row.name })}
                            </DialogTitle>
                            <DialogDescription>
                              {row.rights.detail ?? row.rights.label}
                            </DialogDescription>
                          </DialogHeader>
                          <DialogFooter>
                            {row.onCancel && (
                              <DialogClose variant="destructive" onPress={row.onCancel}>
                                {t(($) => $.sessionDetail.cancelReservation, { name: row.name })}
                              </DialogClose>
                            )}
                            <DialogClose>{t(($) => $.sessionDetail.close)}</DialogClose>
                          </DialogFooter>
                        </Dialog>
                      </DialogTrigger>
                    ) : (
                      <span>{row.name}</span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="py-2">{row.category}</TableCell>
                <TableCell className="w-[38%] min-w-48 py-1 text-muted-foreground">
                  {row.rights.label}
                </TableCell>
                <TableCell className="py-2">
                  <Badge variant={row.reservationState === "cancelled" ? "secondary" : "outline"}>
                    {row.reservation}
                  </Badge>
                </TableCell>
                <TableCell className="py-2">
                  {row.attendance ? (
                    <Badge variant="secondary">{row.attendance}</Badge>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
      {pagination && (
        <CardFooter className="flex-wrap gap-2 [.border-t]:pt-2.5">{pagination}</CardFooter>
      )}
    </div>
  );
}

export interface SessionAttendanceRow {
  id: string;
  name: string;
  result: AttendanceResult;
  protected: boolean;
  detail?: string;
  canBlock?: boolean;
  readOnly?: boolean;
  pending?: boolean;
}
export function SessionAttendance({
  rows,
  startedAt,
  closed,
  incomplete,
  editing,
  reason,
  onReason,
  onResult,
  onSaveRow,
  savingRow,
  previewing = false,
  onBlock,
  onEdit,
  onCancel,
  onPreview,
  onClose,
  notice,
  locked,
  correction,
  unavailable = false,
  markingStyle = "select",
  audience = "management",
  showFooter = true,
}: {
  rows: SessionAttendanceRow[];
  startedAt?: string;
  closed: boolean;
  incomplete: boolean;
  editing: boolean;
  reason: string;
  onReason: (reason: string) => void;
  onResult?: (id: string, value: AttendanceResult) => void;
  onSaveRow?: (id: string) => void;
  /** Sonucu kaydedilen satır. */
  savingRow?: string;
  previewing?: boolean;
  onBlock?: (id: string) => void;
  onEdit?: () => void;
  onCancel?: () => void;
  onPreview?: () => void;
  onClose?: () => void;
  notice?: ReactNode;
  locked?: boolean;
  correction?: ReactNode;
  unavailable?: boolean;
  markingStyle?: "select" | "segmented";
  audience?: "management" | "instructor";
  showFooter?: boolean;
}) {
  const { t } = useTranslation(),
    reasonId = useId(),
    incompleteId = useId();
  const management = audience === "management";
  return (
    <div className="flex min-w-0 flex-col">
      <CardContent className={cn("flex min-w-0 flex-col", management ? "pb-2" : "gap-3 py-3")}>
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-3 text-[0.8125rem] text-muted-foreground",
            management ? "gap-y-2 py-3 leading-normal" : "gap-y-1",
          )}
        >
          <p>
            {startedAt
              ? t(($) => $.sessionDetail.attendanceStarted, { date: startedAt })
              : t(($) => $.sessionDetail.attendanceNote)}
          </p>
          {!!rows.length && !unavailable && (
            <p className="ms-auto tabular-nums">
              {t(($) => $.sessionDetail.attendanceCounts, {
                present: rows.filter((row) => row.result === "attended").length,
                absent: rows.filter((row) => row.result === "no_show").length,
                unmarked: rows.filter((row) => row.result === "unmarked").length,
              })}
            </p>
          )}
        </div>
        <div className={cn("empty:hidden", management && "mb-3")}>{notice}</div>
        <ItemGroup className="has-data-[size=xs]:gap-0">
          {rows.map((row) => {
            const segmented = markingStyle === "segmented" && !closed && row.result !== "blocked";
            return (
              <Item
                key={row.id}
                role="listitem"
                size="xs"
                className="gap-x-2.5 gap-y-2 rounded-none border-0 border-t border-t-border px-0"
              >
                <SessionPersonAvatar name={row.name} />
                <ItemContent>
                  <ItemTitle>{row.name}</ItemTitle>
                  {row.detail && <ItemDescription>{row.detail}</ItemDescription>}
                  {row.protected && (
                    <ItemDescription>{t(($) => $.sessionDetail.protected)}</ItemDescription>
                  )}
                </ItemContent>
                <ItemActions className="max-w-full flex-wrap">
                  {segmented ? (
                    <ToggleGroup
                      aria-label={t(($) => $.sessionDetail.attendanceResult, { name: row.name })}
                      className="gap-0.5"
                      variant="segmented"
                      size="segmented"
                      selectionMode="single"
                      disallowEmptySelection
                      selectedKeys={row.result === "unmarked" ? [] : [row.result]}
                      isDisabled={locked || !onResult || row.readOnly}
                      onSelectionChange={(keys) => {
                        const [result] = keys;
                        if (result === "attended" || result === "no_show")
                          onResult?.(row.id, result);
                      }}
                    >
                      <ToggleGroupItem id="attended" className="h-6.5 px-2.5 text-[0.8125rem]">
                        {t(($) => $.sessionDetail.present)}
                      </ToggleGroupItem>
                      <ToggleGroupItem id="no_show" className="h-6.5 px-2.5 text-[0.8125rem]">
                        {t(($) => $.sessionDetail.absent)}
                      </ToggleGroupItem>
                    </ToggleGroup>
                  ) : (
                    <NativeSelect
                      size="sm"
                      aria-label={t(($) => $.sessionDetail.attendanceResult, { name: row.name })}
                      value={row.result}
                      disabled={locked || !onResult || row.readOnly || (closed && !editing)}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (
                          value === "unmarked" ||
                          value === "attended" ||
                          value === "no_show" ||
                          value === "blocked"
                        )
                          onResult?.(row.id, value);
                      }}
                    >
                      <NativeSelectOption value="unmarked" disabled>
                        {t(($) => $.sessionDetail.unmarked)}
                      </NativeSelectOption>
                      <NativeSelectOption value="attended">
                        {t(($) => $.sessionDetail.present)}
                      </NativeSelectOption>
                      <NativeSelectOption value="no_show">
                        {t(($) => $.sessionDetail.absent)}
                      </NativeSelectOption>
                      <NativeSelectOption value="blocked" disabled={!row.canBlock}>
                        {t(($) => $.sessionDetail.blocked)}
                      </NativeSelectOption>
                    </NativeSelect>
                  )}
                  {!closed && (!segmented || (onSaveRow && row.pending)) && (
                    <SessionDetailIconButton
                      size="icon-sm"
                      variant="outline-surface"
                      label={t(($) => $.sessionDetail.mark, { name: row.name })}
                      icon={CheckIcon}
                      pending={savingRow === row.id}
                      isDisabled={
                        locked ||
                        !onSaveRow ||
                        row.readOnly ||
                        !["attended", "no_show"].includes(row.result)
                      }
                      onPress={() => onSaveRow?.(row.id)}
                    />
                  )}
                  {!closed && row.canBlock && (
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={locked || !onBlock || row.readOnly}
                      onPress={() => onBlock?.(row.id)}
                    >
                      {t(($) => $.sessionDetail.blockAttendance)}
                    </Button>
                  )}
                </ItemActions>
              </Item>
            );
          })}
        </ItemGroup>
        {!rows.length && !unavailable && (
          <Empty>
            <EmptyDescription>{t(($) => $.sessionDetail.attendanceEmpty)}</EmptyDescription>
          </Empty>
        )}
        {editing && (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={reasonId}>
                {t(($) => $.sessionDetail.correctionReason)}
              </FieldLabel>
              <Textarea
                id={reasonId}
                value={reason}
                onChange={(event) => onReason(event.target.value)}
                disabled={locked}
              />
            </Field>
          </FieldGroup>
        )}
        {correction}
      </CardContent>
      <CardFooter
        className={cn(
          "flex-wrap justify-between gap-x-3 [.border-t]:pt-2.5",
          management ? "gap-y-2" : "gap-y-3",
        )}
        hidden={!showFooter}
      >
        <p
          id={incomplete ? incompleteId : undefined}
          className={cn(
            "text-muted-foreground",
            management ? "text-[0.8125rem] leading-normal" : "text-xs",
          )}
        >
          {incomplete
            ? t(($) => $.sessionDetail.incompleteAttendance)
            : t(($) => $.sessionDetail.attendanceEffect)}
        </p>
        <div className="flex flex-wrap gap-2">
          {closed ? (
            editing ? (
              <>
                <Button variant="outline" isDisabled={locked} onPress={onCancel}>
                  {t(($) => $.sessionDetail.cancel)}
                </Button>
                <PendingButton
                  pending={previewing}
                  isDisabled={locked || !onPreview || !reason.trim()}
                  onPress={onPreview}
                >
                  {t(($) => $.sessionDetail.previewCorrection)}
                </PendingButton>
              </>
            ) : onEdit ? (
              <Button variant="outline" isDisabled={locked} onPress={onEdit}>
                {t(($) => $.sessionDetail.editAttendance)}
              </Button>
            ) : null
          ) : (
            <Button
              aria-describedby={incomplete ? incompleteId : undefined}
              isDisabled={locked || !onClose}
              onPress={onClose}
            >
              {t(($) => $.sessionDetail.closeAttendance)}
            </Button>
          )}
        </div>
      </CardFooter>
    </div>
  );
}

export function SessionWaitlist({
  rows,
  offers,
  count,
  offerCount,
  replacingEntries = false,
  replacingOffers = false,
  banner,
  offerNote,
  notice,
  disabled,
  onAdd,
  pagination,
  offerPagination,
  entriesState,
  onEntriesRetry,
  offersState,
  onOffersRetry,
  locked,
}: {
  rows: SessionWaitRow[];
  offers: SessionOfferRow[];
  count?: number;
  offerCount?: number;
  replacingEntries?: boolean;
  replacingOffers?: boolean;
  banner?: string;
  offerNote: string;
  notice?: ReactNode;
  disabled?: boolean;
  onAdd?: () => void;
  pagination?: ReactNode;
  offerPagination?: ReactNode;
  entriesState: SectionReadState;
  onEntriesRetry?: () => void;
  offersState: SectionReadState;
  onOffersRetry?: () => void;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
        {(count !== undefined || onEntriesRetry) && (
          <div className="flex items-center gap-1 text-[0.8125rem] text-muted-foreground tabular-nums">
            {count !== undefined ? (
              <p>
                {t(($) => $.sessionDetail.waitlistCount, { count })}
                {!!offerCount && t(($) => $.sessionDetail.openOfferCount, { count: offerCount })}
              </p>
            ) : (
              entriesState === "unread" && <p>{t(($) => $.sessionDetail.waitlistUnread)}</p>
            )}
            {onEntriesRetry && <ReadRetryButton onPress={onEntriesRetry} />}
          </div>
        )}
        <Button
          size="sm"
          variant="outline-subtle"
          className="ms-auto has-data-[icon=inline-start]:pl-3"
          isDisabled={locked || disabled || !onAdd}
          onPress={onAdd}
        >
          <UserPlusIcon data-icon="inline-start" />
          {t(($) => $.sessionDetail.addWaitlist)}
        </Button>
      </CardContent>
      <CardContent className="flex min-w-0 flex-col pb-2 pe-0 min-[901px]:pe-(--card-spacing)">
        {banner && (
          <p className="mb-3 pe-(--card-spacing) text-xs leading-normal text-muted-foreground min-[901px]:pe-0">
            {banner}
          </p>
        )}
        <div className="empty:hidden mb-3 pe-(--card-spacing) min-[901px]:pe-0">{notice}</div>
        {disabled && (
          <Empty>
            <EmptyDescription>
              {t(($) => $.sessionDetail.waitlistDisabled)} —{" "}
              {t(($) => $.sessionDetail.waitlistDisabledHint)}
            </EmptyDescription>
          </Empty>
        )}
        {entriesState === "loading" && <SectionLoading />}
        {entriesState === "ready" && (
          <Table
            aria-label={t(($) => $.sessionDetail.waitlist)}
            scrollRegionLabel={t(($) => $.sessionDetail.waitlist)}
            className={cn("min-w-136", replacingEntries && "opacity-60")}
          >
            <TableHeader className="**:data-[slot=table-head]:leading-normal">
              <TableHead className="w-11">
                <span aria-hidden="true">{t(($) => $.sessionDetail.waitlistPosition)}</span>
                <span className="sr-only">{t(($) => $.sessionDetail.visibleWaitlistPosition)}</span>
              </TableHead>
              <TableHead isRowHeader>{t(($) => $.sessionDetail.person)}</TableHead>
              <TableHead>{t(($) => $.sessionDetail.joined)}</TableHead>
              <TableHead>{t(($) => $.sessionDetail.state)}</TableHead>
              <TableHead>
                <span className="sr-only">{t(($) => $.sessionDetail.actions)}</span>
              </TableHead>
            </TableHeader>
            <TableBody
              renderEmptyState={() => (
                <Empty>
                  <EmptyDescription>{t(($) => $.sessionDetail.emptyWaitlist)}</EmptyDescription>
                </Empty>
              )}
            >
              {rows.map((row) => (
                <TableRow key={row.id} id={row.id}>
                  <TableCell className="w-11 tabular-nums">{row.position}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <SessionPersonAvatar name={row.name} />
                      <div className="flex min-w-0 flex-col leading-[1.3]">
                        <span>{row.name}</span>
                        {row.details && (
                          <span className="text-xs whitespace-normal text-muted-foreground">
                            {row.details}
                          </span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">{row.joined}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{row.state}</Badge>
                    {row.replyBy && (
                      <p className="mt-0.5 text-xs leading-normal text-muted-foreground tabular-nums">
                        {t(($) => $.sessionDetail.offerReplyBy, { time: row.replyBy })}
                      </p>
                    )}
                    {row.blockReason && (
                      <p className="mt-0.5 text-xs leading-normal text-destructive">
                        {t(($) => $.sessionDetail.waitlistOfferBlocked, {
                          reason: row.blockReason,
                        })}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>{row.action}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {pagination && <div className="mt-2 flex flex-wrap gap-2">{pagination}</div>}
        <div className="mt-4 flex items-center gap-1">
          <h2 className="text-[0.8125rem] leading-normal font-medium">
            {t(($) => $.sessionDetail.offerHistoryTitle)}
          </h2>
          {onOffersRetry && <ReadRetryButton onPress={onOffersRetry} />}
        </div>
        {offersState === "loading" && <SectionLoading />}
        {offersState === "ready" && (
          <Table
            aria-label={t(($) => $.sessionDetail.offerHistory)}
            scrollRegionLabel={t(($) => $.sessionDetail.offerHistory)}
            className={cn("min-w-136", replacingOffers && "opacity-60")}
          >
            <TableHeader className="**:data-[slot=table-head]:leading-normal">
              <TableHead isRowHeader>{t(($) => $.sessionDetail.person)}</TableHead>
              <TableHead>{t(($) => $.sessionDetail.result)}</TableHead>
              <TableHead>{t(($) => $.sessionDetail.offerTime)}</TableHead>
              <TableHead>{t(($) => $.sessionDetail.offerHistoryNote)}</TableHead>
            </TableHeader>
            <TableBody
              renderEmptyState={() => (
                <Empty>
                  <EmptyDescription>{t(($) => $.sessionDetail.emptyHistory)}</EmptyDescription>
                </Empty>
              )}
            >
              {offers.map((offer) => (
                <TableRow key={offer.id} id={offer.id}>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <SessionPersonAvatar name={offer.name} />
                      <span>{offer.name}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        offer.offerState === "accepted"
                          ? "success"
                          : offer.offerState === "rejected"
                            ? "outline"
                            : "secondary"
                      }
                    >
                      {offer.offerState === "rejected" ? (
                        <span className="text-destructive">{offer.state}</span>
                      ) : (
                        offer.state
                      )}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {offer.resolvedAt}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{offer.note}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {offerPagination}
      </CardContent>
      <CardFooter className="[.border-t]:pt-2.5">
        <p className="text-[0.8125rem] leading-normal text-muted-foreground">{offerNote}</p>
      </CardFooter>
    </div>
  );
}
