import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { StudioRoutePage } from "../features/studio/studio-page";
import { studioPageSection, type StudioSection } from "../features/studio/studio-section";

export const Route = createFileRoute("/o/$orgId/c/$centerId/rooms")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search): { section?: StudioSection } => ({
    section: studioPageSection("rooms", search.section),
  }),
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadScopedAccount(context, params.orgId),
  component: () => <StudioRoutePage page="rooms" />,
  errorComponent: PanelError,
});
