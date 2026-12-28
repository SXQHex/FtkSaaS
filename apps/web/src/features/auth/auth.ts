import { recordSessionLocation } from "../../lib/public-gateway";
import { requireAppOrigin } from "../../lib/public-config";
import { getSupabaseClient } from "../../lib/supabase";
import type { QueryClient } from "@tanstack/react-query";
import { queryClient } from "../../lib/query-client";
import { accountQuery } from "./account-query";
import { signInReads } from "../workspace/opening";
import { clearPrivateQueries } from "../../lib/cache-invalidation";
import { hasDeletionReceipt } from "../account/deletion";
import { storeGoogleCalendarReturn } from "./calendar-session-return";

export async function loginWithPassword(
  values: { email: string; password: string },
  queries: QueryClient = queryClient,
) {
  storeGoogleCalendarReturn();
  const { data, error } = await getSupabaseClient().auth.signInWithPassword(values);
  if (error?.code === "email_not_confirmed") return "/verify-email" as const;
  if (error) throw error;
  if (!data.session) throw new Error("AUTH_REQUIRED");
  void recordSessionLocation(data.session.access_token);
  // An explicit new sign-in always ends the previous actor's Query lifetime,
  // including a different session for the same Supabase user UUID.
  clearPrivateQueries(queries);
  const assurance = await getSupabaseClient().auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance.error) throw assurance.error;
  if (assurance.data.nextLevel === "aal2" && assurance.data.currentLevel !== "aal2")
    return "/mfa" as const;
  if (hasDeletionReceipt(data.session.user.id)) return "/account/deletion" as const;
  const userId = data.session.user.id;
  await queries.query(accountQuery(userId, true, () => signInReads(queries, userId)));
  return "/account" as const;
}

export async function loginWithGoogle(calendarReturn?: string) {
  const origin = requireAppOrigin();
  storeGoogleCalendarReturn(calendarReturn);
  try {
    const { error } = await getSupabaseClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${origin}/auth/callback` },
    });
    if (error) throw error;
  } catch (error) {
    storeGoogleCalendarReturn();
    throw error;
  }
}
