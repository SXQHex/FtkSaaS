import { requireAppOrigin } from "../../lib/public-config";
import type { Session } from "@supabase/supabase-js";
import { getSupabaseClient } from "../../lib/supabase";

const recoveryMarker = "ftk-recovery-account";

export function recoveryCallbackUrl() {
  const origin = requireAppOrigin();
  return `${origin}/auth/callback?next=/reset-password`;
}

export async function requestPasswordReset(email: string) {
  const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email, {
    redirectTo: recoveryCallbackUrl(),
  });
  if (error) throw error;
}

async function nativeSessionKey(session: Session) {
  const { data, error } = await getSupabaseClient().auth.getClaims(session.access_token);
  if (error) throw error;
  const sessionId = data?.claims.session_id;
  if (data?.claims.sub !== session.user.id || typeof sessionId !== "string" || !sessionId)
    throw new Error("RECOVERY_REQUIRED");
  return `${session.user.id}:${sessionId}`;
}

export async function rememberRecoverySession(session: Session) {
  sessionStorage.setItem(recoveryMarker, await nativeSessionKey(session));
}

async function currentRecovery() {
  const marker = sessionStorage.getItem(recoveryMarker);
  if (!marker) return;
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  const session = data.session;
  const matches = session && marker === (await nativeSessionKey(session));
  if (sessionStorage.getItem(recoveryMarker) !== marker) return;
  if (!session || !matches) {
    sessionStorage.removeItem(recoveryMarker);
    return;
  }
  return { marker, session };
}

export async function hasRecoverySession() {
  return Boolean(await currentRecovery());
}

export async function requireRecoverySession() {
  const recovery = await currentRecovery();
  if (!recovery) throw new Error("RECOVERY_REQUIRED");
  return recovery;
}

export async function saveRecoveredPassword(password: string) {
  const { marker, session } = await requireRecoverySession();
  const { error } = await getSupabaseClient().auth.updateUser({ password });
  if (error) throw error;
  if (sessionStorage.getItem(recoveryMarker) === marker) sessionStorage.removeItem(recoveryMarker);
  return session.user.id;
}
