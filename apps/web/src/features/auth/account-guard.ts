import { redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { getSupabaseClient } from "../../lib/supabase";
import { BackendError } from "../../lib/backend";
import { verifiedAccountProjection } from "./account-query";
import { openingReads } from "../workspace/opening";
import { workspaceQuery } from "../workspace/workspace-query";
import { entryHref } from "../workspace/workspace-home";
import { hasDeletionReceipt } from "../account/deletion";
import { takeInvitationReturn } from "../invitations/invitation";

// Route guards own native authentication, MFA and lifecycle. Query owns fetched data.
export async function requireAccountSession() {
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error || !data.session) throw redirect({ to: "/login" });
  const assurance = await getSupabaseClient().auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance.error) throw assurance.error;
  if (assurance.data.nextLevel === "aal2" && assurance.data.currentLevel !== "aal2")
    throw redirect({ to: "/mfa" });
  if (hasDeletionReceipt(data.session.user.id)) throw redirect({ to: "/account/deletion" });
  if (takeInvitationReturn()) throw redirect({ to: "/invite" });
  return { authUserId: data.session.user.id };
}

type AccountLoaderContext = {
  context: { queryClient: QueryClient; authUserId: string };
};

async function loadAccountProjection(
  { queryClient, authUserId }: AccountLoaderContext["context"],
  includePlatformScope: boolean,
  opening?: Parameters<typeof openingReads>[2],
) {
  try {
    return await verifiedAccountProjection(queryClient, authUserId, includePlatformScope, () =>
      openingReads(queryClient, authUserId, opening),
    );
  } catch (error) {
    if (error instanceof BackendError && ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code))
      throw redirect({ to: "/login" });
    throw error;
  }
}

async function prepareAccountAndWorkspace(
  context: AccountLoaderContext["context"],
  includePlatformScope: boolean,
  organizationId?: string,
  subscription = false,
) {
  const account = await loadAccountProjection(context, includePlatformScope, {
    organizationId,
    subscription,
  });
  const query = workspaceQuery(context.queryClient, account.id, organizationId);
  const selected = context.queryClient.getQueryState(query.queryKey);
  if (
    selected?.isInvalidated ||
    (organizationId && (selected?.status === "error" || (!selected?.data && !query.initialData)))
  ) {
    // A direct link or a browser history transition has no fresh authority
    // guarantee. Await the native scoped read before the route can render.
    await context.queryClient.query(query);
  } else {
    // A forward SPA navigation reuses this document's already verified
    // workspace; extra forced reads would restart live command readbacks.
    void context.queryClient.query(query).catch(() => {});
  }
  // Return no account DTO: Router coordinates; Query is the sole account cache.
}

export async function loadScopedAccount(
  context: AccountLoaderContext["context"],
  organizationId?: string,
  includePlatformScope = false,
) {
  await prepareAccountAndWorkspace(context, includePlatformScope, organizationId);
}

/** Yönetim ekranları: kabuğun gösterdiği abonelik de ortak açılışla gelir. */
export async function loadManagementAccount(
  context: AccountLoaderContext["context"],
  organizationId: string,
) {
  await prepareAccountAndWorkspace(context, false, organizationId, true);
}

/** Resolves the page that opens the app, so the account page is not shown on the way. */
export async function loadEntryHref(context: AccountLoaderContext["context"], signedIn: boolean) {
  const account = await loadAccountProjection(context, true);
  const workspace = await context.queryClient
    .query(workspaceQuery(context.queryClient, account.id))
    .catch(() => undefined);
  // The account page owns the failed-read state and its retry.
  return workspace ? entryHref(account, workspace, signedIn) : "/account";
}

export async function loadAccount({ context }: AccountLoaderContext) {
  await loadScopedAccount(context);
}

export async function loadPlatformAccount({ context }: AccountLoaderContext) {
  await loadAccountProjection(context, true, { workspace: false });
}
