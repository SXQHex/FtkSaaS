import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCompletion } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import { v7 as uuidv7 } from "uuid";
import { PencilIcon } from "lucide-react";
import type { AccountSessionView } from "@ftksaas/api-contracts";
import { getSupabaseClient } from "../../lib/supabase";
import { invalidateAccountProjections, verifiedAccountForId } from "../auth/account-query";
import { capturePrivateReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { readSessions, revokeSession } from "./sessions";
import { RevokeOthers } from "./revoke-others";
import { SessionLabel } from "./session-label";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  CardAction,
} from "@ftksaas/ui/components/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@ftksaas/ui/components/table";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Skeleton } from "@ftksaas/ui/components/skeleton";

type SessionRefresh = "first-page" | "visible-pages";

export function SessionsPanel({ accountId }: { accountId: string }) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const router = useRouter();
  const queries = useQueryClient();
  const [labelConflict, setLabelConflict] = useState(false);
  const [editing, setEditing] = useState<AccountSessionView>();
  const [revoking, setRevoking] = useState<string>();
  const pending = revoking !== undefined;
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshError, setRefreshError] = useState<SessionRefresh>();
  const [completed, setCompleted] = useState<string>();
  const intents = useRef(new Map<string, string>());
  const sessionKey = ["account-sessions", accountId] as const;
  const historyKey = ["account-security-history", accountId] as const;
  const sessions = useInfiniteQuery({
    queryKey: sessionKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => readSessions(pageParam, signal),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  async function refresh(mode: SessionRefresh = "first-page") {
    setRefreshing(true);
    setRefreshError(undefined);
    const assertCurrent = capturePrivateReadback(queries);
    try {
      const affected = [sessionKey, historyKey];
      // Revalidate loaded rows from the start for label edits and uncertain
      // revocations. A confirmed revocation changes the list's membership.
      await invalidateCachedFamilies(
        queries,
        affected,
        mode === "visible-pages" ? [historyKey] : affected,
      );
      assertCurrent();
      await invalidateAccountProjections(queries);
      assertCurrent();
      await Promise.all([
        verifiedAccountForId(queries, accountId, true),
        sessions.refetch({ throwOnError: true }),
      ]);
      assertCurrent();
      await router.invalidate();
    } catch {
      setRefreshError(mode);
    } finally {
      setRefreshing(false);
    }
  }
  async function revoke(sessionId: string) {
    setRevoking(sessionId);
    setFailed(false);
    setCompleted(undefined);
    let key = intents.current.get(sessionId);
    if (!key) {
      key = uuidv7();
      intents.current.set(sessionId, key);
    }
    let currentRevoked = false;
    let confirmed = false;
    try {
      const result = await revokeSession(sessionId, key);
      confirmed = true;
      currentRevoked = result.current_revoked;
      if (currentRevoked) {
        try {
          const { error } = await getSupabaseClient().auth.signOut({ scope: "local" });
          if (error) throw error;
        } finally {
          queries.clear();
          await router.navigate({ to: "/login", replace: true });
        }
        return;
      }
      intents.current.delete(sessionId);
      setCompleted(t(($) => $.sessions.completed.closed));
    } catch {
      setFailed(true);
    } finally {
      if (!currentRevoked) await refresh(confirmed ? "first-page" : "visible-pages");
      setRevoking(undefined);
    }
  }
  /** Bildirim yalnız başarılı yazmanın listesi yeniden okununca gösterilir. */
  function finish(message: string | undefined, mode?: SessionRefresh) {
    setCompleted(message);
    return refresh(mode);
  }
  useCompletion(!pending && !refreshing && !refreshError ? completed : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t(($) => $.sessions.title)}</h2>
        </CardTitle>
        <CardDescription>{t(($) => $.sessions.description)}</CardDescription>
        <CardAction>
          <RevokeOthers
            onRefresh={(done) => finish(done ? t(($) => $.sessions.completed.others) : undefined)}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="min-w-0">
        {labelConflict && (
          <Alert>
            <AlertDescription>{t(($) => $.sessions.labelConflict)}</AlertDescription>
          </Alert>
        )}
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.sessions.revokeError)}</AlertDescription>
          </Alert>
        )}
        {refreshError && (
          <Alert variant="destructive">
            <AlertDescription>
              {t(($) => $.sessions.refreshError)}{" "}
              <Button
                variant="outline"
                size="sm"
                isDisabled={refreshing}
                onPress={() => {
                  void refresh(refreshError);
                }}
              >
                {t(($) => $.auth.retry)}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {sessions.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : sessions.isError ? (
          <Alert variant="destructive">
            <AlertDescription>
              {t(($) => $.sessions.readError)}{" "}
              <Button
                variant="outline"
                size="sm"
                onPress={() => {
                  void sessions.refetch();
                }}
              >
                {t(($) => $.auth.retry)}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <Table className="min-w-[34rem]" aria-label={t(($) => $.sessions.title)}>
            <TableHeader>
              <TableHead id="device" isRowHeader>
                {t(($) => $.sessions.device)}
              </TableHead>
              <TableHead id="refreshed">{t(($) => $.sessions.refreshed)}</TableHead>
              <TableHead id="actions">
                <span className="sr-only">{t(($) => $.sessions.actions)}</span>
              </TableHead>
            </TableHeader>
            <TableBody renderEmptyState={() => t(($) => $.sessions.empty)}>
              {sessions.data.pages
                .flatMap((page) => page.items)
                .map((session) => (
                  <TableRow id={session.session_id} key={session.session_id}>
                    <TableCell>
                      <div className="flex max-w-sm flex-wrap items-center gap-2">
                        <span className="break-all font-medium">
                          {session.label ||
                            session.user_agent ||
                            t(($) => $.sessions.unknownDevice)}
                        </span>
                        {session.current && <Badge>{t(($) => $.sessions.current)}</Badge>}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          isDisabled={pending || refreshing}
                          aria-label={t(($) => $.sessions.editLabel, {
                            name:
                              session.label ||
                              session.user_agent ||
                              t(($) => $.sessions.unknownDevice),
                          })}
                          onPress={() => {
                            setLabelConflict(false);
                            setEditing(session);
                          }}
                        >
                          <PencilIcon />
                        </Button>
                      </div>
                      {session.label && session.user_agent && (
                        <p className="max-w-sm break-all text-muted-foreground">
                          {session.user_agent}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <time dateTime={session.last_refreshed_at}>
                        {displayDateTime("tr-TR", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(session.last_refreshed_at))}
                      </time>
                    </TableCell>
                    <TableCell>
                      {!session.current && (
                        <PendingButton
                          pending={revoking === session.session_id}
                          variant="ghost"
                          size="sm"
                          isDisabled={pending || refreshing}
                          onPress={() => {
                            void revoke(session.session_id);
                          }}
                        >
                          {t(($) => $.sessions.close)}
                        </PendingButton>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        )}
        {editing && (
          <SessionLabel
            session={editing}
            onClose={(conflict = false) => {
              setEditing(undefined);
              setLabelConflict(conflict);
            }}
            onRefresh={(done) =>
              finish(done ? t(($) => $.sessions.completed.label) : undefined, "visible-pages")
            }
          />
        )}
      </CardContent>
      {sessions.hasNextPage && (
        <CardFooter>
          <Button
            variant="outline"
            isDisabled={pending || refreshing || sessions.isFetching}
            onPress={() => {
              void sessions.fetchNextPage();
            }}
          >
            {t(($) => $.security.more)}
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
