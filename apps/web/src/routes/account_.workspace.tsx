import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { loadScopedAccount, requireAccountSession } from "../features/auth/account-guard";
import { WorkspaceEntryPage } from "../features/workspace/workspace-entry-page";
import { panelLoading } from "../features/workspace/panel-routes";

const search = z.object({ org: z.uuid().optional() });

export const Route = createFileRoute("/account_/workspace")({
  ...panelLoading,
  beforeLoad: requireAccountSession,
  validateSearch: (input) => search.parse(input),
  loaderDeps: ({ search: { org } }) => ({ org }),
  loader: ({ context, deps }) => loadScopedAccount(context, deps.org, true),
  component: WorkspaceEntryPage,
});
