import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { z } from "zod";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { ScheduleRoutePage } from "../features/schedule/schedule-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/schedule")({
  staticData: workspacePanel,
  ...panelLoading,
  validateSearch: (search) =>
    z
      .object({
        session: z.uuid().optional(),
        create: z.boolean().optional(),
        action: z.enum(["edit", "instructor", "cancel"]).optional(),
      })
      .parse(search),
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: ScheduleRoutePage,
  errorComponent: PanelError,
});
