import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { StudioRoutePage } from "../features/studio/studio-page";

export const Route = createFileRoute("/o/$orgId/c/$centerId/studio")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadScopedAccount(context, params.orgId),
  component: StudioRoutePage,
  errorComponent: PanelError,
});
