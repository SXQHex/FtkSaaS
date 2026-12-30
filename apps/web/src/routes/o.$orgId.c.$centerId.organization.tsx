import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { SettingsRoutePage } from "../features/settings/settings-page";
import { settingsPageSection } from "../features/settings/settings-pages";
import type { SettingsSection } from "../features/settings/settings-layout";

export const Route = createFileRoute("/o/$orgId/c/$centerId/organization")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search): { section?: SettingsSection } => ({
    section: settingsPageSection("organization", search.section),
  }),
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadScopedAccount(context, params.orgId),
  component: () => <SettingsRoutePage page="organization" />,
  errorComponent: PanelError,
});
