import { z } from "zod";
import { workspacePanel, PanelError, panelLoading } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { requireAccountSession, loadManagementAccount } from "../features/auth/account-guard";
import { EventDetailRoutePage } from "../features/events/event-detail-page";
export const Route = createFileRoute("/o/$orgId/c/$centerId/events_/$eventId")({
  validateSearch: z.object({
    tab: z.enum(["participants", "attendance"]).optional().catch(undefined),
  }),
  staticData: workspacePanel,
  ...panelLoading,
  beforeLoad: requireAccountSession,
  loader: ({ context, params }) => loadManagementAccount(context, params.orgId),
  component: EventDetailRoutePage,
  errorComponent: PanelError,
});
