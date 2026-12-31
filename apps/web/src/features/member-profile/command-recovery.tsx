import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import type { useMemberCommand } from "./use-member-command";

/** What can still be done when a write's result is not known. */
export function CommandRecovery({
  command: { state, busy, readReceipt, retry },
}: {
  command: Pick<
    ReturnType<typeof useMemberCommand<unknown, unknown>>,
    "state" | "busy" | "readReceipt" | "retry"
  >;
}) {
  const { t } = useTranslation();
  if (!["unknown", "pending", "saved-unread"].includes(state)) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" isDisabled={busy} onPress={() => void readReceipt()}>
        {t(($) => $.finance.readResult)}
      </Button>
      {state === "unknown" && (
        <Button variant="outline" isDisabled={busy} onPress={() => void retry()}>
          {t(($) => $.finance.retrySame)}
        </Button>
      )}
    </div>
  );
}
