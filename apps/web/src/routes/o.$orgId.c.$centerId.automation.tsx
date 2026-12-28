import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { AutomationRoutePage } from "../features/automation/automation-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/automation")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: AutomationRoutePage,
  errorComponent: PanelError,
});
