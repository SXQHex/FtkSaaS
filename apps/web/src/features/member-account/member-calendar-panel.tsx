import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { PrivateSessionRevision } from "../auth/private-session-revision";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import { useContext, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { v7 as uuidv7 } from "uuid";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import type {
  PersonalCalendarCredentialMutation,
  PersonalCalendarMutation,
} from "@ftksaas/api-contracts";
import {
  readMemberCalendars,
  readCalendarLinks,
  selectMemberCalendars,
  writeMemberCalendar,
  calendarCredential,
  calendarLinkMatchesScope,
  type CalendarIntent,
  type CalendarKind,
  type CalendarScope,
} from "./member-calendar";
import { AccountCalendarView } from "./member-account-view";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Badge } from "@ftksaas/ui/components/badge";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@ftksaas/ui/components/item";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
export function MemberCalendarPanel({
  scope,
  kind = "lessons",
  onLockChange,
  disabled = false,
}: {
  scope: CalendarScope;
  kind?: CalendarKind;
  onLockChange: (locked: boolean) => void;
  disabled?: boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation(),
    router = useRouter(),
    queries = useQueryClient();
  const sessionRevision = useContext(PrivateSessionRevision);
  const queryKey = scope.studioCenterId
    ? ["member-calendar", scope.accountId, scope.orgId, scope.studioCenterId]
    : ["member-calendar", scope.accountId, "personal"];
  const query = useQuery({
    queryKey,
    queryFn: (readContext) => readCalendarLinks(scope, readContext),
    select: (snapshot) => selectMemberCalendars(scope, snapshot),
    retry: false,
  });
  const [intent, setIntent] = useState<CalendarIntent>(),
    [reviewed, setReviewed] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<
      "ready" | "unknown" | "saved-unread" | "saved" | "stale" | "rejected"
    >("ready"),
    [credential, setCredential] = useState<{
      value: string;
      version: number;
      id: string;
      revision: number;
    }>(),
    [copied, setCopied] = useState(false),
    [copyFailed, setCopyFailed] = useState(false);
  const executing = useRef(false),
    writeRevision = useRef<number | undefined>(undefined),
    ack = useRef<PersonalCalendarMutation | PersonalCalendarCredentialMutation>(undefined);
  const locked = busy || notice === "unknown" || notice === "saved-unread";
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useBlocker({
    shouldBlockFn: () => executing.current || locked,
    enableBeforeUnload: locked,
    disabled: !locked,
  });
  function select(next: CalendarIntent) {
    if (locked || disabled) return;
    ack.current = undefined;
    writeRevision.current = undefined;
    setIntent(next);
    setReviewed(false);
    setNotice("ready");
    setCredential(undefined);
    setCopied(false);
    setCopyFailed(false);
  }
  function close() {
    if (locked) return;
    ack.current = undefined;
    setIntent(undefined);
    setCredential(undefined);
  }
  // Yeni bağlantı yalnız bu panelde bir kez görünür; oluşturma ve yenileme paneli açık bırakır.
  useCompletion(
    notice === "saved" && intent?.action === "revoke"
      ? t(($) => $.memberAccount.calendarRevoked)
      : undefined,
    close,
  );
  async function reread() {
    const result = ack.current;
    if (!result) throw new Error("CALENDAR_ACK_REQUIRED");
    const expectedKinds = intent?.action === "create" ? [intent.kind] : intent?.link.kinds;
    if (
      result.primary_id !== scope.accountId ||
      !calendarLinkMatchesScope(scope, result.link) ||
      !intent ||
      !expectedKinds ||
      (intent.action !== "create" && result.link.id !== intent.link.id) ||
      result.link.kinds.length !== expectedKinds.length ||
      !expectedKinds.every((item) => result.link.kinds.includes(item))
    )
      throw new Error("CALENDAR_RESULT_MISMATCH");
    // Revealing a native subscription credential requires a strict result read,
    // independent of the account proof used by the ordinary calendar Query.
    const assertCurrent = capturePrivateReadback(queries);
    await queries.cancelQueries({ queryKey, exact: true });
    assertCurrent();
    const next = await queries.fetchQuery({
      queryKey,
      queryFn: ({ signal }) => readCalendarLinks(scope, undefined, signal),
      staleTime: 0,
      retry: false,
    });
    assertCurrent();
    const current = next.links.find(
      (row) => row.id === result.link.id && calendarLinkMatchesScope(scope, row),
    );
    if (
      !current ||
      current.version < result.link.version ||
      current.kinds.length !== expectedKinds.length ||
      !expectedKinds.every((item) => current.kinds.includes(item)) ||
      current.state !== (intent.action === "revoke" ? "revoked" : "active")
    )
      throw new Error("CALENDAR_RESULT_UNREAD");
    if (
      current.version === result.link.version &&
      intent.action !== "revoke" &&
      writeRevision.current === sessionRevision &&
      "subscription_url" in result
    ) {
      setCredential({
        value: calendarCredential(result.subscription_url),
        id: current.id,
        version: current.version,
        revision: sessionRevision,
      });
    }
    setNotice("saved");
  }
  async function execute() {
    if (!intent || executing.current || (!reviewed && notice === "ready")) return;
    executing.current = true;
    setBusy(true);
    try {
      if (!ack.current) {
        if (notice === "ready" && intent.action !== "create") {
          const current = await readMemberCalendars(scope),
            row = current.links.find((row) => row.id === intent.link.id);
          if (!row || row.version !== intent.link.version || row.state !== "active") {
            setNotice("stale");
            await query.refetch();
            return;
          }
        }
        writeRevision.current ??= sessionRevision;
        ack.current = await writeMemberCalendar(scope, intent);
      }
      await reread();
    } catch (error) {
      if (
        (error instanceof Error && ["ACCOUNT_CHANGED", "AUTH_REQUIRED"].includes(error.message)) ||
        (error instanceof BackendError && ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code))
      ) {
        setCredential(undefined);
        setNotice("rejected");
        void router.invalidate();
      } else if (error instanceof Error && error.message === "CALENDAR_RESULT_MISMATCH") {
        ack.current = undefined;
        setNotice("rejected");
      } else if (ack.current) setNotice("saved-unread");
      else if (error instanceof BackendError && error.code === "VERSION_CONFLICT")
        setNotice("stale");
      else if (
        error instanceof BackendError &&
        !error.retryable &&
        error.code !== "TRANSPORT_ERROR"
      )
        setNotice("rejected");
      else setNotice("unknown");
    } finally {
      executing.current = false;
      setBusy(false);
    }
  }
  async function copyCredential() {
    if (!visibleCredential) return;
    try {
      await navigator.clipboard.writeText(visibleCredential);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  }
  const noticeMessage = {
    ready: "",
    unknown: t(($) => $.memberAccount.calendarNotices.unknown),
    "saved-unread": t(($) => $.memberAccount.calendarNotices["saved-unread"]),
    saved: t(($) => $.memberAccount.calendarNotices.saved),
    stale: t(($) => $.memberAccount.calendarNotices.stale),
    rejected: t(($) => $.memberAccount.calendarNotices.rejected),
  }[notice];
  const names = {
    create: t(($) => $.memberAccount.calendarCreate),
    rotate: t(($) => $.memberAccount.calendarRotate),
    revoke: t(($) => $.memberAccount.calendarRevoke),
  };
  const links =
    query.isError || query.isFetching
      ? undefined
      : query.data?.links.filter((link) => link.kinds.includes(kind));
  const visibleCredential =
    credential &&
    credential.revision === sessionRevision &&
    links?.some(
      (link) =>
        link.id === credential.id && link.version === credential.version && link.state === "active",
    )
      ? credential.value
      : undefined;
  return (
    <>
      {links && (
        <ItemGroup>
          {links?.map((link) => (
            <Item role="listitem" key={link.id} size="xs">
              <ItemContent>
                <ItemTitle>
                  {t(($) => $.memberAccount.calendarTitle)}{" "}
                  <Badge variant={link.state === "active" ? "success" : "secondary"}>
                    {t(($) => $.memberAccount.calendarStates[link.state])}
                  </Badge>
                </ItemTitle>
                <ItemDescription>
                  {link.kinds
                    .map((kind) => t(($) => $.memberAccount.calendarKinds[kind]))
                    .join(" · ")}{" "}
                  ·{" "}
                  {displayDateTime("tr-TR", { dateStyle: "medium" }).format(
                    new Date(link.created_at),
                  )}
                </ItemDescription>
              </ItemContent>
              {link.state === "active" && (
                <ItemActions className="flex-wrap">
                  <Button
                    size="sm"
                    variant="outline"
                    isDisabled={disabled || locked || query.isError || !query.data?.ready}
                    onPress={() => select({ action: "rotate", link, key: uuidv7() })}
                  >
                    {names.rotate}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    isDisabled={disabled || locked || query.isError}
                    onPress={() => select({ action: "revoke", link, key: uuidv7() })}
                  >
                    {names.revoke}
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))}
        </ItemGroup>
      )}
      <AccountCalendarView
        notice={
          <>
            {query.isPending && <MemberReadSkeleton label={t(($) => $.memberAccount.loading)} />}
            {query.isError && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(($) => $.memberAccount.calendarReadFailed)}{" "}
                  <Button
                    variant="outline"
                    size="sm"
                    isDisabled={locked}
                    onPress={() => void query.refetch()}
                  >
                    {t(($) => $.auth.retry)}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {links?.length === 0 && <p>{t(($) => $.memberAccount.calendarEmpty)}</p>}
            {query.data && !query.data.ready && (
              <p>{t(($) => $.memberAccount.calendarUnavailable)}</p>
            )}
          </>
        }
        actions={
          <Button
            isDisabled={
              disabled ||
              locked ||
              query.isError ||
              query.isFetching ||
              !query.data?.ready ||
              !query.data.supportedKinds.includes(kind)
            }
            onPress={() => select({ action: "create", kind, key: uuidv7() })}
          >
            {names.create}
          </Button>
        }
      />
      <Sheet
        isOpen={Boolean(intent)}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        isDismissable={!locked}
        isKeyboardDismissDisabled={locked}
        showCloseButton={!locked}
      >
        <SheetHeader>
          <SheetTitle>{intent ? names[intent.action] : names.create}</SheetTitle>
          <SheetDescription>{t(($) => $.memberAccount.calendarConfirm)}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          {notice === "ready" && (
            <Checkbox isSelected={reviewed} isDisabled={busy} onChange={setReviewed}>
              {t(($) => $.memberAccount.calendarReview)}
            </Checkbox>
          )}
          {notice !== "ready" && (
            <Alert
              variant={notice === "unknown" || notice === "rejected" ? "destructive" : "default"}
            >
              <AlertDescription>{noticeMessage}</AlertDescription>
            </Alert>
          )}
          {visibleCredential && (
            <AccountCalendarView
              credential={visibleCredential}
              actions={
                <Button
                  variant="outline"
                  isDisabled={busy}
                  onPress={() => {
                    void copyCredential();
                  }}
                >
                  {t(($) => $.memberAccount.calendarCopy)}
                </Button>
              }
              notice={
                copied ? (
                  <p role="status">{t(($) => $.memberAccount.copied)}</p>
                ) : copyFailed ? (
                  <p role="alert">{t(($) => $.memberAccount.copyFailed)}</p>
                ) : undefined
              }
            />
          )}
        </div>
        <SheetFooter className="flex-wrap">
          <Button
            autoFocus={intent?.action === "revoke"}
            variant="outline"
            isDisabled={locked}
            onPress={close}
          >
            {t(($) => $.accountDeletion.close)}
          </Button>
          {(notice === "ready" || notice === "unknown" || notice === "saved-unread") && (
            <PendingButton
              pending={busy}
              isDisabled={notice === "ready" && !reviewed}
              variant={intent?.action === "revoke" ? "destructive" : "default"}
              onPress={() => void execute()}
            >
              {notice === "ready" && intent ? names[intent.action] : t(($) => $.auth.retry)}
            </PendingButton>
          )}
        </SheetFooter>
      </Sheet>
    </>
  );
}
