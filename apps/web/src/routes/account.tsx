import { workspacePanel, PanelError, PanelPending } from "../features/workspace/panel-routes";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AccountPage } from "../features/auth/account-page";
import { requireAccountSession, loadScopedAccount } from "../features/auth/account-guard";

const search = z.object({
  org: z.uuid().optional(),
  center: z.uuid().optional(),
  personal: z.boolean().optional(),
});

export const Route = createFileRoute("/account")({
  staticData: workspacePanel,
  pendingComponent: PanelPending,
  beforeLoad: requireAccountSession,
  validateSearch: (input) => search.parse(input),
  loaderDeps: ({ search: { org } }) => ({ org }),
  loader: ({ context, deps }) => loadScopedAccount(context, deps.org, true),
  remountDeps: ({ search: { org, center, personal } }) => ({ org, center, personal }),
  component: AccountPage,
  errorComponent: PanelError,
});
