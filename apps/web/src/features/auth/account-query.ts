import { queryOptions, type QueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Operations, PageRead } from "@ftksaas/api-contracts";
import { readAccount, readAccountOpening, type OpeningRead } from "../../lib/account";
import { openEnvelope } from "../../lib/backend";
import { getSupabaseClient } from "../../lib/supabase";
import { nativeSessionId, sameNativeSession } from "./native-session-id";

type Account = Awaited<ReturnType<typeof readAccount>>;

// Never equate the native user UUID with the backend account UUID.
// Bearer tokens must never appear in query keys or devtools.
/** Hesap, çalışma alanı, kullanıcı ayarları ve abonelik bu süre dolunca arka planda bir kez yenilenir. */
export const sharedStaleTime = 5 * 60_000;
// An answer that travelled with the account seeds its owner only while it is this fresh.
const openingLifetime = 30_000;

type AccountSession = {
  userId: string;
  sessionId: string | undefined;
  includePlatformScope: boolean;
  verifiedAt: number;
  opaqueBearer?: string;
};
// Provenance belongs to the exact successful DTO, not mutable Query options.
// This retains no duplicate account data and is collected with the DTO. Native
// JWTs retain only their session UUID; an opaque bearer can only match itself.
const accountSessions = new WeakMap<Account, AccountSession>();

// Reads that arrived with the account belong to that exact verified DTO, so an
// evicted, replaced or failed account takes them with it.
const accountOpenings = new WeakMap<Account, OpeningRead[]>();

function belongsToSession(account: Account, session: Session, includePlatformScope: boolean) {
  const proof = accountSessions.get(account);
  return (
    proof?.userId === session.user.id &&
    proof.includePlatformScope === includePlatformScope &&
    (proof.sessionId
      ? proof.sessionId === nativeSessionId(session)
      : proof.opaqueBearer === session.access_token)
  );
}

export const accountQueryKeys = {
  all: () => ["authenticated-account"] as const,
  projection: (nativeUserId: string, includePlatformScope = false) =>
    ["authenticated-account", nativeUserId, includePlatformScope] as const,
};

async function verifiedSession(nativeUserId: string) {
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  if (!data.session || data.session.user.id !== nativeUserId) throw new Error("ACCOUNT_CHANGED");
  return data.session;
}

export function accountQuery(
  nativeUserId: string,
  includePlatformScope = false,
  // Evaluated when the read starts, so only what is still missing travels along.
  openingReads?: () => PageRead[],
) {
  return queryOptions({
    queryKey: accountQueryKeys.projection(nativeUserId, includePlatformScope),
    queryFn: async ({ signal }) => {
      signal.throwIfAborted();
      const session = await verifiedSession(nativeUserId);
      const currentSession = async () => {
        // Both success and denial belong to the pinned session. An old
        // SESSION_REVOKED response must not sign out a newly selected actor.
        signal.throwIfAborted();
        const latest = await verifiedSession(nativeUserId);
        signal.throwIfAborted();
        if (!sameNativeSession(session, latest)) throw new Error("ACCOUNT_CHANGED");
      };
      const reads = openingReads?.() ?? [];
      const { account, opening } = await (
        reads.length
          ? readAccountOpening(includePlatformScope, session.access_token, reads, signal)
          : readAccount(includePlatformScope, session.access_token, signal).then((own) => ({
              account: own,
              opening: [] as OpeningRead[],
            }))
      ).catch(async (error: unknown) => {
        await currentSession();
        throw error;
      });
      await currentSession();
      const projection = { ...account };
      const sessionId = nativeSessionId(session);
      accountSessions.set(projection, {
        userId: nativeUserId,
        sessionId,
        includePlatformScope,
        verifiedAt: Date.now(),
        ...(!sessionId ? { opaqueBearer: session.access_token } : {}),
      });
      if (opening.length) accountOpenings.set(projection, opening);
      return projection;
    },
    // Structural sharing must not replace the newly verified DTO with an
    // identical DTO that was read in a previous native session.
    structuralSharing: false,
    staleTime: sharedStaleTime,
    retry: false,
  });
}

/**
 * Doğrulanmış platform hesabı sıradan hesabın yetkili üst kümesidir. Aynı oturumda taze ise sıradan
 * görünüm ondan türetilir; aynı kanıtı, okunma zamanını ve henüz alınmamış açılış okumalarını taşır.
 */
function ordinaryFromPlatform(queries: QueryClient, nativeUserId: string, session: Session) {
  const platform = queries.getQueryState<Account>(accountQueryKeys.projection(nativeUserId, true));
  const ordinary = queries.getQueryState(accountQueryKeys.projection(nativeUserId));
  if (platform?.status !== "success" || !platform.data || platform.isInvalidated) return undefined;
  if (ordinary && ordinary.fetchStatus !== "idle") return undefined;
  if (!belongsToSession(platform.data, session, true)) return undefined;
  const { platform_scope: _, ...ordinaryView } = platform.data;
  const account: Account = ordinaryView;
  accountSessions.set(account, {
    ...accountSessions.get(platform.data)!,
    includePlatformScope: false,
  });
  const opening = accountOpenings.get(platform.data);
  // The same list, so a read taken through either view is gone from both.
  if (opening) accountOpenings.set(account, opening);
  // Built from the owner options first: structural sharing would replace the DTO that holds the proof.
  queries
    .getQueryCache()
    .build(queries, queries.defaultQueryOptions(accountQuery(nativeUserId)))
    .setData(account, { updatedAt: platform.dataUpdatedAt, manual: true });
  return account;
}

async function verifiedProjection(
  queries: QueryClient,
  nativeUserId: string,
  projections: readonly [boolean] | readonly [false, true],
  openingReads?: () => PageRead[],
) {
  const session = await verifiedSession(nativeUserId);
  // The platform projection is an authorized superset; never seed the privileged
  // key from an unprivileged response or share results across native actors.
  for (const includePlatformScope of projections) {
    const cached = queries.getQueryState<Account>(
      accountQueryKeys.projection(nativeUserId, includePlatformScope),
    );
    if (!cached || cached.status !== "success") continue;
    if (cached.data === undefined || cached.isInvalidated) continue;
    if (!belongsToSession(cached.data, session, includePlatformScope)) continue;
    // Waiting for the refresh would hold the page; the source authorizes every read by itself.
    // The proof's own age counts: reseeding a DTO does not renew it.
    const age = Date.now() - accountSessions.get(cached.data)!.verifiedAt;
    if (age >= sharedStaleTime && cached.fetchStatus === "idle")
      void queries
        .query({ ...accountQuery(nativeUserId, includePlatformScope), staleTime: 0 })
        .catch(() => {});
    return cached.data;
  }
  if (projections.length === 1 && !projections[0]) {
    const account = ordinaryFromPlatform(queries, nativeUserId, session);
    if (account) return account;
  }
  // A privileged projection may be the only available actor read (e.g. /account).
  // Refresh that same key instead of starting an unnecessary ordinary projection.
  const ordinary = queries.getQueryState(accountQueryKeys.projection(nativeUserId));
  const platform = queries.getQueryState(accountQueryKeys.projection(nativeUserId, true));
  const includePlatformScope = projections.length === 1 ? projections[0] : !ordinary && !!platform;
  // A fresh timestamp alone cannot bless a manually seeded or previous-session
  // DTO. A miss must fetch, while parallel callers still share Query's promise.
  const account = await queries.query({
    ...accountQuery(nativeUserId, includePlatformScope, openingReads),
    staleTime: 0,
  });
  const latest = await verifiedSession(nativeUserId);
  if (
    !sameNativeSession(session, latest) ||
    !belongsToSession(account, latest, includePlatformScope)
  )
    throw new Error("ACCOUNT_CHANGED");
  return account;
}

export function verifiedAccountProjection(
  queries: QueryClient,
  nativeUserId: string,
  includePlatformScope = false,
  openingReads?: () => PageRead[],
) {
  return verifiedProjection(queries, nativeUserId, [includePlatformScope], openingReads);
}

export function verifiedWorkspaceAccount(queries: QueryClient, nativeUserId: string) {
  return verifiedProjection(queries, nativeUserId, [false, true]);
}

export async function verifiedAccountForId(
  queries: QueryClient,
  accountId: string,
  includePlatformScope = false,
) {
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("AUTH_REQUIRED");
  const account = includePlatformScope
    ? await verifiedAccountProjection(queries, data.session.user.id, true)
    : await verifiedWorkspaceAccount(queries, data.session.user.id);
  const latest = await verifiedSession(data.session.user.id);
  if (!sameNativeSession(data.session, latest)) throw new Error("ACCOUNT_CHANGED");
  if (account.id !== accountId) throw new Error("ACCOUNT_CHANGED");
  return account;
}

/** Bu kullanıcının önbellekteki hesabı; tazelik veya yetki kanıtı değildir. */
export function knownAccountForUser(queries: QueryClient, nativeUserId: string) {
  return ([false, true] as const)
    .map((platform) =>
      queries.getQueryData<Account>(accountQueryKeys.projection(nativeUserId, platform)),
    )
    .find((account) => account)?.id;
}

async function openingAccounts(queries: QueryClient, accountId: string) {
  const { data, error } = await getSupabaseClient().auth.getSession();
  const session = data.session;
  if (error || !session) return [];
  return ([false, true] as const).flatMap((platform) => {
    const state = queries.getQueryState<Account>(
      accountQueryKeys.projection(session.user.id, platform),
    );
    const account = state?.data;
    return account &&
      !state.isInvalidated &&
      account.id === accountId &&
      belongsToSession(account, session, platform) &&
      Date.now() - accountSessions.get(account)!.verifiedAt < openingLifetime
      ? [account]
      : [];
  });
}

const readOrganization = ({ request }: PageRead) =>
  "org_id" in request ? request.org_id : undefined;

/**
 * Hesapla birlikte gelen okumayı sahibine bir kez verir. Kendi reddi veya hatası burada yükselir;
 * okuma birlikte gelmediyse `undefined` döner ve sahibi kendi isteğini gönderir.
 */
export async function takeOpeningRead<K extends PageRead["operation"]>(
  queries: QueryClient,
  accountId: string,
  operation: K,
  organizationId?: string,
): Promise<Operations[K]["response"]["data"] | undefined> {
  const arrived = queries
    .getQueriesData<Account>({ queryKey: accountQueryKeys.all() })
    .some(([, account]) => account?.id === accountId && accountOpenings.get(account)?.length);
  if (!arrived) return undefined;
  for (const account of await openingAccounts(queries, accountId)) {
    const reads = accountOpenings.get(account);
    const at =
      reads?.findIndex(
        ({ read }) => read.operation === operation && readOrganization(read) === organizationId,
      ) ?? -1;
    if (at < 0) continue;
    const [entry] = reads!.splice(at, 1);
    return openEnvelope(entry!.result) as Operations[K]["response"]["data"];
  }
  return undefined;
}

/** Çalışma alanıyla birlikte gelen okumayı aynı doğrulanmış hesaba bağlar. */
export async function keepOpeningRead(queries: QueryClient, accountId: string, entry: OpeningRead) {
  const [account] = await openingAccounts(queries, accountId);
  if (!account) return;
  const reads = accountOpenings.get(account);
  if (reads) reads.push(entry);
  else accountOpenings.set(account, [entry]);
}

export async function invalidateAccountProjections(queries: QueryClient) {
  const filters = { queryKey: accountQueryKeys.all() };
  const cache = queries.getQueryCache();
  const inFlight = cache.findAll(filters).filter((query) => query.state.fetchStatus !== "idle");
  const cancelling = queries.cancelQueries(filters, { silent: true });
  const invalidating = queries.invalidateQueries({ ...filters, refetchType: "none" });
  // Replace already-owned reads before awaiting cancellation. Query then hands
  // existing Router/Suspense waiters the replacement promise, instead of a
  // CancelledError (cold) or reverted old account data (warm).
  const replacements: Promise<unknown>[] = [];
  for (const query of inFlight) {
    // A synchronous cache subscriber may have evicted this projection.
    if (cache.get(query.queryHash) === query) replacements.push(query.fetch());
  }
  // Idle projections remain stale; their next guarded reader owns the fetch.
  await Promise.all([cancelling, invalidating, ...replacements]);
}
