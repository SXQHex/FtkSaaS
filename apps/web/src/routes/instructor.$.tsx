import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { InstructorMissingPage, roleMissingSearch } from "../features/states/role-missing-pages";
import { workspacePanel, PanelError, PanelPending } from "../features/workspace/panel-routes";

export const Route = createFileRoute("/instructor/$")({
  staticData: workspacePanel,
  pendingComponent: PanelPending,
  beforeLoad: requireAccountSession,
  validateSearch: roleMissingSearch,
  loaderDeps: ({ search: { org } }) => ({ org }),
  loader: ({ context, deps }) => loadScopedAccount(context, deps.org),
  component: MissingInstructorRoute,
  errorComponent: PanelError,
});

function MissingInstructorRoute() {
  const params = Route.useParams();
  const navigate = Route.useNavigate();
  return (
    <InstructorMissingPage
      initial={Route.useSearch()}
      onScope={(search) => void navigate({ to: "/instructor/$", params, search, replace: true })}
    />
  );
}
