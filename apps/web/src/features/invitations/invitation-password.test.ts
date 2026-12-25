import { beforeEach, expect, it, vi } from "vitest";
const { temporary, native, start, location } = vi.hoisted(() => ({
  temporary: { verifyOtp: vi.fn(), updateUser: vi.fn(), getSession: vi.fn() },
  native: { setSession: vi.fn() },
  start: vi.fn(),
  location: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({
  createTemporaryAuth: () => temporary,
  getSupabaseClient: () => ({ auth: native }),
}));
vi.mock("../../lib/public-gateway", () => ({ recordSessionLocation: location }));
vi.mock("./invitation", async (original) => ({
  ...(await original<typeof import("./invitation")>()),
  startInvitationPassword: start,
}));
import { captureInvitation, inspectInvitation } from "./invitation";
import { setInvitationPassword } from "./invitation-password";

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  history.replaceState(null, "", "/invite#token=fixture-password");
  captureInvitation();
  start.mockResolvedValue({
    email: "invited@example.invalid",
    token_hash: "fixture-proof",
    verification_type: "recovery",
  });
  temporary.verifyOtp.mockResolvedValue({ error: null });
  temporary.updateUser.mockResolvedValue({ error: null });
  temporary.getSession.mockResolvedValue({
    data: { session: { access_token: "fixture-access", refresh_token: "fixture-refresh" } },
    error: null,
  });
  native.setSession.mockResolvedValue({ error: null });
});

it("opens the app session only after the password is saved", async () => {
  native.setSession.mockImplementation(async () => {
    expect(temporary.updateUser).toHaveBeenCalledWith({ password: "Fixture123" });
    expect(inspectInvitation()?.passwordSet).toBe(true);
    return { error: null };
  });
  await setInvitationPassword("Fixture123");
  expect(temporary.verifyOtp).toHaveBeenCalledWith({
    type: "recovery",
    token_hash: "fixture-proof",
  });
  expect(native.setSession).toHaveBeenCalledWith({
    access_token: "fixture-access",
    refresh_token: "fixture-refresh",
  });
  expect(location).toHaveBeenCalledWith("fixture-access");
  expect(JSON.stringify(sessionStorage)).not.toContain("Fixture123");
});

it("a refused password leaves no session and can be tried again", async () => {
  const weak = Object.assign(new Error("weak"), { code: "weak_password" });
  temporary.updateUser.mockResolvedValueOnce({ error: weak });
  await expect(setInvitationPassword("Fixture123")).rejects.toBe(weak);
  expect(native.setSession).not.toHaveBeenCalled();
  expect(inspectInvitation()?.passwordSet).toBe(false);
  await setInvitationPassword("Stronger456");
  expect(start).toHaveBeenCalledTimes(2);
  expect(native.setSession).toHaveBeenCalledTimes(1);
});
