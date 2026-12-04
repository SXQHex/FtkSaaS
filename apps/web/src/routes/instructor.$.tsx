import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { InstructorMissingPage } from "../features/states/role-missing-pages";
import { roleMissingSearch } from "../features/states/role-missing-search";
import { workspacePanel, PanelError, PanelPending } from "../features/workspace/panel-routes";

export const Route = createFileRoute("/instructor/$")({
  staticData: workspacePanel,
  pendingComponent: PanelPending,
  beforeLoad: requireAccountSession,
  validateSearch: roleMissingSearch,
  loaderDeps: ({ search: { org } }) => ({ org }),
  loader: ({ context, deps }) => loadScopedAccount(context, deps.org),
  component: InstructorMissingPage,
  errorComponent: PanelError,
});
