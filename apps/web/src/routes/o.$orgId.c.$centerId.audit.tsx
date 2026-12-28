import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { AuditRoutePage } from "../features/audit/audit-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/audit")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: AuditRoutePage,
  errorComponent: PanelError,
});
