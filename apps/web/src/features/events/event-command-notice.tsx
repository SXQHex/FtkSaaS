import { useTranslation } from "react-i18next";
import type { useMemberCommand } from "../member-profile/use-member-command";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@ftksaas/ui/components/dialog";
import type { ReactNode } from "react";
import { PlanLimitMessage } from "../states/plan-limit-state";

export function EventCommandRecovery({
  locked,
  onClose,
  children,
}: {
  locked: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      isOpen
      showCloseButton={!locked}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t(($) => $.eventDetail.title)}</DialogTitle>
        <DialogDescription>{t(($) => $.events.sourceError)}</DialogDescription>
      </DialogHeader>
      {children}
    </Dialog>
  );
}

export function EventCommandNotice({
  command,
  onReload,
  receiptAvailable = true,
  retryAvailable = true,
}: {
  command: Pick<
    ReturnType<typeof useMemberCommand>,
    "state" | "planLimit" | "busy" | "retry" | "readReceipt"
  >;
  onReload: () => void;
  receiptAvailable?: boolean;
  retryAvailable?: boolean;
}) {
  const { t } = useTranslation();
  // Yazma işareti basılan düğmede, sonuç ortak bildirimde gösterilir; burada yalnız çözülmemiş durumlar kalır.
  const { state } = command;
  if (state === "ready" || state === "writing" || state === "saved") return null;
  return (
    <Alert
      variant={
        command.state === "rejected" || command.state === "unknown" ? "destructive" : "default"
      }
    >
      <AlertDescription>
        <p role="status">
          <PlanLimitMessage
            limit={command.planLimit}
            fallback={t(($) => $.events.commandStates[state])}
          />
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {(command.state === "saved-unread" ||
            (receiptAvailable && ["unknown", "pending"].includes(command.state))) && (
            <Button
              variant="outline"
              size="sm"
              isDisabled={command.busy}
              onPress={() => {
                void command.readReceipt();
              }}
            >
              {t(($) => $.finance.readResult)}
            </Button>
          )}
          {retryAvailable &&
            (command.state === "unknown" || (!receiptAvailable && command.state === "pending")) && (
              <Button
                variant="outline"
                size="sm"
                isDisabled={command.busy}
                onPress={() => {
                  void command.retry();
                }}
              >
                {t(($) => $.studio.retrySameRequest)}
              </Button>
            )}
          {["stale", "rejected"].includes(command.state) && (
            <Button variant="outline" size="sm" isDisabled={command.busy} onPress={onReload}>
              {t(($) => $.profile.loadCurrent)}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
