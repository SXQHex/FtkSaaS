import { useEffect, useRef, useState, type ReactNode } from "react";
import { useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { z } from "zod";
import { cn } from "@ftksaas/ui/lib/utils";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import {
  Item,
  ItemGroup,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Input } from "@ftksaas/ui/components/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@ftksaas/ui/components/input-group";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Field, FieldError, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@ftksaas/ui/components/alert-dialog";
import type { InboxFilter, InboxVisibility } from "./inbox";
export interface InboxRow {
  id: string;
  title: string;
  body: string;
  kind: string;
  created: string;
  createdAt: string;
  listDate: string;
  memberDate?: string;
  emailState?: string;
  read: boolean;
  language?: string;
  actionState?: string;
  pendingWork: boolean;
  context: { label: string; value: string }[];
}

export function InboxView({
  member = false,
  loading,
  rows,
  selected,
  opened,
  filter,
  onFilter,
  onOpen,
  onBack,
  onMarkRead,
  canMarkRead,
  advancedAvailable = false,
  canMarkSelection = false,
  onMarkInboxRead,
  onMarkSelected,
  onMoveSelected,
  onMoveDetail,
  undoVisibility = false,
  onSelectVisible,
  onUndo,
  locked = false,
  notice,
  scopeHint,
  detailNotice,
  pagination,
  sourceAction,
  onUnread,
  canUnread = false,
  checked = [],
  onCheck,
  summary,
  onSearch,
}: {
  member?: boolean;
  loading: boolean;
  rows: InboxRow[] | null;
  selected: InboxRow | null;
  opened: boolean;
  filter: InboxFilter;
  onFilter: (value: InboxFilter) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  onMarkRead: () => void;
  canMarkRead: boolean;
  advancedAvailable?: boolean;
  canMarkSelection?: boolean;
  onMarkInboxRead?: () => void;
  onMarkSelected: (read: boolean) => void;
  onMoveSelected: (visibility: InboxVisibility) => void;
  onMoveDetail?: (visibility: InboxVisibility) => void;
  undoVisibility?: boolean;
  onSelectVisible: (value: boolean) => void;
  onUndo?: () => void;
  locked?: boolean;
  notice?: ReactNode;
  scopeHint?: ReactNode;
  detailNotice?: ReactNode;
  pagination?: ReactNode;
  sourceAction?: ReactNode;
  onUnread?: () => void;
  canUnread?: boolean;
  checked?: string[];
  onCheck?: (id: string, checked: boolean) => void;
  summary?: { total: number; unread: number; pending: number };
  onSearch: (value: string) => void;
}) {
  const { t } = useTranslation(),
    heading = useRef<HTMLHeadingElement>(null),
    buttons = useRef(new Map<string, HTMLButtonElement>()),
    previous = useRef<string | null>(null);
  const selectedId = selected?.id;
  const openedId = opened ? selectedId : undefined;
  const [deleteTarget, setDeleteTarget] = useState<"selection" | { id: string }>();
  const deleteDetailId = typeof deleteTarget === "object" ? deleteTarget.id : undefined;
  const canDeleteDetail = !!deleteDetailId && deleteDetailId === selectedId && !!onMoveDetail;
  const form = useForm({
    defaultValues: { query: "" },
    onSubmit: ({ value }) => onSearch(value.query.trim()),
  });
  const outsideInbox = filter === "archived" || filter === "deleted";
  const filters: InboxFilter[] = ["all", "unread", "todo"];
  if (!member) filters.push("archived");
  if (outsideInbox) filters.push("deleted");
  const visibleChecked = rows?.filter((row) => checked.includes(row.id)).length ?? 0;
  const managementDetailOpen = !member && !!openedId;
  const restoredVisibility = outsideInbox ? "inbox" : "archived";
  useEffect(() => {
    if (openedId) {
      previous.current = openedId;
      heading.current?.focus();
    } else if (previous.current) {
      buttons.current.get(previous.current)?.focus();
      previous.current = null;
    }
  }, [openedId]);
  const selectionActions = (
    <div
      role="group"
      aria-label={t(($) => $.inbox.selectionActions)}
      className={cn(
        "flex flex-wrap items-center gap-2",
        member ? "gap-x-3" : "min-h-11 gap-x-3 border-t border-border py-1 pe-5 ps-5",
      )}
    >
      <Field orientation="horizontal" className={cn("w-auto", !member && "gap-3")}>
        <Checkbox
          id="inbox-select-visible"
          aria-label={t(($) => $.inbox.selectVisible)}
          className={member ? "bg-input/70" : "rounded-[2px] border-muted-foreground bg-background"}
          isSelected={visibleChecked > 0 && visibleChecked === rows?.length}
          isIndeterminate={visibleChecked > 0 && visibleChecked < (rows?.length ?? 0)}
          isDisabled={locked || !rows?.length}
          onChange={onSelectVisible}
        />
        <FieldLabel
          htmlFor="inbox-select-visible"
          className={cn(!member && "text-muted-foreground")}
        >
          {member
            ? t(($) => $.inbox.selectVisible)
            : visibleChecked > 0
              ? t(($) => $.inbox.selectionCount, { count: visibleChecked })
              : t(($) => $.inbox.selectAll)}
        </FieldLabel>
      </Field>
      {(member || visibleChecked > 0) && (
        <div className={cn("flex flex-wrap items-center gap-1.5", !member && "ms-auto")}>
          <Button
            variant="outline"
            size={member ? "default" : "sm"}
            aria-label={t(($) => $.inbox.markSelected)}
            isDisabled={locked || !canMarkSelection}
            onPress={() => onMarkSelected(true)}
          >
            {t(($) => (member ? $.inbox.markSelected : $.inbox.markRead))}
            {member && checked.length > 0 && <Badge variant="secondary">{checked.length}</Badge>}
          </Button>
          <Button
            variant="outline"
            size={member ? "default" : "sm"}
            aria-label={t(($) => $.inbox.markSelectedUnread)}
            isDisabled={locked || !canMarkSelection}
            onPress={() => onMarkSelected(false)}
          >
            {t(($) => (member ? $.inbox.markSelectedUnread : $.inbox.markUnread))}
          </Button>
          {!member && (
            <>
              <Button
                variant="outline"
                size="sm"
                aria-label={t(($) =>
                  outsideInbox ? $.inbox.restoreSelected : $.inbox.archiveSelected,
                )}
                isDisabled={locked || !canMarkSelection}
                onPress={() => onMoveSelected(restoredVisibility)}
              >
                {t(($) => (outsideInbox ? $.inbox.restoreSelected : $.inbox.archive))}
              </Button>
              {filter !== "deleted" && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t(($) => $.inbox.deleteSelected)}
                  isDisabled={locked || !canMarkSelection}
                  onPress={() => setDeleteTarget("selection")}
                >
                  {t(($) => $.inbox.delete)}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
  const searchActions = (
    <div
      className={cn("flex min-w-0 gap-3", member ? "flex-col" : "flex-wrap items-center gap-y-2")}
    >
      <form
        className={cn("min-w-0", !member && "w-full min-[901px]:w-56")}
        onSubmit={(event) => {
          event.preventDefault();
          if (!locked && advancedAvailable) void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.Field
            name="query"
            validators={{
              onSubmit: z
                .string()
                .trim()
                .refine(
                  (value) => Array.from(value).length <= 200,
                  t(($) => $.inbox.searchTooLong),
                ),
            }}
          >
            {(field) => {
              const invalid = !field.state.meta.isValid;
              const input = {
                id: "inbox-search",
                type: "search",
                value: field.state.value,
                placeholder: t(($) => $.inbox.search),
                disabled: locked || !advancedAvailable,
                "aria-invalid": invalid,
                onBlur: field.handleBlur,
              } as const;
              return (
                <Field
                  data-invalid={invalid || undefined}
                  orientation={member ? "horizontal" : "vertical"}
                >
                  <FieldLabel htmlFor="inbox-search" className="sr-only">
                    {t(($) => $.inbox.search)}
                  </FieldLabel>
                  {member ? (
                    <>
                      <Input
                        {...input}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                      <Button type="submit" variant="outline" isDisabled={input.disabled}>
                        {t(($) => $.inbox.searchSubmit)}
                      </Button>
                    </>
                  ) : (
                    <InputGroup variant="outline">
                      <InputGroupAddon align="inline-start">
                        <InputGroupButton
                          type="submit"
                          size="icon-xs"
                          aria-label={t(($) => $.inbox.searchSubmit)}
                          isDisabled={input.disabled}
                        >
                          <SearchIcon aria-hidden />
                        </InputGroupButton>
                      </InputGroupAddon>
                      <InputGroupInput
                        {...input}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </InputGroup>
                  )}
                  {invalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              );
            }}
          </form.Field>
        </FieldGroup>
      </form>
      <ToggleGroup
        aria-label={t(($) => $.inbox.filter)}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[filter]}
        onSelectionChange={(keys) => {
          const value = [...keys][0];
          const next = filters.find((filter) => filter === value);
          if (next) onFilter(next);
        }}
        variant="segmented"
        spacing={0.5}
        className={cn("max-w-full", (member || outsideInbox) && "flex-wrap")}
      >
        {filters.map((value) => (
          <ToggleGroupItem
            aria-label={t(($) => $.inbox.filters[value])}
            id={value}
            key={value}
            isDisabled={locked || (value === "todo" && !advancedAvailable)}
            className={cn(
              !member &&
                "h-[1.875rem] min-w-0 shrink px-2.5 text-center leading-4 min-[901px]:px-3",
            )}
          >
            {t(($) => $.inbox.filters[value])}
            {summary && !outsideInbox && value !== "archived" && value !== "deleted" && (
              <Badge variant="secondary" className={cn(!member && "sr-only")}>
                {summary[value === "all" ? "total" : value === "unread" ? "unread" : "pending"]}
              </Badge>
            )}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {member && selectionActions}
    </div>
  );
  const pageControls = (
    <CardFooter
      className={cn("flex-wrap justify-between gap-2", !member && "bg-muted/30 [.border-t]:pt-2.5")}
    >
      <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
        {!rows
          ? t(($) => $.inbox.unknown)
          : !member && !outsideInbox && summary
            ? t(($) => $.inbox.listCount, { shown: rows.length, unread: summary.unread })
            : t(($) => $.inbox.pageCount, { count: rows.length })}
      </span>
      {pagination}
    </CardFooter>
  );
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-4",
        !member &&
          "w-full max-w-[76rem] pt-5 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] pb-12 min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))]",
      )}
    >
      <header
        className={cn(
          "flex flex-wrap items-end justify-between gap-4",
          member && "items-end gap-3",
          managementDetailOpen && "sr-only min-[1181px]:not-sr-only",
        )}
      >
        <div>
          <h1 className="text-2xl leading-[1.25] font-semibold tracking-[-.02em]">
            {t(($) => (member ? $.workspace.notifications : $.inbox.title))}
          </h1>
          <p className="mt-1 text-sm leading-[1.5] text-muted-foreground">
            {t(($) => (member ? $.inbox.memberDescription : $.inbox.description))}
          </p>
        </div>
        <Button
          variant="outline"
          className={cn(
            "border-border px-3 shadow-xs",
            managementDetailOpen && "hidden min-[1181px]:inline-flex",
          )}
          isDisabled={locked || !onMarkInboxRead}
          onPress={onMarkInboxRead}
        >
          {t(($) => $.inbox.markInboxRead)}
        </Button>
      </header>
      {notice}
      {member && onUndo && (
        <Button variant="outline" className="self-start" isDisabled={locked} onPress={onUndo}>
          {t(($) => (undoVisibility ? $.inbox.undoVisibilityChange : $.inbox.undoReadChange))}
        </Button>
      )}
      <div
        className={cn(
          "grid min-w-0 items-start gap-4",
          !member && "min-[1181px]:grid-cols-[minmax(0,1fr)_26rem]",
          member && selected && "xl:grid-cols-[minmax(0,1fr)_26rem]",
        )}
      >
        <Card
          className={cn(
            "min-w-0 gap-0 py-0",
            managementDetailOpen && "hidden min-[1181px]:flex",
            member && selected && "hidden xl:flex",
          )}
        >
          <h2 className="sr-only">{t(($) => $.inbox.messages)}</h2>
          {!member && (
            <>
              <CardHeader className="py-3">{searchActions}</CardHeader>
              {selectionActions}
            </>
          )}
          <CardContent className="px-0">
            {loading && <MemberReadSkeleton label={t(($) => $.inbox.loading)} />}
            {rows &&
              (rows.length === 0 ? (
                <Empty>
                  <EmptyDescription>{t(($) => $.inbox.empty)}</EmptyDescription>
                </Empty>
              ) : (
                <ItemGroup className="has-data-[size=sm]:gap-0">
                  {rows.map((row) => {
                    const selectRow = onCheck && (
                      <Checkbox
                        aria-label={t(($) => $.inbox.selectMessage, { title: row.title })}
                        className={
                          !member
                            ? "rounded-[2px] border-muted-foreground bg-background"
                            : undefined
                        }
                        isSelected={checked.includes(row.id)}
                        isDisabled={locked}
                        onChange={(value) => onCheck(row.id, value)}
                      />
                    );
                    if (!member) {
                      return (
                        <Item
                          role="listitem"
                          key={row.id}
                          size="sm"
                          className={cn(
                            "flex-nowrap gap-0 rounded-none border-0 border-t border-border p-0",
                            checked.includes(row.id) && "bg-primary/5",
                          )}
                        >
                          <div className="grid w-11 shrink-0 self-stretch place-items-center ps-2">
                            {selectRow}
                          </div>
                          <div
                            className={cn(
                              "relative grid min-w-0 flex-1 grid-cols-[0.5rem_minmax(0,1fr)_auto] items-start gap-2 py-3 pe-3 sm:gap-3 sm:pe-5",
                              "has-[button[data-focus-visible]]:outline-2 has-[button[data-focus-visible]]:-outline-offset-2 has-[button[data-focus-visible]]:outline-ring",
                              selectedId === row.id ? "bg-accent" : "hover:bg-muted/60",
                            )}
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "mt-[0.4375rem] size-2 rounded-full bg-primary",
                                row.read && "invisible",
                              )}
                            />
                            <span className="grid min-w-0">
                              <Button
                                ref={(node) => {
                                  if (node) buttons.current.set(row.id, node);
                                  else buttons.current.delete(row.id);
                                }}
                                variant="ghost"
                                className={cn(
                                  "block h-auto min-h-0 w-full truncate border-0 p-0 text-start leading-[1.5] whitespace-nowrap hover:bg-transparent focus-visible:ring-0 after:absolute after:inset-0 after:content-[''] active:not-aria-[haspopup]:translate-y-0",
                                  row.read ? "font-normal" : "font-semibold",
                                )}
                                aria-describedby={`inbox-row-body-${row.id} inbox-row-state-${row.id}`}
                                aria-controls="inbox-detail"
                                aria-current={selectedId === row.id || undefined}
                                isDisabled={locked}
                                onPress={() => onOpen(row.id)}
                              >
                                {row.title}
                              </Button>
                              <span
                                id={`inbox-row-body-${row.id}`}
                                className="truncate leading-[1.5] font-normal text-muted-foreground"
                                lang={row.language}
                              >
                                {row.body}
                              </span>
                            </span>
                            <span className="grid justify-items-end gap-1 text-xs leading-[1.5] font-normal text-muted-foreground">
                              <time dateTime={row.createdAt} className="tabular-nums">
                                {row.listDate}
                              </time>
                              <Badge
                                variant={row.pendingWork ? "outline" : "secondary"}
                                className="text-muted-foreground"
                              >
                                {row.actionState ?? row.kind}
                              </Badge>
                            </span>
                          </div>
                          <span id={`inbox-row-state-${row.id}`} className="sr-only">
                            {row.read ? t(($) => $.inbox.read) : t(($) => $.inbox.unread)}
                            {row.actionState && ` · ${row.actionState}`}
                          </span>
                        </Item>
                      );
                    }
                    const openRow = (
                      <Button
                        ref={(node) => {
                          if (node) buttons.current.set(row.id, node);
                          else buttons.current.delete(row.id);
                        }}
                        variant="outline"
                        className="border-border px-3 shadow-xs"
                        isDisabled={locked}
                        aria-label={t(($) => $.inbox.openMessage, { title: row.title })}
                        aria-controls="inbox-detail"
                        aria-current={selected?.id === row.id ? true : undefined}
                        onPress={() => onOpen(row.id)}
                      >
                        {t(($) => $.inbox.openRow)}
                      </Button>
                    );
                    return (
                      <Item
                        role="listitem"
                        key={row.id}
                        variant={selectedId === row.id ? "muted" : "default"}
                        size="sm"
                        className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-none border-0 border-b border-border px-5 py-4 last:border-b-0 sm:grid-cols-[4rem_minmax(0,1fr)_auto]"
                      >
                        <time
                          dateTime={row.createdAt}
                          className="text-xs whitespace-pre-line text-muted-foreground tabular-nums"
                        >
                          {row.memberDate}
                        </time>
                        <ItemContent className="min-w-0 gap-0.5">
                          <ItemTitle className="w-full">
                            {!row.read && <Badge>{t(($) => $.inbox.newMessage)}</Badge>}
                            <span className="min-w-0 wrap-anywhere">{row.title}</span>
                          </ItemTitle>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <ItemDescription
                              size="sm"
                              className="line-clamp-2 break-words"
                              lang={row.language}
                            >
                              {row.body}
                            </ItemDescription>
                            {row.emailState && (
                              <Badge variant="secondary">
                                {t(($) => $.inbox.rowEmailState, { state: row.emailState })}
                              </Badge>
                            )}
                          </div>
                        </ItemContent>
                        <ItemActions className="col-start-2 gap-3 justify-self-start sm:col-start-auto">
                          {selectRow}
                          {openRow}
                        </ItemActions>
                      </Item>
                    );
                  })}
                </ItemGroup>
              ))}
          </CardContent>
          {!member && onUndo && (
            <div className="flex items-center justify-end border-t border-border bg-muted px-5 py-1.5">
              <Button
                variant="ghost"
                size="sm"
                aria-label={t(($) =>
                  undoVisibility ? $.inbox.undoVisibilityChange : $.inbox.undoReadChange,
                )}
                isDisabled={locked}
                onPress={onUndo}
              >
                {t(($) => $.inbox.undo)}
              </Button>
            </div>
          )}
          {!member && pageControls}
        </Card>
        <aside
          id="inbox-detail"
          aria-label={t(($) => $.inbox.detail)}
          className={cn(
            "min-w-0",
            member ? "xl:sticky xl:top-20" : "min-[1181px]:sticky min-[1181px]:top-18",
            !selected && (member ? "hidden" : "hidden min-[1181px]:block"),
          )}
        >
          <Card className={cn("min-w-0", !member && "gap-0 py-0")}>
            {selected ? (
              <>
                <CardHeader className={cn(!member && "pt-4")}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "self-start",
                      member ? "xl:hidden" : "mb-2 w-fit px-0 min-[1181px]:hidden",
                    )}
                    isDisabled={locked}
                    onPress={onBack}
                  >
                    {!member && <ArrowLeftIcon aria-hidden data-icon="inline-start" />}
                    {t(($) => (member ? $.workspace.notifications : $.inbox.title))}
                  </Button>
                  <CardTitle>
                    <h2
                      ref={heading}
                      tabIndex={-1}
                      className="break-words"
                      lang={selected.language}
                    >
                      {selected.title}
                    </h2>
                  </CardTitle>
                  <CardDescription className="tabular-nums">{selected.created}</CardDescription>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Badge variant={member ? "outline" : "secondary"}>{selected.kind}</Badge>
                    <Badge
                      variant={selected.read ? "secondary" : "default"}
                      className={cn(!member && "sr-only")}
                    >
                      {selected.read ? t(($) => $.inbox.read) : t(($) => $.inbox.unread)}
                    </Badge>
                    {selected.actionState && (
                      <Badge variant={member || selected.pendingWork ? "default" : "secondary"}>
                        {selected.actionState}
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent
                  className={cn("flex flex-col", member ? "gap-5" : "gap-4 pt-3.5 pb-4")}
                >
                  <p className="whitespace-pre-wrap break-words" lang={selected.language}>
                    {selected.body}
                  </p>
                  <dl
                    className={cn(
                      "grid min-w-0 gap-x-4 gap-y-3 text-sm",
                      member
                        ? "grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]"
                        : "grid-cols-[7rem_minmax(0,1fr)]",
                    )}
                  >
                    {selected.context.map((item) => (
                      <div key={item.label} className="contents">
                        <dt className="text-muted-foreground">{item.label}</dt>
                        <dd className="min-w-0 break-words">{item.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {detailNotice}
                </CardContent>
                <CardFooter
                  className={cn(
                    "flex flex-wrap items-center gap-2",
                    !member && "bg-muted/30 [.border-t]:pt-2.5",
                  )}
                >
                  {sourceAction}
                  <div className={cn("flex flex-wrap items-center gap-1", !member && "ms-auto")}>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={locked || (selected.read ? !canUnread : !canMarkRead)}
                      onPress={selected.read ? onUnread : onMarkRead}
                    >
                      {selected.read ? t(($) => $.inbox.markUnread) : t(($) => $.inbox.markRead)}
                    </Button>
                    {!member && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          isDisabled={locked || !onMoveDetail}
                          aria-label={outsideInbox ? t(($) => $.inbox.restoreMessage) : undefined}
                          onPress={() => onMoveDetail?.(restoredVisibility)}
                        >
                          {t(($) => (outsideInbox ? $.inbox.restoreSelected : $.inbox.archive))}
                        </Button>
                        {filter !== "deleted" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            isDisabled={locked || !onMoveDetail}
                            onPress={() => setDeleteTarget({ id: selected.id })}
                          >
                            {t(($) => $.inbox.delete)}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </CardFooter>
              </>
            ) : (
              <CardContent className="py-8 text-center text-muted-foreground">
                {t(($) => $.inbox.choose)}
              </CardContent>
            )}
          </Card>
        </aside>
      </div>
      {member && (
        <Card className={cn("min-w-0", selected && "hidden xl:flex")}>
          <CardHeader>{searchActions}</CardHeader>
          {pageControls}
        </Card>
      )}
      {scopeHint}
      <AlertDialog
        isOpen={!!deleteTarget}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDeleteTarget(undefined);
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t(($) => (deleteDetailId ? $.inbox.delete : $.inbox.deleteSelected))}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(($) => $.inbox.deleteSelectedDescription, {
              count: deleteDetailId ? 1 : visibleChecked,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>{t(($) => $.inbox.deleteCancel)}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            isDisabled={locked || (deleteDetailId ? !canDeleteDetail : !canMarkSelection)}
            onPress={() => {
              if (canDeleteDetail) onMoveDetail?.("deleted");
              else if (deleteTarget === "selection") onMoveSelected("deleted");
            }}
          >
            {t(($) => $.inbox.deleteConfirm)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialog>
    </div>
  );
}
