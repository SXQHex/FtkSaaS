import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
const { getSession, readAccount, resend } = vi.hoisted(() => ({
  getSession: vi.fn(),
  readAccount: vi.fn(),
  resend: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({
  getSupabaseClient: () => ({ auth: { getSession, resend } }),
}));
vi.mock("../../lib/account", () => ({ readAccount }));
import { readEmailConfirmation, resendVerification } from "./verification";
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
it("requests explicit native signup confirmation with the configured callback", async () => {
  vi.stubEnv("VITE_APP_ORIGIN", "https://app.example.invalid");
  resend.mockResolvedValue({ data: {}, error: null });
  try {
    await resendVerification("fixture@example.invalid");
    expect(resend).toHaveBeenCalledExactlyOnceWith({
      type: "signup",
      email: "fixture@example.invalid",
      options: { emailRedirectTo: "https://app.example.invalid/auth/callback" },
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("requires the same confirmed native session and an exact verified account email", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://auth.example.invalid");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "fixture-key");
  const user = {
    id: "fixture-user",
    email: "fixture@example.invalid",
    email_confirmed_at: "2026-11-13T00:00:00Z",
  };
  const session = { user, access_token: "fixture-native-session" };
  const current = { data: { session }, error: null };
  const identity = { email: user.email, email_verified_at: user.email_confirmed_at };
  const queries = new QueryClient();
  try {
    getSession.mockResolvedValue({ ...current, data: { session: null } });
    await expect(readEmailConfirmation(queries)).resolves.toBe(false);
    expect(readAccount).not.toHaveBeenCalled();

    getSession.mockResolvedValue(current);
    readAccount.mockResolvedValue({ identity: { ...identity, email: "other@example.invalid" } });
    await expect(readEmailConfirmation(queries)).resolves.toBe(false);

    readAccount.mockResolvedValue({ identity });
    getSession
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce(current);
    getSession.mockResolvedValue({
      ...current,
      data: { session: { ...session, access_token: "different-native-session" } },
    });
    await expect(readEmailConfirmation(queries)).resolves.toBe(false);

    getSession.mockResolvedValue(current);
    await expect(readEmailConfirmation(queries)).resolves.toBe(true);
  } finally {
    queries.clear();
  }
});
