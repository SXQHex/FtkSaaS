import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import type { useMemberCommand } from "../member-profile/use-member-command";

type Command = Pick<
  ReturnType<typeof useMemberCommand<unknown, unknown>>,
  "state" | "busy" | "readReceipt" | "retry"
>;

/** Sonucu belirsiz kalan sabit grup kaydının durumu ve güvenli yineleme düğmeleri. */
export function CommandRecovery({ command }: { command: Command }) {
  const { t } = useTranslation();
  const { state } = command;
  const statusText =
    state === "ready" || state === "writing" || state === "saved"
      ? undefined
      : t(($) => $.scheduleRoster.states[state]);
  return (
    <>
      {statusText && (
        <Alert role="status">
          <AlertDescription>{statusText}</AlertDescription>
        </Alert>
      )}
      {["unknown", "pending", "saved-unread"].includes(command.state) && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            isDisabled={command.busy}
            onPress={() => {
              void command.readReceipt();
            }}
          >
            {t(($) => $.products.readAgain)}
          </Button>
          {command.state === "unknown" && (
            <Button
              variant="outline"
              isDisabled={command.busy}
              onPress={() => {
                void command.retry();
              }}
            >
              {t(($) => $.products.retryWrite)}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
