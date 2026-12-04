import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { MemberMissingPage } from "../features/states/role-missing-pages";
import { roleMissingSearch } from "../features/states/role-missing-search";
import { memberPanel, PanelError, PanelPending } from "../features/workspace/panel-routes";

export const Route = createFileRoute("/member/$")({
  staticData: memberPanel,
  pendingComponent: PanelPending,
  beforeLoad: requireAccountSession,
  validateSearch: roleMissingSearch,
  loaderDeps: ({ search: { org } }) => ({ org }),
  loader: ({ context, deps }) => loadScopedAccount(context, deps.org),
  component: MemberMissingPage,
  errorComponent: PanelError,
});
