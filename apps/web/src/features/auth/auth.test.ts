import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthApiError } from "@supabase/supabase-js";
import { queryClient } from "../../lib/query-client";
const { native, account } = vi.hoisted(() => ({
  native: {
    signInWithPassword: vi.fn(),
    getSession: vi.fn(),
    signInWithOAuth: vi.fn(),
    mfa: { getAuthenticatorAssuranceLevel: vi.fn() },
  },
  account: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({ getSupabaseClient: () => ({ auth: native }) }));
vi.mock("../../lib/account", () => ({
  readAccountOpening: async (...request: unknown[]) => ({
    account: await account(...request),
    opening: [],
  }),
}));
import { loginWithPassword, loginWithGoogle } from "./auth";
beforeEach(() => {
  native.getSession.mockResolvedValue({
    data: {
      session: {
        user: { id: "019a7b00-0000-7000-8000-000000000001" },
        access_token: "native-fixture",
      },
    },
    error: null,
  });
});
afterEach(() => {
  queryClient.clear();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
it("reads the current account only after native authentication", async () => {
  native.signInWithPassword.mockResolvedValue({
    data: { session: { user: { id: "019a7b00-0000-7000-8000-000000000001" } } },
    error: null,
  });
  native.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: { currentLevel: "aal1", nextLevel: "aal1" },
    error: null,
  });
  account.mockResolvedValue({ id: "account" });
  expect(await loginWithPassword({ email: "test@example.invalid", password: "fixture" })).toBe(
    "/account",
  );
  expect(account).toHaveBeenCalledOnce();
  // The first screen's shared reads travel with the sign-in account read.
  expect(account.mock.calls[0]?.[2]).toMatchObject([
    { operation: "organizations_list_v1" },
    { operation: "settings_get_v1" },
    { operation: "settings_catalog_get_v1" },
  ]);
});
it("keeps account data closed while AAL2 is required", async () => {
  native.signInWithPassword.mockResolvedValue({
    data: { session: { user: { id: "019a7b00-0000-7000-8000-000000000001" } } },
    error: null,
  });
  native.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: { currentLevel: "aal1", nextLevel: "aal2" },
    error: null,
  });
  expect(await loginWithPassword({ email: "test@example.invalid", password: "fixture" })).toBe(
    "/mfa",
  );
  expect(account).not.toHaveBeenCalled();
});
it("does not read an account after provider denial", async () => {
  native.signInWithPassword.mockResolvedValue({
    data: { session: null },
    error: new Error("invalid"),
  });
  await expect(
    loginWithPassword({ email: "test@example.invalid", password: "fixture" }),
  ).rejects.toThrow();
  expect(account).not.toHaveBeenCalled();
});
it("opens verification for a native unconfirmed address before any account read", async () => {
  native.signInWithPassword.mockResolvedValue({
    data: { session: null },
    error: new AuthApiError("fixture denial", 400, "email_not_confirmed"),
  });
  await expect(
    loginWithPassword({ email: "test@example.invalid", password: "fixture" }),
  ).resolves.toBe("/verify-email");
  expect(native.mfa.getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  expect(account).not.toHaveBeenCalled();
});
it("uses the explicit configured SPA callback for Google", async () => {
  vi.stubEnv("VITE_APP_ORIGIN", "https://app.example.invalid");
  native.signInWithOAuth.mockResolvedValue({ error: null });
  await loginWithGoogle();
  expect(native.signInWithOAuth).toHaveBeenCalledExactlyOnceWith({
    provider: "google",
    options: { redirectTo: "https://app.example.invalid/auth/callback" },
  });
});
