import { useDisplayTimeZone } from "../../lib/display-time-zone";
import { useTranslation } from "react-i18next";
import { LockIcon } from "lucide-react";
import { Text } from "react-aria-components";
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@ftksaas/ui/components/alert-dialog";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import { StateView } from "../states/state-view";
import { EventCommandNotice } from "../events/event-command-notice";
import { PlanLimitMessage } from "../states/plan-limit-state";
import { quietHoursEnd } from "./automation-discovery";
import type { AutomationRunNow } from "./automation-command";
import type { AutomationSegmentCell } from "./automation-presentation";

/**
 * "Şimdi çalıştır" (WF16 discovery:run_preview → automation_save_v1.run_now). The dialog shows the
 * read preview only; confirm is enabled solely in the "ready" state and success is reported by
 * the caller after the native readback.
 */
export function AutomationRunDialog({
  run,
  segment,
  onReload,
}: {
  run: AutomationRunNow;
  segment?: AutomationSegmentCell;
  onReload: () => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const { t } = useTranslation();
  const target = run.target;
  // After the confirmed readback the caller shows the result; the dialog closes.
  if (!target || run.result) return null;
  const { preview, previewState } = run;
  const blocked = previewState === "blocked";
  const recovering = run.state === "unknown" || run.state === "saved-unread";
  const busy = run.locked || recovering;
  return (
    <AlertDialog
      className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto rounded-(--radius-card) border bg-card p-0 text-card-foreground ring-0 data-[size=default]:max-w-[min(26rem,calc(100%-2rem))] data-[size=default]:sm:max-w-[min(26rem,calc(100%-2rem))] dark:ring-0"
      overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
      isOpen
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(open) => {
        if (!open) run.close();
      }}
    >
      <AlertDialogHeader className="place-items-start gap-3 px-5 pt-4 text-left">
        <AlertDialogTitle>
          {blocked ? t(($) => $.automation.run.blockedTitle) : t(($) => $.automation.run.title)}
        </AlertDialogTitle>
        <Text slot="description" elementType="div">
          <AlertDialogDescription>
            {preview && !blocked
              ? segment?.kind === "named"
                ? t(($) => $.automation.run.segmentSummary, {
                    name: target.name,
                    segment: segment.name,
                    count: preview.counts.targets,
                  })
                : t(($) => $.automation.run.summary, {
                    name: target.name,
                    count: preview.counts.targets,
                  })
              : target.name}
          </AlertDialogDescription>
        </Text>
      </AlertDialogHeader>
      {/* Long previews scroll; the region is focusable so keyboard users can scroll it. */}
      <div
        role="region"
        aria-label={target.name}
        tabIndex={0}
        className="grid max-h-[50vh] gap-3 overflow-y-auto px-5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {previewState === "loading" && <StateView kind="loading" compact headingLevel={3} />}
        {previewState === "forbidden" && <StateView kind="forbidden" compact headingLevel={3} />}
        {previewState === "plan-denied" && (
          <StateView kind="planUnavailable" compact headingLevel={3} />
        )}
        {previewState === "error" && (
          <Alert variant="destructive">
            <AlertDescription>
              <p role="alert">{t(($) => $.automation.run.readError)}</p>
              <Button variant="outline" size="sm" isDisabled={busy} onPress={run.refreshPreview}>
                {t(($) => $.auth.retry)}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {blocked && preview?.blockedReason && (
          <p className="text-muted-foreground">
            {t(($) => $.automation.run.blocked[preview.blockedReason!])}
          </p>
        )}
        {preview && !blocked && previewState !== "loading" && previewState !== "error" && (
          <>
            {preview.rows.length ? (
              <ul className="divide-y rounded-[0.625rem] border">
                {preview.rows.map((row) => {
                  const quiet = quietHoursEnd(row.emailEffect, displayTimeZone);
                  return (
                    <li
                      key={row.personId}
                      className="flex items-start justify-between gap-3 px-3 py-2.5"
                    >
                      <span className="font-medium">
                        {row.name}
                        {quiet && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {t(($) => $.automation.quietUntil, { until: quiet.until })}
                          </span>
                        )}
                      </span>
                      <span className={row.outcome === "eligible" ? "" : "text-muted-foreground"}>
                        {row.outcome === "eligible"
                          ? t(($) => $.automation.run.eligible[preview.action])
                          : t(($) => $.automation.run.skipped, {
                              reason: row.skipReason
                                ? t(($) => $.automation.run.skipReasons[row.skipReason!])
                                : t(($) => $.automation.unknown),
                            })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-muted-foreground">{t(($) => $.automation.run.noMatch)}</p>
            )}
            {run.hasMore && (
              <Button variant="outline" size="sm" isDisabled={busy} onPress={run.onLoadMore}>
                {t(($) => $.automation.run.loadMore)}
              </Button>
            )}
            <p className="flex items-start gap-2 pb-1 text-xs text-muted-foreground">
              <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              {t(($) => $.automation.run.note)}
            </p>
          </>
        )}
        {run.error && (
          <Alert variant="destructive">
            <AlertDescription>
              <p role="alert">
                <PlanLimitMessage
                  limit={run.error.kind === "plan" ? run.command.planLimit : undefined}
                  fallback={t(($) => $.automation.commandErrors[run.error!.kind])}
                />
              </p>
              {(run.error.kind === "preview-stale" || run.error.kind === "conflict") && (
                <Button variant="outline" size="sm" isDisabled={busy} onPress={run.refreshPreview}>
                  {t(($) => $.automation.run.refresh)}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
        {recovering && !run.command.busy && (
          <EventCommandNotice command={run.command} onReload={onReload} />
        )}
      </div>
      <AlertDialogFooter className="flex-row flex-wrap justify-end border-t bg-muted/50 px-5 py-2.5">
        <AlertDialogCancel isDisabled={busy} onPress={run.close}>
          {t(($) => $.automation.cancel)}
        </AlertDialogCancel>
        {!blocked && (
          <PendingButton
            pending={run.command.busy}
            isDisabled={busy || previewState !== "ready"}
            onPress={run.confirm}
          >
            {previewState === "ready" && preview
              ? t(($) => $.automation.run.confirm, { count: preview.counts.eligible })
              : t(($) => $.automation.run.empty)}
          </PendingButton>
        )}
      </AlertDialogFooter>
    </AlertDialog>
  );
}
