import { useTranslation } from "react-i18next";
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
import { StateView } from "../states/state-view";
import { EventCommandNotice } from "../events/event-command-notice";
import { PlanLimitMessage } from "../states/plan-limit-state";
import type { AutomationRunNow } from "./automation-command";

/**
 * "Şimdi çalıştır" (WF16 discovery:run_preview → automation_save_v1.run_now). The dialog shows the
 * read preview only; confirm is enabled solely in the "ready" state and success is reported by
 * the caller after the native readback.
 */
export function AutomationRunDialog({
  run,
  onReload,
}: {
  run: AutomationRunNow;
  onReload: () => void;
}) {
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
      isOpen
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(open) => {
        if (!open) run.close();
      }}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          {blocked ? t(($) => $.automation.run.blockedTitle) : t(($) => $.automation.run.title)}
        </AlertDialogTitle>
        <Text slot="description" elementType="div">
          <AlertDialogDescription>
            {preview && !blocked
              ? t(($) => $.automation.run.summary, {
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
        className="grid max-h-[50vh] gap-3 overflow-y-auto rounded-md text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
              <ul className="divide-y rounded-md border">
                {preview.rows.map((row) => (
                  <li key={row.personId} className="flex justify-between gap-3 px-3 py-2">
                    <span className="font-medium">{row.name}</span>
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
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">{t(($) => $.automation.run.noMatch)}</p>
            )}
            {run.hasMore && (
              <Button variant="outline" size="sm" isDisabled={busy} onPress={run.onLoadMore}>
                {t(($) => $.automation.run.loadMore)}
              </Button>
            )}
            <p className="text-muted-foreground">{t(($) => $.automation.run.note)}</p>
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
      <AlertDialogFooter>
        <AlertDialogCancel isDisabled={busy} onPress={run.close}>
          {t(($) => $.automation.cancel)}
        </AlertDialogCancel>
        {!blocked && (
          <Button isDisabled={busy || previewState !== "ready"} onPress={run.confirm}>
            {previewState === "ready" && preview
              ? t(($) => $.automation.run.confirm, { count: preview.counts.eligible })
              : t(($) => $.automation.run.empty)}
          </Button>
        )}
      </AlertDialogFooter>
    </AlertDialog>
  );
}
