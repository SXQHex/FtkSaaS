import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type { AccountView, PageRead, PageReadResult } from "@ftksaas/api-contracts";
import { callPageReads, getBackend, openEnvelope, queryBackendRead } from "./backend";

const platformScope = z.object({
  organizations: z.boolean(),
  organization_create: z.boolean(),
  owner_manage: z.boolean(),
  payment_verify: z.boolean(),
  grace_extend: z.boolean(),
  organization_suspend: z.boolean(),
  operator_manage: z.boolean().optional(),
});

const identityText = z.string().nullable();
const verifiedAt = z.iso.datetime({ offset: true }).nullable();
const identity = z.object({
  given_name: identityText,
  family_name: identityText,
  email: identityText,
  phone: identityText,
  pending_email: identityText,
  pending_phone: identityText,
  email_verified_at: verifiedAt,
  phone_verified_at: verifiedAt,
  unverified_phone: identityText,
});

const actor = z.object({
  id: z.guid(),
  state: z.enum(["active", "pending", "deletion_pending", "deleted"]),
  display_name: z.string(),
  identity: identity.optional(),
  platform_scope: platformScope.optional(),
});

const accountRequest = (includePlatformScope: boolean) => ({
  client_api_version: 1 as const,
  request_id: uuidv7(),
  ...(includePlatformScope ? { include_platform_scope: true as const } : {}),
});

function verifiedActor(account: AccountView) {
  if (!actor.safeParse(account).success) throw new Error("ACCOUNT_PROJECTION_INVALID");
  return account;
}

export async function readAccount(
  includePlatformScope = false,
  accessToken?: string,
  signal?: AbortSignal,
) {
  return verifiedActor(
    await queryBackendRead(
      getBackend(accessToken),
      "account_get_v1",
      accountRequest(includePlatformScope),
      signal,
    ),
  );
}

export interface OpeningRead {
  read: PageRead;
  result: PageReadResult["result"];
}

/** Hesabı ortak açılış okumalarıyla tek istekte getirir. Hesap okunamazsa hiçbir sonuç dönmez. */
export async function readAccountOpening(
  includePlatformScope: boolean,
  accessToken: string,
  reads: PageRead[],
  signal?: AbortSignal,
): Promise<{ account: AccountView; opening: OpeningRead[] }> {
  const [own, ...results] = await callPageReads(
    (operation, request) => getBackend(accessToken).read(operation, request, signal),
    [{ operation: "account_get_v1", request: accountRequest(includePlatformScope) }, ...reads],
  );
  const account = verifiedActor(openEnvelope(own?.result) as AccountView);
  return { account, opening: reads.map((read, at) => ({ read, result: results[at]!.result })) };
}
