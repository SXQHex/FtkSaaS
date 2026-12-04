import "../../i18n";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AuthSessionMissingError, AuthWeakPasswordError } from "@supabase/supabase-js";
import { queryClient } from "../../lib/query-client";
const { save, read } = vi.hoisted(() => ({ save: vi.fn(), read: vi.fn() }));
vi.mock("./password-recovery", () => ({ saveRecoveredPassword: save }));
vi.mock("../../lib/account", () => ({ readAccount: read }));
vi.mock("../../lib/supabase", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "fixture-native-user" }, access_token: "fixture-bearer" } },
        error: null,
      }),
    },
  }),
}));
import { ResetPasswordPage } from "./reset-password-page";
afterEach(() => {
  queryClient.clear();
  vi.resetAllMocks();
});
it("does not submit mismatched passwords", async () => {
  render(<ResetPasswordPage />);
  await userEvent.type(screen.getByLabelText("Yeni parola"), "fixture-password");
  await userEvent.type(screen.getByLabelText("Parola tekrar"), "different-password");
  await userEvent.click(screen.getByRole("button", { name: "Parolayı kaydet" }));
  expect(await screen.findByText("Parolalar eşleşmiyor.")).toBeVisible();
  expect(save).not.toHaveBeenCalled();
});
it("reports a successful password save truthfully when the account reread fails", async () => {
  save.mockResolvedValue("fixture-native-user");
  read.mockRejectedValue(new Error("temporary-network"));
  render(<ResetPasswordPage />);
  await userEvent.type(screen.getByLabelText("Yeni parola"), "fixture-password");
  await userEvent.type(screen.getByLabelText("Parola tekrar"), "fixture-password");
  await userEvent.click(screen.getByRole("button", { name: "Parolayı kaydet" }));
  expect(
    await screen.findByText("Parolan kaydedildi. Hesap bilgileri şu anda yenilenemedi."),
  ).toBeVisible();
  expect(save).toHaveBeenCalledExactlyOnceWith("fixture-password");
  expect(read).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText("Yeni parola")).not.toBeInTheDocument();
});
it("clears stale required errors after empty keyboard traversal and submits matching values once", async () => {
  save.mockResolvedValue("fixture-native-user");
  read.mockResolvedValue({});
  const user = userEvent.setup();
  render(<ResetPasswordPage />);
  await user.tab();
  await user.tab();
  await user.tab();
  await user.tab();
  await user.tab({ shift: true });
  await user.tab({ shift: true });
  await user.type(screen.getByLabelText("Yeni parola"), "Fixture123");
  await user.tab();
  await user.type(screen.getByLabelText("Parola tekrar"), "Different123");
  await user.keyboard("{Enter}");
  expect(screen.getByLabelText("Parola tekrar")).toHaveAccessibleDescription(
    "Parolalar eşleşmiyor.",
  );
  expect(save).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText("Parola tekrar"));
  await user.type(screen.getByLabelText("Parola tekrar"), "Fixture123");
  await user.keyboard("{Enter}");
  expect(await screen.findByText("Parolan kaydedildi.")).toBeVisible();
  expect(save).toHaveBeenCalledExactlyOnceWith("Fixture123");
});

it("shows the native password rejection next to the field and clears it when edited", async () => {
  save.mockRejectedValue(new AuthWeakPasswordError("fixture rejection", 422, ["length"]));
  const user = userEvent.setup();
  render(<ResetPasswordPage />);
  const password = screen.getByLabelText("Yeni parola");
  await user.type(password, "test");
  await user.type(screen.getByLabelText("Parola tekrar"), "test");
  await user.click(screen.getByRole("button", { name: "Parolayı kaydet" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("sağlayıcının güvenlik koşullarını");
  await waitFor(() => expect(password).toHaveFocus());
  expect(password).toHaveAttribute("aria-invalid", "true");
  await user.type(password, "edit");
  expect(password).not.toHaveAccessibleDescription(
    expect.stringContaining("sağlayıcının güvenlik koşullarını"),
  );
  expect(read).not.toHaveBeenCalled();
});

it("offers a fresh link when the recovery proof is lost while editing", async () => {
  save.mockRejectedValue(new AuthSessionMissingError());
  render(<ResetPasswordPage />);
  await userEvent.type(screen.getByLabelText("Yeni parola"), "Fixture123");
  await userEvent.type(screen.getByLabelText("Parola tekrar"), "Fixture123");
  await userEvent.click(screen.getByRole("button", { name: "Parolayı kaydet" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("kurtarma oturumu sona erdi");
  expect(screen.getByRole("link", { name: "Yeni bağlantı iste" })).toHaveAttribute(
    "href",
    "/forgot-password",
  );
  expect(screen.queryByLabelText("Yeni parola")).not.toBeInTheDocument();
  expect(read).not.toHaveBeenCalled();
});
