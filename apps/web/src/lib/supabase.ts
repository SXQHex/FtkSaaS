import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabasePublishableKey, requireSupabaseUrl } from "./public-config";

let client: SupabaseClient | undefined;

export function getSupabaseClient(): SupabaseClient {
  if (client) return client;

  client = createClient(requireSupabaseUrl(), requireSupabasePublishableKey(), {
    auth: {
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  return client;
}

/** Holds a session only in memory, so an unfinished step never becomes the app's session. */
export function createTemporaryAuth(): SupabaseClient["auth"] {
  return createClient(requireSupabaseUrl(), requireSupabasePublishableKey(), {
    auth: {
      storageKey: "ftk-temporary-auth",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth;
}
