import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";
import { WorkspaceMissingPage } from "../features/states/workspace-missing-page";
import { workspacePanel, PanelError, PanelPending } from "../features/workspace/panel-routes";

const scope = z.object({ orgId: z.uuid(), centerId: z.uuid() });

export const Route = createFileRoute("/o/$orgId/c/$centerId/$")({
  staticData: workspacePanel,
  pendingComponent: PanelPending,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => {
    const parsed = scope.safeParse(params);
    if (!parsed.success) throw notFound();
    return loadScopedAccount(context, parsed.data.orgId);
  },
  component: MissingWorkspaceRoute,
  errorComponent: PanelError,
});

function MissingWorkspaceRoute() {
  const { orgId, centerId } = Route.useParams();
  return <WorkspaceMissingPage orgId={orgId} centerId={centerId} />;
}
