import { useEffect, useRef, useState } from "react";
import { getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { AccountView } from "@ftksaas/api-contracts";
import { LinkButton } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { PanelMissingPage } from "../../components/panel-missing-page";
import { getSupabaseClient } from "../../lib/supabase";
import { useAccountAppearance } from "../account/use-account-appearance";
import { useAccountProjection } from "../auth/use-account-projection";
import { usePanelChrome } from "../workspace/panel-context";
import { WorkspaceLayout } from "../workspace/workspace-layout";
import { useWorkspaceQuery } from "../workspace/workspace-query";
import { workspaceRoles } from "../workspace/workspace";
import { PanelPending } from "./route-state-pages";
import { StateView } from "./state-view";

const route = getRouteApi("/o/$orgId/c/$centerId/$");

export function WorkspaceMissingPage() {
  const { orgId, centerId } = route.useParams();
  const account = useAccountProjection();
  const workspace = useWorkspaceQuery(account.id, orgId);
  if (workspace.isPending) return <PanelPending />;
  if (workspace.isError) throw workspace.error;
  const permitted =
    workspace.data.selected?.id === orgId &&
    workspaceRoles(workspace.data, centerId).some(
      (role) =>
        role === "owner" || role === "org_manager" || role === "center_manager" || role === "staff",
    );
  if (!permitted) return <WorkspaceScopeDenied />;
  return <VerifiedWorkspaceMissingPage account={account} orgId={orgId} centerId={centerId} />;
}

function WorkspaceScopeDenied() {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    container.current?.querySelector("h1")?.focus();
  }, []);
  usePanelChrome("workspace", {}, () => ({
    kind: "workspace",
    sidebar: null,
    toolbar: null,
    banner: null,
  }));
  return (
    <div ref={container} className="p-4">
      <StateView
        kind="forbidden"
        headingLevel={1}
        actions={<LinkButton href="/account">{t(($) => $.states.home)}</LinkButton>}
      />
    </div>
  );
}

function VerifiedWorkspaceMissingPage({
  account,
  orgId,
  centerId,
}: {
  account: AccountView;
  orgId: string;
  centerId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const queries = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  useAccountAppearance(account.id);
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutFailed(false);
    const { error } = await getSupabaseClient().auth.signOut({ scope: "local" });
    if (error) {
      setSigningOut(false);
      setSignOutFailed(true);
      return;
    }
    queries.clear();
    await navigate({ to: "/login", replace: true });
    await router.invalidate();
  }
  const home = router.buildLocation({
    to: "/o/$orgId/c/$centerId/overview",
    params: { orgId, centerId },
  }).href;
  const title = t(($) => $.states.placeholder.title);
  return (
    <WorkspaceLayout
      accountId={account.id}
      name={account.display_name}
      pending={signingOut}
      onSignOut={() => void signOut()}
      pageTitle={title}
      scopeControl={{
        organizationId: orgId,
        centerId,
        locked: signingOut,
        onOrganization: (org) => void navigate({ to: "/account", search: { org } }),
        onCenter: (center) => void navigate({ to: "/account", search: { org: orgId, center } }),
      }}
    >
      {signOutFailed && (
        <Alert variant="destructive">
          <AlertDescription>{t(($) => $.auth.readError)}</AlertDescription>
        </Alert>
      )}
      <PanelMissingPage
        title={title}
        description={t(($) => $.states.placeholder.description)}
        href={home}
        label={t(($) => $.states.backToOverview)}
        pageGutter={false}
      />
    </WorkspaceLayout>
  );
}
