import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { PeopleRoutePage } from "../features/people/people-page";

export const Route = createFileRoute("/o/$orgId/c/$centerId/people")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search): { action?: "invite" } => ({
    action: search.action === "invite" ? "invite" : undefined,
  }),
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: PeopleRoutePage,
  errorComponent: PanelError,
});
