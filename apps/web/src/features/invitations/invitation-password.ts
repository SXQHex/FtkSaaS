import { createTemporaryAuth, getSupabaseClient } from "../../lib/supabase";
import { recordSessionLocation } from "../../lib/public-gateway";
import { rememberPasswordSet, startInvitationPassword } from "./invitation";

/**
 * Creates the invited person's sign-in from the emailed link and one password. The password goes
 * only to native Auth. The app receives the session after the password is saved, so a refused
 * password never leaves a signed-in account without one.
 */
export async function setInvitationPassword(password: string) {
  const proof = await startInvitationPassword();
  const auth = createTemporaryAuth();
  const verified = await auth.verifyOtp({
    type: proof.verification_type,
    token_hash: proof.token_hash,
  });
  if (verified.error) throw verified.error;
  const updated = await auth.updateUser({ password });
  if (updated.error) throw updated.error;
  const { data, error } = await auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("AUTH_REQUIRED");
  rememberPasswordSet();
  const { access_token, refresh_token } = data.session;
  const opened = await getSupabaseClient().auth.setSession({ access_token, refresh_token });
  if (opened.error) throw opened.error;
  void recordSessionLocation(access_token);
}
