import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type { AccountInvitationView } from "@ftksaas/api-contracts";
import { BackendError, getBackend } from "../../lib/backend";
import { requireSupabasePublishableKey } from "../../lib/public-config";
import { getSupabaseClient } from "../../lib/supabase";

const storageKey = "ftk-invitation";
const intentSchema = z.object({ accountId: z.uuid(), operationKey: z.uuidv7() });
const stateSchema = z.object({
  version: z.literal(1),
  token: z.string().min(1),
  returnAfterAuth: z.boolean(),
  passwordSet: z.boolean().optional(),
  intent: intentSchema.optional(),
  attempted: z.boolean().optional(),
  acknowledged: z.boolean().optional(),
  finalized: z.boolean().optional(),
  conflictingLink: z.boolean().optional(),
});
export type AcceptanceIntent = z.infer<typeof intentSchema>;
type InvitationState = z.infer<typeof stateSchema>;
const viewSchema = z.object({
  email: z.string().min(1),
  organization_name: z.string(),
  center_name: z.string(),
  roles: z.array(
    z.enum([
      "owner",
      "org_manager",
      "center_manager",
      "staff",
      "instructor",
      "assistant",
      "student",
    ]),
  ),
  expires_at: z.string(),
  account_state: z.enum(["password_required", "sign_in_required"]),
}) satisfies z.ZodType<AccountInvitationView>;

function readInvitation(): InvitationState | undefined {
  const raw = sessionStorage.getItem(storageKey);
  if (!raw) return;
  try {
    return stateSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error("INVITE_STORAGE_INVALID");
  }
}
export function inspectInvitation() {
  const state = readInvitation();
  return (
    state && {
      intent: state.intent,
      passwordSet: !!state.passwordSet,
      acknowledged: !!state.acknowledged,
      finalized: !!state.finalized,
      conflictingLink: !!state.conflictingLink,
    }
  );
}
function save(state: InvitationState) {
  sessionStorage.setItem(storageKey, JSON.stringify(state));
}

// Called before Router/history observers; secrets never become search state or query keys.
export function captureInvitation():
  | "ignored"
  | "captured"
  | "restored"
  | "invalid"
  | "pending"
  | "unavailable" {
  if (window.location.pathname !== "/invite") return "ignored";
  const hash = window.location.hash;
  const query = new URLSearchParams(window.location.search);
  const params = new URLSearchParams(hash.slice(1));
  const tokens = params.getAll("token");
  window.history.replaceState(window.history.state, "", "/invite");
  try {
    const previous = readInvitation();
    if (!hash && !query.has("token")) return previous ? "restored" : "invalid";
    const token = !query.has("token") && tokens.length === 1 ? tokens[0] : undefined;
    if (
      previous?.intent &&
      !previous.acknowledged &&
      !previous.finalized &&
      token !== previous.token
    ) {
      save({ ...previous, conflictingLink: true });
      return "pending";
    }
    if (!token) {
      sessionStorage.removeItem(storageKey);
      return "invalid";
    }
    if (previous?.token !== token) save({ version: 1, token, returnAfterAuth: false });
    else if (previous.conflictingLink) save({ ...previous, conflictingLink: false });
    return "captured";
  } catch {
    return "unavailable";
  }
}

/** The link alone identifies the invitation; no session is needed to read it. */
export async function openInvitation(): Promise<AccountInvitationView | "unavailable"> {
  const state = readInvitation();
  if (!state) throw new Error("INVITE_MISSING");
  try {
    return viewSchema.parse(
      await getBackend(requireSupabasePublishableKey()).read("account_invitation_get_v1", {
        client_api_version: 1,
        request_id: uuidv7(),
        token: state.token,
      }),
    );
  } catch (error) {
    if (
      error instanceof BackendError &&
      ["INVITATION_UNAVAILABLE", "VALIDATION_FAILED"].includes(error.code)
    )
      return "unavailable";
    throw error;
  }
}
export async function startInvitationPassword() {
  const state = readInvitation();
  if (!state) throw new Error("INVITE_MISSING");
  return getBackend(requireSupabasePublishableKey()).call("account_invitation_password_start_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    token: state.token,
  });
}
/** Setting the password was the invited person's consent, so acceptance follows by itself. */
export function rememberPasswordSet() {
  const state = readInvitation();
  if (!state) throw new Error("INVITE_MISSING");
  save({ ...state, passwordSet: true });
}

export function requestInvitationAuth() {
  const state = readInvitation();
  if (!state) throw new Error("INVITE_MISSING");
  save({ ...state, returnAfterAuth: true });
}
/** Girişten sonra davete dönülecek mi? Kaydı değiştirmez. */
export function invitationReturnPending() {
  try {
    return readInvitation()?.returnAfterAuth === true;
  } catch {
    return false;
  }
}
export function takeInvitationReturn() {
  try {
    const state = readInvitation();
    if (!state?.returnAfterAuth) return false;
    save({ ...state, returnAfterAuth: false });
    return true;
  } catch {
    // A broken invite must not prevent an unrelated account from opening.
    // The invite route retains the record and presents its explicit recovery state.
    return false;
  }
}
export function createAcceptanceIntent(accountId: string): AcceptanceIntent {
  const state = readInvitation();
  if (!state) throw new Error("INVITE_MISSING");
  if (state.intent) {
    if (state.intent.accountId !== accountId) throw new Error("INVITE_ACCOUNT_CHANGED");
    return state.intent;
  }
  const intent = intentSchema.parse({ accountId, operationKey: uuidv7() });
  save({ ...state, intent });
  return intent;
}
async function requireIntent(intent: AcceptanceIntent) {
  const state = readInvitation();
  if (
    !state?.intent ||
    state.intent.accountId !== intent.accountId ||
    state.intent.operationKey !== intent.operationKey
  )
    throw new Error("INVITE_INTENT_CHANGED");
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("INVITE_AUTH_REQUIRED");
  // Bind both calls to this invocation's native bearer; never re-read a different actor mid-flight.
  const token = data.session.access_token;
  const backend = getBackend(token);
  const account = await backend.call("account_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
  });
  if (account.id !== intent.accountId) throw new Error("INVITE_ACCOUNT_CHANGED");
  return { state, backend };
}
export async function acceptInvitation(intent: AcceptanceIntent) {
  const { state, backend } = await requireIntent(intent);
  if (state.acknowledged) throw new Error("INVITE_ALREADY_ACKNOWLEDGED");
  if (state.finalized) throw new Error("INVITE_ALREADY_FINAL");
  save({ ...state, attempted: true });
  try {
    const result = await backend.call("account_access_accept_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      operation_key: intent.operationKey,
      token: state.token,
    });
    save({ ...state, attempted: true, acknowledged: true });
    return result;
  } catch (error) {
    // Only a definite first-attempt rejection can release an actor binding.
    // A later denial cannot establish whether an earlier uncertain write committed.
    if (
      !state.attempted &&
      error instanceof BackendError &&
      !error.retryable &&
      ["FORBIDDEN", "INVITATION_UNAVAILABLE", "ACCOUNT_LINK_CONFLICT"].includes(error.code)
    ) {
      const current = readInvitation();
      if (current?.intent?.operationKey === intent.operationKey)
        save({ version: 1, token: state.token, returnAfterAuth: false });
    }
    throw error;
  }
}
export async function readAcceptanceStatus(intent: AcceptanceIntent) {
  const { state, backend } = await requireIntent(intent);
  const result = await backend.call("operation_status_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    operation: "account_access_accept_v1",
    key: intent.operationKey,
  });
  if (result.status === "succeeded") save({ ...state, attempted: true, acknowledged: true });
  if (result.status === "failed_final") save({ ...state, attempted: true, finalized: true });
  return result;
}
export async function readAcceptedContext(intent: AcceptanceIntent) {
  const { backend } = await requireIntent(intent);
  const organizations = [];
  let cursor: string | undefined;
  do {
    const page = await backend.call("organizations_list_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      page: { limit: 50, ...(cursor ? { cursor } : {}) },
    });
    for (const organization of page.items) {
      const centers = [];
      let centerCursor: string | undefined;
      do {
        const result = await backend.call("centers_list_v1", {
          client_api_version: 1,
          request_id: uuidv7(),
          org_id: organization.id,
          page: { limit: 50, ...(centerCursor ? { cursor: centerCursor } : {}) },
        });
        centers.push(...result.items);
        centerCursor = result.next_cursor ?? undefined;
      } while (centerCursor);
      organizations.push({
        name: organization.name,
        centers: centers.filter((c) => c.accessible).map((c) => c.name),
      });
    }
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return organizations;
}
