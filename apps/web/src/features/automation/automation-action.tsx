import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AutomationJobView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { EventActionDialog } from "../events/event-action-dialog";
import { EventCommandNotice } from "../events/event-command-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import {
  automationIntent,
  automationRetryRunIntent,
  readAutomationReceipt,
  readAutomationResult,
  writeAutomation,
  type AutomationRecord,
} from "./automation";

export function AutomationAction({
  scope,
  before,
  retryJob,
  onSaved,
  onClose,
  onReload,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  before: AutomationRecord;
  retryJob: AutomationJobView | { id: string; fingerprint: string; count: number };
  onSaved: () => Promise<void>;
  onClose: () => void;
  onReload: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
}) {
  const { t } = useTranslation(),
    [reviewed, setReviewed] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<string>(),
    running = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useMemberCommand({
    write: writeAutomation,
    readReceipt: readAutomationReceipt,
    readResult: readAutomationResult,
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
    command.state === "saved" ? t(($) => $.automation.completed.retried) : undefined,
    onClose,
  );
  async function confirm() {
    if (running.current || locked || !reviewed || command.state !== "ready") return;
    running.current = true;
    setPreparing(true);
    setError(undefined);
    try {
      const intent =
        "fingerprint" in retryJob
          ? await automationRetryRunIntent(scope, before, retryJob)
          : await automationIntent(
              scope,
              structuredClone(before.definition),
              true,
              before,
              retryJob,
            );
      if (mounted.current) await command.start(intent);
    } catch (cause) {
      if (mounted.current && !onAccessLost(cause))
        setError(
          cause instanceof BackendError
            ? scheduleBackendError(cause.code, t)
            : t(($) => $.automation.invalid),
        );
    } finally {
      running.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const title =
    "fingerprint" in retryJob
      ? t(($) => $.automation.retryFailedRun)
      : t(($) => $.automation.retry);
  return (
    <EventActionDialog
      title={title}
      description={
        <>
          {before.definition.name}
          <span className="mt-2 block">
            {"fingerprint" in retryJob
              ? t(($) => $.automation.retryFailedRunBody, { count: retryJob.count })
              : t(($) => $.automation.retryHint)}
          </span>
        </>
      }
      confirmLabel={title}
      reason=""
      onReason={() => {}}
      reviewed={reviewed}
      onReviewed={setReviewed}
      onConfirm={() => {
        void confirm();
      }}
      onClose={onClose}
      locked={locked}
      pending={preparing || command.busy}
      disabled={command.state !== "ready"}
      error={error}
      notice={<EventCommandNotice command={command} onReload={onReload} />}
    />
  );
}
