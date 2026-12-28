import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { DocumentsRoutePage } from "../features/documents/documents-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/documents")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: DocumentsRoutePage,
  errorComponent: PanelError,
});
