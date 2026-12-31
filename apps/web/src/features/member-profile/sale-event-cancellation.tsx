import { CommandRecovery } from "./command-recovery";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { v7 as uuidv7 } from "uuid";
import type { ManagementStateView } from "@ftksaas/api-contracts";
import { scopedBackend, type ClientScope } from "../../lib/scoped-backend";
import { useCompletion } from "@/lib/completion-notice";
import { useMemberCommand } from "./use-member-command";
import { MemberStateDialog } from "@/components/member-action-sheet";
interface EventCancelIntent {
  scope: ClientScope;
  registrationId: string;
  eventId: string;
  personId: string;
  version: number;
  reason: string;
  key: string;
}
async function readEventRegistration(intent: EventCancelIntent) {
  const backend = await scopedBackend(intent.scope),
    event = await backend.call("event_get_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: intent.scope.orgId,
      center_id: intent.scope.centerId,
      event_id: intent.eventId,
    });
  const matches = event.registrations?.filter(
    (row) => row.id === intent.registrationId && row.person_id === intent.personId,
  );
  if (
    event.id !== intent.eventId ||
    event.center_id !== intent.scope.centerId ||
    matches?.length !== 1
  )
    throw new Error("SALE_EVENT_REGISTRATION_UNAVAILABLE");
  return matches[0]!;
}
async function writeEventCancel(intent: EventCancelIntent) {
  const backend = await scopedBackend(intent.scope);
  return backend.call("event_registration_cancel_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: intent.scope.orgId,
    center_id: intent.scope.centerId,
    operation_key: intent.key,
    registration_id: intent.registrationId,
    expected_version: intent.version,
    reason: intent.reason,
  });
}
async function readEventCancelReceipt(intent: EventCancelIntent) {
  const backend = await scopedBackend(intent.scope),
    receipt = await backend.call("operation_status_get_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: intent.scope.orgId,
      operation: "event_registration_cancel_v1",
      key: intent.key,
    });
  if (
    receipt.operation !== "event_registration_cancel_v1" ||
    receipt.key !== intent.key ||
    (receipt.result_reference &&
      (receipt.result_reference.type !== "event_registrations" ||
        receipt.result_reference.id !== intent.registrationId))
  )
    throw new Error("SALE_EVENT_RECEIPT_UNAVAILABLE");
  return receipt;
}
async function readEventCancelResult(intent: EventCancelIntent, id?: string) {
  if (id && id !== intent.registrationId) throw new Error("SALE_EVENT_RESULT_UNAVAILABLE");
  const row = await readEventRegistration(intent);
  if (row.state !== "cancelled" || row.version <= intent.version)
    throw new Error("SALE_EVENT_RESULT_UNAVAILABLE");
  return { scope: intent.scope, eventId: intent.eventId };
}
export function SaleEventCancellation({
  scope,
  row,
  label,
  disabled,
  onLockChange,
  onAccessLost,
  onRefresh,
  onClose,
}: {
  scope: ClientScope;
  row: ManagementStateView;
  label: string;
  disabled: boolean;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: (
    target: Awaited<ReturnType<typeof readEventCancelResult>>,
    assertCurrent: () => void,
  ) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [invalid, setInvalid] = useState(false);
  const command = useMemberCommand({
    write: writeEventCancel,
    readReceipt: readEventCancelReceipt,
    readResult: readEventCancelResult,
    onAccessLost,
    onRefresh,
  });
  const locked = busy || command.locked;
  const commandState = command.state;
  useCompletion(
    commandState === "saved" ? t(($) => $.memberProfile.lifecycle.eventCancelled) : undefined,
    onClose,
  );
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function cancel() {
    if (disabled || locked || command.state === "saved") return;
    if (!reason.trim()) {
      setInvalid(true);
      return;
    }
    setBusy(true);
    setError(false);
    try {
      const detail = row.sale_change_record,
        version = row.versions.find(
          (v) => v.entity.type === "event_registrations" && v.entity.id === row.entity?.id,
        )?.version;
      if (
        !detail ||
        detail.parent.type !== "events" ||
        row.entity?.type !== "event_registrations" ||
        !version
      )
        throw new Error("SALE_EVENT_SOURCE_UNAVAILABLE");
      const intent: EventCancelIntent = {
        scope: { ...scope, centerId: detail.center_id },
        registrationId: row.entity.id,
        eventId: detail.parent.id,
        personId: detail.person_id,
        version,
        reason: reason.trim(),
        key: uuidv7(),
      };
      const current = await readEventRegistration(intent);
      if (current.state !== "active" || current.version !== version)
        throw new Error("SALE_EVENT_SOURCE_CHANGED");
      command.reset();
      await command.start(intent);
    } catch (failure) {
      if (!onAccessLost(failure)) setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <MemberStateDialog
      action="cancelEvent"
      name={label}
      reason={reason}
      reasonError={invalid ? t(($) => $.memberProfile.lifecycle.required) : undefined}
      pending={locked}
      busy={busy || command.busy}
      readOnly={disabled || command.state === "saved"}
      onReason={(value) => {
        setReason(value);
        setInvalid(false);
      }}
      onClose={() => {
        if (!locked) onClose();
      }}
      onConfirm={
        disabled || command.unavailable || command.state === "saved"
          ? undefined
          : () => {
              void cancel();
            }
      }
      notice={
        <>
          <p className="text-sm text-muted-foreground">
            {t(($) => $.memberProfile.lifecycle.eventPolicy)}
          </p>
          {error && (
            <p role="alert" className="text-sm">
              {t(($) => $.memberProfile.lifecycle.sourceError)}
            </p>
          )}
          {commandState !== "ready" && commandState !== "writing" && commandState !== "saved" && (
            <p role="status" className="text-sm">
              {t(($) => $.memberProfile.lifecycle.states[commandState])}
            </p>
          )}
          <CommandRecovery command={command} />
        </>
      }
    />
  );
}
