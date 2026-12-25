import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { v7 as uuidv7 } from "uuid";
import type { RequestManagerSelfAssignCenter } from "@ftksaas/api-contracts";
import { scopedBackend, scopedCommandBackend, type ClientScope } from "../../lib/scoped-backend";
import { capturePrivateReadback, invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { useMemberCommand } from "../member-profile/use-member-command";
import { showCompletionNotice } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import { refreshWorkspace, workspaceKeys } from "../workspace/workspace-query";

type SelfAssignment = {
  scope: ClientScope;
  request: Omit<RequestManagerSelfAssignCenter, "request_id">;
};
const operation = "manager_self_assign_center_v1";

export function SettingsCenterAssignment({
  scope,
  locked,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  locked: boolean;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const command = useMemberCommand({
    write: async (intent: SelfAssignment) => {
      const backend = await scopedCommandBackend(intent.scope);
      return backend.write((client) =>
        client.call(operation, { ...intent.request, request_id: uuidv7() }),
      );
    },
    readReceipt: async (intent) => {
      const backend = await scopedBackend(intent.scope);
      const receipt = await backend.call("operation_status_get_v1", {
        client_api_version: 1,
        request_id: uuidv7(),
        org_id: intent.scope.orgId,
        operation,
        key: intent.request.operation_key,
      });
      if (
        receipt.operation !== operation ||
        receipt.key !== intent.request.operation_key ||
        (receipt.result_reference && receipt.result_reference.type !== "role_assignments")
      )
        throw Error("TEAM_RECEIPT_INVALID");
      return receipt;
    },
    readResult: async (intent, id) => {
      if (!id) throw Error("TEAM_RESULT_UNAVAILABLE");
      const { accountId, orgId, centerId } = intent.scope;
      const assertCurrent = capturePrivateReadback(queries);
      await invalidateCachedFamilies(queries, [
        workspaceKeys.projection(accountId),
        workspaceKeys.projection(accountId, orgId),
      ]);
      assertCurrent();
      const result = await refreshWorkspace(queries, accountId, orgId);
      assertCurrent();
      if (
        result.selected?.id !== orgId ||
        !result.selected.self_management_scope?.managed_center_ids.includes(centerId) ||
        !result.centers.some((center) => center.id === centerId && center.accessible)
      )
        throw Error("TEAM_RESULT_UNAVAILABLE");
      // Doğrulanan yetki bu düğmeyi kaldırabilir; bildirim bu yüzden okumanın sonunda verilir.
      showCompletionNotice(t(($) => $.settings.completed.centerAssigned));
    },
    onRefresh: invalidateCenterDirectory,
    onAccessLost,
  });
  useEffect(() => {
    if (!command.locked) return;
    onLockChange(true);
    return () => onLockChange(false);
  }, [command.locked, onLockChange]);
  function invalidateCenterDirectory() {
    return invalidateCachedFamilies(queries, [["settings-team-directory", scope]]);
  }
  const selfAction = t(($) => $.settings.teamNative.assignSelf);
  const { state } = command;
  const recover = ["unknown", "pending", "saved-unread"].includes(state);
  return (
    <>
      <PendingButton
        size="sm"
        variant="outline"
        pending={command.busy}
        isDisabled={command.busy || (locked && !recover)}
        onPress={() => {
          if (command.state === "unknown") {
            void command.retry();
            return;
          }
          if (recover) {
            void command.readReceipt();
            return;
          }
          command.reset();
          void command.start({
            scope: { ...scope },
            request: {
              client_api_version: 1,
              org_id: scope.orgId,
              target_center_id: scope.centerId,
              operation_key: uuidv7(),
            },
          });
        }}
      >
        {selfAction}
      </PendingButton>
      {state !== "ready" && state !== "writing" && state !== "saved" && (
        <p role="status" className="team-toast">
          {t(($) => $.events.commandStates[state])}
        </p>
      )}
    </>
  );
}
