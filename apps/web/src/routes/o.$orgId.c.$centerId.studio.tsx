import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { StudioRoutePage } from "../features/studio/studio-page";
import { studioSection, type StudioSection } from "../features/studio/studio-section";

export const Route = createFileRoute("/o/$orgId/c/$centerId/studio")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search): { section?: StudioSection } => ({
    section: studioSection.safeParse(search.section).data,
  }),
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadScopedAccount(context, params.orgId),
  component: StudioRoutePage,
  errorComponent: PanelError,
});
