import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { WorkspaceMissingPage } from "../features/states/workspace-missing-page";
import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";

const scope = z.object({ orgId: z.uuid(), centerId: z.uuid() });

export const Route = createFileRoute("/o/$orgId/c/$centerId/$")({
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => {
    const parsed = scope.safeParse(params);
    if (!parsed.success) throw notFound();
    return loadManagementAccount(context, parsed.data.orgId);
  },
  component: WorkspaceMissingPage,
  errorComponent: PanelError,
});
