import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { knownAccountForUser } from "../features/auth/account-query";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { settingsLayout } from "../features/settings/settings-layout";
import { settingsPages, settingsSectionPage } from "../features/settings/settings-pages";
import { workspaceRoles } from "../features/workspace/workspace";
import { workspaceQuery } from "../features/workspace/workspace-query";

/** The earlier single page: a saved address opens the page that now owns its section. */
export const Route = createFileRoute("/o/$orgId/c/$centerId/settings")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search): { section?: string } =>
    typeof search.section === "string" ? { section: search.section } : {},
  beforeLoad: requireAccountSession,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, params, deps }) => {
    if (deps.section === "salonlar")
      throw redirect({ to: "/o/$orgId/c/$centerId/rooms", params, replace: true });
    await loadScopedAccount(context, params.orgId);
    const { queryClient, authUserId } = context;
    const accountId = knownAccountForUser(queryClient, authUserId);
    const workspace =
      accountId &&
      (await queryClient
        .query(workspaceQuery(queryClient, accountId, params.orgId))
        .catch(() => undefined));
    const section = settingsLayout.find(({ key }) => key === deps.section)?.key;
    const page = settingsSectionPage(
      section ?? "genel",
      workspaceRoles(workspace || undefined, params.centerId),
    );
    throw redirect({ to: settingsPages[page].path, params, search: { section }, replace: true });
  },
  errorComponent: PanelError,
});
