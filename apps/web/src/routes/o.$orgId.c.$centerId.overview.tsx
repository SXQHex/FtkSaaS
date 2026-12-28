import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { OverviewRoutePage } from "../features/overview/overview-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/overview")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: OverviewRoutePage,
  errorComponent: PanelError,
});
