import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { z } from "zod";
import type { PageRead } from "@ftksaas/api-contracts";
import { appearanceReads } from "../account/appearance";
import { accountAppearanceKey } from "../account/use-account-appearance";
import { knownAccountForUser } from "../auth/account-query";
import { invitationReturnPending } from "../invitations/invitation";
import { settingsSubscriptionKey, subscriptionRead } from "../settings/settings-subscription";
import { centersRead, organizationsRead } from "./workspace";
import { workspaceQuery } from "./workspace-query";

interface Opening {
  /** Adresteki organizasyon; yoksa merkezler organizasyon listesinden sonra okunur. */
  organizationId?: string;
  /** Platform ekranı çalışma alanı okumaz. */
  workspace?: boolean;
  /** Yönetim kabuğu aboneliği gösterir. */
  subscription?: boolean;
}

/**
 * Hesapla aynı istekte gidecek ortak açılış okumaları. Önbellekte kullanılabilir veya zaten okunan
 * kaynak yeniden istenmez. Sonuçlar hesap doğrulanmadan hiçbir sorguya verilmez.
 */
export function openingReads(
  queries: QueryClient,
  nativeUserId: string,
  { organizationId, workspace = true, subscription = false }: Opening = {},
): PageRead[] {
  const accountId = knownAccountForUser(queries, nativeUserId);
  const missing = (key: (accountId: string) => QueryKey) => {
    const state = accountId ? queries.getQueryState(key(accountId)) : undefined;
    return (
      !state || (state.fetchStatus === "idle" && (state.data === undefined || state.isInvalidated))
    );
  };
  // An unreadable address must fail in its own read, not reject the account with the whole request.
  const orgId = z.guid().safeParse(organizationId).data;
  const reads: PageRead[] = [];
  if (
    workspace &&
    missing((id) => workspaceQuery(queries, id, organizationId).queryKey) &&
    !(accountId && workspaceQuery(queries, accountId, organizationId).initialData)
  ) {
    reads.push(organizationsRead());
    if (orgId) reads.push(centersRead(orgId));
  }
  if (missing(accountAppearanceKey)) reads.push(...appearanceReads());
  if (subscription && orgId && missing((id) => settingsSubscriptionKey(id, orgId)))
    reads.push(subscriptionRead(orgId));
  return reads;
}

/**
 * Girişte hesapla birlikte gidecek okumalar. Davete dönülecekse gönderilmez: kabul organizasyon
 * listesini değiştirir ve önceden gelen liste yeni stüdyoyu göstermez.
 */
export function signInReads(queries: QueryClient, nativeUserId: string): PageRead[] {
  return invitationReturnPending() ? [] : openingReads(queries, nativeUserId);
}
