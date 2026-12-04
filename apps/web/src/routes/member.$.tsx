import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { MemberMissingPage, roleMissingSearch } from "../features/states/role-missing-pages";
import { memberPanel, PanelError, PanelPending } from "../features/workspace/panel-routes";

export const Route = createFileRoute("/member/$")({
  staticData: memberPanel,
  pendingComponent: PanelPending,
  beforeLoad: requireAccountSession,
  validateSearch: roleMissingSearch,
  loaderDeps: ({ search: { org } }) => ({ org }),
  loader: ({ context, deps }) => loadScopedAccount(context, deps.org),
  component: MissingMemberRoute,
  errorComponent: PanelError,
});

function MissingMemberRoute() {
  const params = Route.useParams();
  const navigate = Route.useNavigate();
  return (
    <MemberMissingPage
      initial={Route.useSearch()}
      onScope={(search) => void navigate({ to: "/member/$", params, search, replace: true })}
    />
  );
}
