import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { NotificationReadSelection, NotificationView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import {
  cacheVerifiedReadback,
  invalidateAndReadFirstPage,
  invalidateCachedFamilies,
} from "../../lib/cache-invalidation";
import { EventCommandNotice } from "../events/event-command-notice";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import { InboxView, type InboxRow } from "./inbox-view";
import {
  inboxKey,
  inboxListQuery,
  organizationInboxReadKeys,
  readInbox,
  readNotificationState,
  type InboxFilter,
} from "./inbox";
import {
  notificationSetIntent,
  markAllNotificationsIntent,
  setNotificationsRead,
  readNotificationSetReceipt,
  readNotificationSetResult,
  type NotificationSetIntent,
  type NotificationChange,
} from "./inbox-batch";
import { readInboxSource, readMemberSessionNotice } from "./inbox-source";

import { LinkButton } from "@ftksaas/ui/components/button";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@ftksaas/ui/components/pagination";

const inboxSidePreviewQuery = "(min-width: 1181px)";

function subscribeToInboxViewport(onChange: () => void) {
  const viewport = window.matchMedia(inboxSidePreviewQuery);
  viewport.addEventListener("change", onChange);
  return () => viewport.removeEventListener("change", onChange);
}

function hasInboxSidePreview() {
  return window.matchMedia(inboxSidePreviewQuery).matches;
}

export function InboxContent({
  scope,
  timezone,
  memberPersonId,
  onLockChange,
}: {
  scope: ClientScope;
  timezone: string;
  memberPersonId?: string;
  onLockChange: (value: boolean) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t, i18n } = useTranslation(),
    queries = useQueryClient(),
    router = useRouter();
  const [filter, setFilter] = useState<InboxFilter>("all"),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [index, setIndex] = useState(0),
    [query, setQuery] = useState(""),
    [checked, setChecked] = useState<string[]>([]),
    [undo, setUndo] = useState<{
      change: NotificationChange;
      notifications: NotificationReadSelection[];
    }>(),
    [openedSelection, setOpenedSelection] = useState<NotificationView>(),
    [completion, setCompletion] = useState(""),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>();
  const pending = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const prefix = inboxKey(scope);
  const list = useQuery(inboxListQuery(scope, query, filter, cursors[index], cursors));
  const sidePreview = useSyncExternalStore(
    subscribeToInboxViewport,
    hasInboxSidePreview,
    () => false,
  );
  const selected =
    openedSelection ??
    (!memberPersonId && sidePreview && !list.isError ? list.data?.items[0] : undefined);
  const listedSelection =
    selected && !list.isError
      ? list.data?.items.find((item) => item.id === selected.id)
      : undefined;
  const [openedSource, setOpenedSource] = useState<string>();
  const memberSessionTarget =
    memberPersonId && selected?.kind === "session_changed_for_participant"
      ? selected.work?.reservation_target
      : undefined;
  const sourceOperation = selected?.work?.selector?.operation;
  const canReadSource = Boolean(
    memberSessionTarget ||
    (sourceOperation &&
      (!memberPersonId ||
        sourceOperation === "lesson_request_create_v1" ||
        sourceOperation === "seat_offer_accept_v1")),
  );
  const nativeSource = useQuery({
    queryKey: [...prefix, "work", memberPersonId, selected?.id, selected?.work],
    queryFn: async (context) =>
      memberPersonId && memberSessionTarget
        ? readMemberSessionNotice(
            { ...scope, centerId: memberSessionTarget.center_id },
            memberPersonId,
            memberSessionTarget.key.session_id,
            context,
          )
        : readInboxSource(scope, selected!.work!, memberPersonId, context),
    enabled: !!openedSelection && canReadSource && openedSource === selected?.id,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const workspace = useWorkspaceQuery(scope.accountId, scope.orgId, false);
  const actorPersonId =
    memberPersonId ??
    (!workspace.isError && workspace.data?.selected?.id === scope.orgId
      ? workspace.data.selected.self_context?.person_id
      : undefined);
  const stateKey = [...prefix, "state", selected?.id];
  const source = useQuery({
    queryKey: stateKey,
    queryFn: (context) => readNotificationState(scope, selected!.id, context),
    enabled: !!openedSelection,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const selectedState = openedSelection
    ? source.isError
      ? undefined
      : source.data
    : listedSelection?.version
      ? {
          id: listedSelection.id,
          version: listedSelection.version,
          state: listedSelection.read_at === null ? "unread" : "read",
        }
      : undefined;
  const accessLost = useCallback(
    (cause: unknown) => {
      if (
        (cause instanceof BackendError &&
          ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(cause.code)) ||
        (cause instanceof Error && ["ACCOUNT_CHANGED", "AUTH_REQUIRED"].includes(cause.message))
      ) {
        queries.removeQueries({ queryKey: ["inbox", scope.accountId] });
        void router.invalidate();
        return true;
      }
      return false;
    },
    [queries, router, scope.accountId],
  );
  useEffect(() => {
    for (const cause of [
      list.error,
      openedSelection && source.error,
      openedSelection && nativeSource.error,
    ])
      if (cause) accessLost(cause);
  }, [list.error, openedSelection, source.error, nativeSource.error, accessLost]);
  async function refreshFirstPage(assertCurrent: () => void, allUnread = false) {
    const families = organizationInboxReadKeys(queries, scope, allUnread ? undefined : []);
    await invalidateAndReadFirstPage({
      queries,
      families,
      firstPageKey: [...prefix, "list", query, filter, undefined],
      readFirstPage: ({ signal }) =>
        readInbox(
          scope,
          filter === "unread",
          undefined,
          {
            query,
            workState: filter === "todo" ? "pending" : "all",
            visibility: filter === "archived" || filter === "deleted" ? filter : undefined,
          },
          undefined,
          signal,
        ),
    });
    assertCurrent();
    // The member navigation bell consumes the unfiltered first-page cache.
    // Reading a filtered page alone leaves its unread badge stale.
    if (query || filter !== "all") {
      await queries.fetchQuery({
        ...inboxListQuery(scope),
        queryFn: ({ signal }) =>
          readInbox(scope, false, undefined, { query: "", workState: "all" }, undefined, signal),
        staleTime: 0,
        retry: false,
      });
    }
    assertCurrent();
    setCursors([undefined]);
    setIndex(0);
  }
  const command = useMemberCommand({
    write: setNotificationsRead,
    readReceipt: readNotificationSetReceipt,
    readResult: async (intent: NotificationSetIntent & { undoing: boolean }, id) => ({
      intent,
      rows: await readNotificationSetResult(intent, id),
    }),
    onAccessLost: accessLost,
    onRefresh: async ({ intent, rows }, assertCurrent) => {
      if ("personId" in intent) {
        await refreshFirstPage(assertCurrent, true);
        assertCurrent();
        setChecked([]);
        setOpenedSelection(undefined);
        setUndo(undefined);
        setCursors([undefined]);
        setIndex(0);
        return;
      }
      const stateKeys = rows.map((row) => [...prefix, "state", row.id]);
      const affectedStates = organizationInboxReadKeys(
        queries,
        scope,
        rows.map((row) => row.id),
      ).filter((key) => key[4] === "state");
      if (affectedStates.length) await invalidateCachedFamilies(queries, affectedStates);
      assertCurrent();
      await Promise.all(
        rows.map(async (row, index) => {
          const key = stateKeys[index]!;
          if (queries.getQueryState(key)) await cacheVerifiedReadback(queries, key, row);
        }),
      );
      assertCurrent();
      await refreshFirstPage(assertCurrent);
      assertCurrent();
      setChecked([]);
      if (typeof intent.change !== "boolean") setOpenedSelection(undefined);
      const changed = new Set(intent.changedIds);
      const exact = rows.every(
        (row, index) =>
          !changed.has(row.id) || row.version === intent.notifications[index]!.expected_version + 1,
      );
      setUndo(
        !intent.undoing && exact && changed.size
          ? {
              change:
                typeof intent.change === "boolean"
                  ? !intent.change
                  : { visibility: intent.change.from, from: intent.change.visibility },
              notifications: rows
                .filter((row) => changed.has(row.id))
                .map((row) => ({ id: row.id, expected_version: row.version })),
            }
          : undefined,
      );
    },
  });
  const locked = preparing || command.locked;
  useCompletion(command.state === "saved" ? completion : undefined);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  function reset() {
    if (!locked) {
      command.reset();
      setError(undefined);
      if (openedSelection) void source.refetch();
      void list.refetch();
    }
  }
  function completionText(
    change: NotificationChange,
    target: "detail" | "selection" | "undo",
    count: number,
  ) {
    if (target === "undo") return t(($) => $.inbox.completed.undone);
    if (typeof change !== "boolean")
      return t(($) => $.inbox.completed[change.visibility], { count });
    if (target === "detail")
      return t(($) => (change ? $.inbox.completed.read : $.inbox.completed.unread));
    return t(($) => (change ? $.inbox.completed.readMany : $.inbox.completed.unreadMany), {
      count,
    });
  }
  function markInboxRead() {
    if (
      !actorPersonId ||
      pending.current ||
      locked ||
      command.unavailable ||
      !["ready", "saved"].includes(command.state) ||
      list.isError ||
      !list.data
    )
      return;
    command.reset();
    setError(undefined);
    setUndo(undefined);
    setCompletion(t(($) => $.inbox.completed.all));
    void command.start({ ...markAllNotificationsIntent(scope, actorPersonId), undoing: false });
  }
  async function changeSelected(
    change: NotificationChange = true,
    target: "detail" | "selection" | "undo" = "detail",
  ) {
    if (pending.current || locked || command.unavailable) return;
    if (target === "undo") {
      if (!undo || !["ready", "saved"].includes(command.state)) return;
      command.reset();
    } else if (command.state !== "ready") return;
    if (target === "detail" && !openedSelection && selected) setOpenedSelection(selected);
    pending.current = true;
    setPreparing(true);
    setError(undefined);
    try {
      // The undo destination and expected version come from the same visible page.
      const detail = typeof change === "boolean" ? selectedState : listedSelection;
      const notifications =
        target === "undo"
          ? undo!.notifications
          : target === "selection"
            ? checked.map((id) => {
                const row = list.isError
                  ? undefined
                  : list.data?.items.find((item) => item.id === id);
                if (!row?.version) throw new Error("INBOX_SELECTION_UNAVAILABLE");
                return { id, expected_version: row.version };
              })
            : detail?.version
              ? [{ id: detail.id, expected_version: detail.version }]
              : [];
      setUndo(undefined);
      setCompletion(completionText(change, target, notifications.length));
      const intent = await notificationSetIntent(scope, notifications, change);
      if (mounted.current) await command.start({ ...intent, undoing: target === "undo" });
    } catch (cause) {
      if (mounted.current && !accessLost(cause))
        setError(
          cause instanceof BackendError
            ? scheduleBackendError(cause.code, t)
            : t(($) => $.inbox.readError),
        );
    } finally {
      pending.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const format = displayDateTime({
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  const memberLocale = i18n.resolvedLanguage ?? "tr-TR";
  const memberDate = displayDateTime(
    {
      day: "numeric",
      month: "short",
      timeZone: timezone,
      year: "numeric",
    },
    memberLocale,
  );
  const memberTime = displayDateTime(
    {
      timeStyle: "short",
      timeZone: timezone,
    },
    memberLocale,
  );
  const day = displayDateTime({ dateStyle: "short", timeZone: timezone }, memberLocale);
  const visibleDay = list.data && day.format(new Date(list.data.as_of));
  const visibility = filter === "archived" || filter === "deleted" ? filter : "inbox";
  function present(row: NotificationView): InboxRow {
    const created = new Date(row.created_at);
    const emailDelivery = row.email_job?.email_delivery;
    const emailState = emailDelivery
      ? t(($) => $.inbox.deliveryStates[emailDelivery.state])
      : undefined;
    // Etkinlik iptali kaynaktan metinsiz gelir.
    const cancelled = row.kind === "event_cancelled_by_center";
    return {
      id: row.id,
      title:
        row.payload.title ||
        t(($) => (cancelled ? $.inbox.eventCancelled.title : $.inbox.titleMissing)),
      body:
        row.payload.body ||
        t(($) => (cancelled ? $.inbox.eventCancelled.body : $.inbox.bodyMissing)),
      kind: t(($) => $.inbox.notification),
      created: format.format(created),
      createdAt: row.created_at,
      listDate:
        day.format(created) === visibleDay
          ? memberTime.format(created)
          : memberDate.format(created),
      memberDate: memberPersonId
        ? `${memberDate.format(created)}\n${memberTime.format(created)}`
        : undefined,
      emailState,
      language: row.payload.language,
      actionState: row.work ? t(($) => $.inbox.workStates[row.work!.state]) : undefined,
      pendingWork: row.work?.state === "pending",
      read:
        row.id === selected?.id && selectedState
          ? selectedState.state === "read"
          : row.read_at !== null,
      context: [
        { label: t(($) => $.inbox.scope), value: t(($) => $.inbox.ownScope) },
        ...(row.email_job
          ? [
              {
                label: t(($) => $.inbox.deliveryJob),
                value: t(($) => $.inbox.jobStates[row.email_job!.state]),
              },
              {
                label: t(($) => $.inbox.emailDelivery),
                value: emailState ?? t(($) => $.inbox.unknown),
              },
            ]
          : []),
      ],
    };
  }
  return (
    <InboxView
      member={Boolean(memberPersonId)}
      loading={list.isPending}
      rows={list.isError ? null : (list.data?.items.map(present) ?? null)}
      selected={!list.isError && selected ? present(selected) : null}
      opened={!!openedSelection}
      filter={filter}
      onFilter={(value) => {
        if (locked) return;
        setChecked([]);
        command.reset();
        setOpenedSelection(undefined);
        setFilter(value);
        setCursors([undefined]);
        setIndex(0);
        setError(undefined);
      }}
      onSearch={(value) => {
        if (locked) return;
        command.reset();
        setQuery(value);
        setCursors([undefined]);
        setIndex(0);
        setOpenedSelection(undefined);
        setChecked([]);
        setError(undefined);
      }}
      advancedAvailable
      summary={!list.isError ? list.data?.summary : undefined}
      checked={checked}
      onCheck={(id, value) => {
        if (!locked) {
          command.reset();
          setChecked((previous) =>
            value ? [...new Set([...previous, id])] : previous.filter((item) => item !== id),
          );
        }
      }}
      onOpen={(id) => {
        if (!locked) {
          const row = list.data?.items.find((value) => value.id === id);
          if (row) {
            command.reset();
            setError(undefined);
            setOpenedSelection(row);
          }
        }
      }}
      onBack={() => {
        if (!locked) {
          setOpenedSelection(undefined);
          command.reset();
          setError(undefined);
        }
      }}
      onMarkRead={() => {
        void changeSelected();
      }}
      canMarkRead={selectedState?.state === "unread" && command.state === "ready"}
      onUnread={() => {
        void changeSelected(false);
      }}
      canUnread={selectedState?.state === "read" && command.state === "ready"}
      canMarkSelection={
        !list.isFetching && !list.isError && checked.length > 0 && command.state === "ready"
      }
      onMarkInboxRead={
        actorPersonId &&
        !list.isError &&
        list.data &&
        !list.isFetching &&
        ["ready", "saved"].includes(command.state) &&
        !command.unavailable
          ? markInboxRead
          : undefined
      }
      onMarkSelected={(read) => {
        void changeSelected(read, "selection");
      }}
      onMoveSelected={(visibility) =>
        void changeSelected(
          { visibility, from: filter === "archived" || filter === "deleted" ? filter : "inbox" },
          "selection",
        )
      }
      onMoveDetail={
        !memberPersonId &&
        !list.isFetching &&
        listedSelection?.version &&
        selectedState &&
        command.state === "ready"
          ? (next) => void changeSelected({ visibility: next, from: visibility })
          : undefined
      }
      onSelectVisible={(value) => {
        if (locked || list.isError || list.isFetching) return;
        command.reset();
        setChecked(value ? (list.data?.items.map((row) => row.id) ?? []) : []);
      }}
      onUndo={
        undo && ["ready", "saved"].includes(command.state)
          ? () => void changeSelected(undo.change, "undo")
          : undefined
      }
      undoVisibility={undo !== undefined && typeof undo.change !== "boolean"}
      locked={locked}
      scopeHint={
        <p className={memberPersonId ? "text-xs text-muted-foreground" : "sr-only"}>
          {t(($) => $.inbox.scopeHint)} {t(($) => $.inbox.limitHint)}
        </p>
      }
      sourceAction={
        canReadSource &&
        selected && (
          <Button
            variant="outline"
            size="sm"
            isDisabled={locked || nativeSource.isFetching}
            onPress={() => {
              if (!openedSelection) setOpenedSelection(selected);
              if (openedSelection && openedSource === selected.id) void nativeSource.refetch();
              else setOpenedSource(selected.id);
            }}
          >
            {t(($) => $.inbox.sourceOpen)}
          </Button>
        )
      }
      notice={
        <>
          <EventCommandNotice command={command} onReload={reset} />
          {error && (
            <Alert variant="destructive">
              <AlertDescription>
                {error}{" "}
                <Button variant="outline" size="sm" isDisabled={locked} onPress={reset}>
                  {t(($) => $.auth.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {list.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.inbox.readError)}{" "}
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={locked}
                  onPress={() => {
                    void list.refetch();
                  }}
                >
                  {t(($) => $.auth.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </>
      }
      detailNotice={
        <>
          {openedSelection && source.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {t(($) => $.inbox.readError)}{" "}
                <Button variant="outline" size="sm" isDisabled={locked} onPress={reset}>
                  {t(($) => $.auth.retry)}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {((memberPersonId && !canReadSource) ||
            selected?.work?.state === "unavailable" ||
            (openedSelection && nativeSource.isError)) && (
            <p className="text-sm text-muted-foreground">{t(($) => $.inbox.sourceUnavailable)}</p>
          )}
          {nativeSource.isFetching && <p role="status">{t(($) => $.inbox.loading)}</p>}
          {openedSelection &&
            !nativeSource.isFetching &&
            !nativeSource.isError &&
            openedSource === selected?.id &&
            nativeSource.data && (
              <section
                className="flex min-w-0 flex-col gap-3"
                aria-label={t(($) => $.inbox.sourceDetail)}
              >
                <p>
                  {t(($) => $.inbox.sourceKinds[nativeSource.data.kind])} ·{" "}
                  {t(($) => $.inbox.workStates[nativeSource.data.workState])}
                </p>
                {nativeSource.data.at && (
                  <p className="tabular-nums">{format.format(new Date(nativeSource.data.at))}</p>
                )}
                {nativeSource.data.note && (
                  <p className="whitespace-pre-wrap break-words">{nativeSource.data.note}</p>
                )}
                <LinkButton
                  variant="outline"
                  href={
                    nativeSource.data.ownHref &&
                    (memberPersonId ?? workspace.data?.selected?.self_context?.person_id) ===
                      nativeSource.data.personId
                      ? nativeSource.data.ownHref
                      : nativeSource.data.href
                  }
                  isDisabled={locked}
                >
                  {t(($) => $.inbox.sourceFlow)}
                </LinkButton>
              </section>
            )}
        </>
      }
      pagination={
        (memberPersonId || index > 0 || list.data?.next_cursor) && (
          <Pagination aria-label={t(($) => $.inbox.messages)} className="mx-0 w-auto justify-start">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  asButton
                  text={false}
                  size="icon-sm"
                  aria-label={t(($) => $.people.previous)}
                  isDisabled={locked || list.isFetching || index === 0}
                  onPress={() => {
                    setOpenedSelection(undefined);
                    setChecked([]);
                    command.reset();
                    setIndex((value) => value - 1);
                  }}
                />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  asButton
                  text={false}
                  size="icon-sm"
                  aria-label={t(($) => $.people.next)}
                  isDisabled={locked || list.isFetching || list.isError || !list.data?.next_cursor}
                  onPress={() => {
                    const next = list.data?.next_cursor;
                    if (!next || cursors.includes(next)) return;
                    setOpenedSelection(undefined);
                    setChecked([]);
                    command.reset();
                    setCursors([...cursors.slice(0, index + 1), next]);
                    setIndex((value) => value + 1);
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        )
      }
    />
  );
}
