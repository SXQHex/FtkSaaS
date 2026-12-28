import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { EarningsRoutePage } from "../features/earnings/earnings-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/earnings")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: EarningsRoutePage,
  errorComponent: PanelError,
});
