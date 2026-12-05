import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadAccount } from "../features/auth/account-guard";
import { HelpPage } from "../features/help/help-page";
import { z } from "zod";
const helpView = z.literal("states");
export const Route = createFileRoute("/help")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search): { view?: "states" } => ({ view: helpView.safeParse(search.view).data }),
  beforeLoad: requireAccountSession,
  loader: loadAccount,
  component: HelpPage,
  errorComponent: PanelError,
});
