import { useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ChevronRightIcon } from "lucide-react";
import { Text } from "react-aria-components";
import type { ManagementWorkView } from "@ftksaas/api-contracts";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from "@ftksaas/ui/components/sheet";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { ReadRetryButton } from "@/components/read-retry-button";
import { SessionCursorButtons } from "@/components/session-detail-view";
import { BackendError, keepsReadContent, temporaryReadRetry } from "../../lib/backend";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import { formatDisplayNumber } from "../../lib/display-number";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import type { ClientScope } from "../../lib/scoped-backend";
import { ApplicationEditor } from "../leads/application-editor";
import { invalidateLeadPages } from "../leads/leads-query";
import { overviewWorkKey, readOverviewWork } from "./overview-work";
import { OverviewWorkPanel } from "./overview-work-panel";

const kinds = [
  "lesson_attendance",
  "event_attendance",
  "lesson_request",
  "crm_followup",
  "application_review",
] as const;

/** One line of pending work above the calendar; its list opens in a side panel. */
export function OverviewWorkList({
  scope,
  timezone,
  isDisabled,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  timezone: string;
  isDisabled?: boolean;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [index, setIndex] = useState(0),
    [open, setOpen] = useState(false),
    [opened, setOpened] = useState<ManagementWorkView>();
  const query = useQuery({
    queryKey: [...overviewWorkKey(scope), cursors[index]],
    queryFn: async (context) => {
      const page = await readOverviewWork(scope, cursors[index], undefined, context);
      if (page.next_cursor && cursors.slice(0, index + 1).includes(page.next_cursor))
        throw Error("WORK_CURSOR_UNAVAILABLE");
      return page;
    },
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
    // Work is finished on other pages; coming back must not show the old count.
    refetchOnMount: "always",
  });
  useEffect(() => {
    if (query.error) onAccessLost(query.error);
  }, [query.error, onAccessLost]);

  const data = keepsReadContent(query) ? query.data : undefined;
  // Someone without this work has nothing to retry.
  const denied =
    query.error instanceof BackendError &&
    ["FORBIDDEN", "PLAN_FEATURE_UNAVAILABLE"].includes(query.error.code);
  const title = t(($) => $.schedule.work.title);
  const retry = query.isError && (
    <ReadRetryButton isDisabled={query.isFetching} onPress={() => void query.refetch()} />
  );
  const due = displayDateTime({ dateStyle: "short", timeStyle: "short", timeZone: timezone });

  function openTask(task: ManagementWorkView) {
    const { orgId, centerId } = scope;
    if (task.kind === "lesson_attendance")
      void navigate({
        to: "/o/$orgId/c/$centerId/sessions/$sessionId",
        params: { orgId, centerId, sessionId: task.id },
        search: { tab: "attendance" },
      });
    else if (task.kind === "event_attendance")
      void navigate({
        to: "/o/$orgId/c/$centerId/events/$eventId",
        params: { orgId, centerId, eventId: task.id },
      });
    else if (task.kind === "lesson_request")
      void navigate({
        to: "/o/$orgId/c/$centerId/requests",
        params: { orgId, centerId },
        search: { request: task.id },
      });
    else setOpened(task);
  }
  function close() {
    setOpened(undefined);
  }
  async function onSaved() {
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateLeadPages(queries, scope);
    assertCurrent();
    await queries.fetchQuery({
      queryKey: [...overviewWorkKey(scope), undefined],
      queryFn: ({ signal }) => readOverviewWork(scope, undefined, undefined, undefined, signal),
      staleTime: 0,
      retry: false,
    });
    assertCurrent();
    setCursors([undefined]);
    setIndex(0);
  }

  return (
    <>
      {query.isPending ? (
        <Skeleton className="h-10 rounded-[0.75rem]" />
      ) : data?.summary.total ? (
        <div className="flex items-center gap-1">
          <Button
            variant="outline-subtle"
            className="h-10 min-w-0 flex-1 justify-start gap-2 rounded-[0.75rem] bg-card px-3 font-normal"
            isDisabled={isDisabled}
            onPress={() => setOpen(true)}
          >
            <span className="font-medium">{title}</span>
            <Badge variant="secondary">{formatDisplayNumber(data.summary.total)}</Badge>
            <span className="min-w-0 flex-1 truncate text-start text-muted-foreground">
              {kinds
                .filter((kind) => data.summary[kind])
                .map(
                  (kind) =>
                    `${t(($) => $.schedule.work.kinds[kind])} ${formatDisplayNumber(data.summary[kind])}`,
                )
                .join(" · ")}
            </span>
            <ChevronRightIcon className="text-muted-foreground" />
          </Button>
          {retry}
        </div>
      ) : query.isError && !data && !denied ? (
        <div className="flex h-10 items-center gap-1 text-sm text-muted-foreground">
          <p role="status">{t(($) => $.schedule.work.unread)}</p>
          {retry}
        </div>
      ) : null}
      <Sheet
        isOpen={open && !opened}
        onOpenChange={setOpen}
        closeLabel={t(($) => $.schedule.close)}
        closeButtonStyle="ghost"
      >
        <SheetHeader className="pe-16">
          <SheetTitle className="flex items-center gap-1">
            {title}
            {retry}
          </SheetTitle>
          <Text slot="description" elementType="div">
            <SheetDescription>{t(($) => $.schedule.work.description)}</SheetDescription>
          </Text>
        </SheetHeader>
        {!data?.items.length && (
          <Empty>
            <EmptyDescription>
              {t(($) =>
                !data
                  ? $.schedule.work.unread
                  : data.summary.total
                    ? $.schedule.work.pageEmpty
                    : $.schedule.work.empty,
              )}
            </EmptyDescription>
          </Empty>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-label={title}>
          {data?.items.map((task) => (
            <li key={`${task.kind}:${task.id}`} className="border-b last:border-b-0">
              <Button
                variant="ghost"
                className="h-auto w-full justify-between gap-3 px-2 py-2.5 text-start font-normal whitespace-normal"
                isDisabled={query.isPlaceholderData}
                onPress={() => openTask(task)}
              >
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-xs text-muted-foreground">
                    {t(($) => $.schedule.work.kinds[task.kind])}
                  </span>
                  <span className="font-medium wrap-anywhere">{task.title}</span>
                  {(task.person_name || task.due_at) && (
                    <span className="text-xs text-muted-foreground">
                      {[
                        task.person_name,
                        task.due_at &&
                          t(($) => $.schedule.work.due, {
                            date: due.format(new Date(task.due_at)),
                          }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
                <ChevronRightIcon className="text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
        {(index > 0 || data?.next_cursor) && (
          <div className="border-t px-5 py-3">
            <SessionCursorButtons
              label={title}
              disabled={query.isFetching}
              previous={index > 0 ? () => setIndex(index - 1) : undefined}
              next={
                data?.next_cursor
                  ? () => {
                      setCursors([...cursors.slice(0, index + 1), data.next_cursor!]);
                      setIndex(index + 1);
                    }
                  : undefined
              }
            />
          </div>
        )}
      </Sheet>
      {opened?.kind === "application_review" ? (
        <ApplicationEditor
          scope={scope}
          id={opened.id}
          canReview
          onClose={close}
          onSaved={onSaved}
          onLockChange={onLockChange}
        />
      ) : (
        opened && (
          <OverviewWorkPanel
            key={`${opened.id}:${opened.version}`}
            scope={scope}
            task={opened}
            onClose={close}
            onReload={() => {
              close();
              void query.refetch();
            }}
            onSaved={onSaved}
            onLockChange={onLockChange}
            onAccessLost={onAccessLost}
          />
        )
      )}
    </>
  );
}
