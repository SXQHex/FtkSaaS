import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { z } from "zod";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { MergeRoutePage } from "../components/merge-workspace";

export const Route = createFileRoute("/o/$orgId/c/$centerId/people_/merge")({
  validateSearch: z.object({
    status: z.enum(["completed", "approvals"]).optional().catch(undefined),
    mode: z.literal("manual").optional().catch(undefined),
  }),
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: MergeRoutePage,
  errorComponent: PanelError,
});
