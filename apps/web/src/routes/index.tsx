import { hasSupabaseConfig } from "../lib/public-config";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { HomePage } from "../components/home-page";
import { loadEntryHref, requireAccountSession } from "../features/auth/account-guard";
import { PanelError, panelLoading } from "../features/workspace/panel-routes";

export const Route = createFileRoute("/")({
  pendingComponent: panelLoading.pendingComponent,
  beforeLoad: async ({ location }) => {
    if (import.meta.env.DEV) {
      const search = new URLSearchParams(location.searchStr);
      if (["__home_example", "__form_example", "__states_example"].some((key) => search.has(key)))
        return;
    }
    if (!hasSupabaseConfig()) throw redirect({ to: "/login" });
    return requireAccountSession();
  },
  loader: async ({ context, location }) => {
    const { queryClient } = context;
    if (!("authUserId" in context) || !context.authUserId) return;
    const signedIn = "chooseWorkspace" in location.state && location.state.chooseWorkspace === true;
    const href = await loadEntryHref({ queryClient, authUserId: context.authUserId }, signedIn);
    throw redirect({ href, replace: true });
  },
  errorComponent: PanelError,
  component: import.meta.env.DEV ? HomePage : undefined,
});
