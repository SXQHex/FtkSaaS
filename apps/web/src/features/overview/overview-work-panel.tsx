import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Text } from "react-aria-components";
import type { ManagementWorkView } from "@ftksaas/api-contracts";
import type { ClientScope } from "../../lib/scoped-backend";
import {
  BackendError,
  isTemporaryFailure,
  keepsReadContent,
  temporaryReadRetry,
} from "../../lib/backend";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { PendingButton } from "@/components/completion-notice";
import { ReadRetryButton } from "@/components/read-retry-button";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { EventCommandNotice } from "../events/event-command-notice";
import {
  readOverviewWorkSource,
  overviewFollowupIntent,
  writeOverviewFollowup,
  readOverviewFollowupReceipt,
  readOverviewFollowupResult,
} from "./overview-work";

/** Records the outcome of one followup from the pending work list. */
export function OverviewWorkPanel({
  scope,
  task,
  onClose,
  onReload,
  onSaved,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  task: ManagementWorkView;
  onClose: () => void;
  onReload: () => void;
  onSaved: () => Promise<void>;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const [outcome, setOutcome] = useState(""),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>();
  const busy = useRef(false),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const query = useQuery({
    queryKey: [
      "overview-work-source",
      scope.accountId,
      scope.orgId,
      scope.centerId,
      task.kind,
      task.id,
      task.version,
    ],
    queryFn: (context) => readOverviewWorkSource(scope, task, context),
    ...temporaryReadRetry,
    refetchOnMount: "always",
  });
  useEffect(() => {
    if (query.error) onAccessLost(query.error);
  }, [query.error, onAccessLost]);
  const command = useMemberCommand({
    write: writeOverviewFollowup,
    readReceipt: readOverviewFollowupReceipt,
    readResult: readOverviewFollowupResult,
    onRefresh: async () => {
      await onSaved();
    },
    onAccessLost,
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useCompletion(
    command.state === "saved" ? t(($) => $.leads.completed.followup.complete) : undefined,
    onClose,
  );
  const source = keepsReadContent(query) && !command.unavailable ? query.data : undefined;
  const temporary = isTemporaryFailure(query.error);
  async function apply() {
    if (!source || !outcome.trim() || busy.current || locked || command.state !== "ready") return;
    busy.current = true;
    setPreparing(true);
    setError(undefined);
    try {
      const intent = await overviewFollowupIntent(source, outcome);
      if (active.current) await command.start(intent);
    } catch (cause) {
      if (active.current && !onAccessLost(cause))
        setError(
          cause instanceof BackendError && isTemporaryFailure(cause)
            ? t(($) => $.schedule.work.unread)
            : t(($) => $.schedule.work.changed),
        );
    } finally {
      busy.current = false;
      if (active.current) setPreparing(false);
    }
  }
  return (
    <Sheet
      isOpen
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <SheetHeader>
        <SheetTitle>{task.title}</SheetTitle>
        <Text slot="description" elementType="div">
          <SheetDescription>
            {[t(($) => $.schedule.work.kinds[task.kind]), task.person_name]
              .filter(Boolean)
              .join(" · ")}
          </SheetDescription>
        </Text>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
        {(query.isError || command.unavailable) && (
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
            <p role="status">
              {t(($) => (temporary ? $.schedule.work.unread : $.schedule.work.changed))}
            </p>
            <ReadRetryButton
              isDisabled={query.isFetching}
              onPress={() => {
                if (temporary) void query.refetch();
                else onReload();
              }}
            />
          </div>
        )}
        {query.isPending && <Skeleton className="h-24" />}
        {source && (
          <>
            {source.values.note && (
              <p className="text-sm whitespace-pre-wrap wrap-anywhere">{source.values.note}</p>
            )}
            <form
              id="overview-followup-result"
              method="post"
              aria-label={t(($) => $.schedule.work.outcome)}
              onSubmit={(event) => {
                event.preventDefault();
                void apply();
              }}
            >
              <Field>
                <FieldLabel htmlFor="overview-followup-outcome">
                  {t(($) => $.schedule.work.outcome)}
                </FieldLabel>
                <Textarea
                  id="overview-followup-outcome"
                  name="outcome"
                  value={outcome}
                  required
                  readOnly={locked}
                  onChange={(event) => setOutcome(event.target.value)}
                />
              </Field>
            </form>
          </>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <EventCommandNotice command={command} onReload={onReload} />
      </div>
      <SheetFooter className="flex-wrap">
        <Button type="button" variant="outline" isDisabled={locked} onPress={onClose}>
          {t(($) => $.schedule.back)}
        </Button>
        {source && (
          <PendingButton
            type="submit"
            form="overview-followup-result"
            pending={preparing || command.busy}
            isDisabled={locked || !outcome.trim() || command.state !== "ready"}
          >
            {t(($) => $.schedule.work.save)}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
