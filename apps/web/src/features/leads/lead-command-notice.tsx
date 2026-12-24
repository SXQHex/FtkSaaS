import { useTranslation } from "react-i18next";
import type { useMemberCommand } from "../member-profile/use-member-command";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { PlanLimitMessage } from "../states/plan-limit-state";
type Command = Pick<
  ReturnType<typeof useMemberCommand>,
  "state" | "planLimit" | "busy" | "retry" | "readReceipt"
>;
export function LeadCommandNotice({
  command,
  onReload,
}: {
  command: Command;
  onReload?: () => void;
}) {
  const { t } = useTranslation();
  const { state } = command;
  // Bekleme basılan düğmede, sonuç ortak bildirimde gösterilir.
  if (state === "ready" || state === "writing" || state === "saved") return null;
  const message = {
    unknown: t(($) => $.leads.commandStates.unknown),
    pending: t(($) => $.leads.commandStates.pending),
    "saved-unread": t(($) => $.leads.commandStates["saved-unread"]),
    stale: t(($) => $.leads.commandStates.stale),
    rejected: t(($) => $.leads.commandStates.rejected),
  }[state];
  return (
    <Alert variant={state === "unknown" || state === "rejected" ? "destructive" : "default"}>
      <AlertDescription>
        <p role="status">
          <PlanLimitMessage limit={command.planLimit} fallback={message} />
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {["unknown", "pending", "saved-unread"].includes(state) && (
            <Button
              variant="outline"
              size="sm"
              isDisabled={command.busy}
              onPress={() => void command.readReceipt()}
            >
              {t(($) => $.finance.readResult)}
            </Button>
          )}
          {state === "unknown" && (
            <Button
              variant="outline"
              size="sm"
              isDisabled={command.busy}
              onPress={() => void command.retry()}
            >
              {t(($) => $.studio.retrySameRequest)}
            </Button>
          )}
          {(state === "stale" || state === "rejected") && onReload && (
            <Button variant="outline" size="sm" isDisabled={command.busy} onPress={onReload}>
              {t(($) => $.profile.loadCurrent)}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
