import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { FinanceRoutePage } from "../features/finance/finance-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/finance")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadScopedAccount(context, params.orgId),
  component: FinanceRoutePage,
  errorComponent: PanelError,
});
