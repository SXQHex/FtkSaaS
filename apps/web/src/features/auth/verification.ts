import type { QueryClient } from "@tanstack/react-query";
import { hasSupabaseConfig, requireAppOrigin } from "../../lib/public-config";
import { getSupabaseClient } from "../../lib/supabase";
import { accountQuery } from "./account-query";
import { sameNativeSession } from "./native-session-id";

export async function readEmailConfirmation(queries: QueryClient) {
  if (!hasSupabaseConfig()) return false;
  const auth = getSupabaseClient().auth;
  try {
    const { data, error } = await auth.getSession();
    const session = data.session;
    if (error || !session?.user.email || !session.user.email_confirmed_at) return false;

    const account = await queries.query({
      ...accountQuery(session.user.id),
      staleTime: 0,
      networkMode: "always",
    });
    const { data: latest, error: latestError } = await auth.getSession();
    return Boolean(
      !latestError &&
      latest.session &&
      sameNativeSession(session, latest.session) &&
      account.identity?.email_verified_at &&
      account.identity.email === latest.session.user.email,
    );
  } catch {
    // A read failure leaves the public verification instructions available.
    return false;
  }
}

export async function resendVerification(email: string) {
  const origin = requireAppOrigin();
  const { error } = await getSupabaseClient().auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) throw error;
}
