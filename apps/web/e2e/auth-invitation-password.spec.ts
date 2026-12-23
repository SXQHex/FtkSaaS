import type { FailureEnvelope, SuccessAccountAccessAccept } from "@ftksaas/api-contracts";
import type { Page } from "@playwright/test";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { captureAuth, mockNative, origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { mockInvitation } from "./invitation-fixture.js";
import { lockShots } from "./lock-shot.js";

const id = "019a7b00-0000-7000-8000-000000000001";
const proof = "fixture-native-proof";

async function mockPasswordStart(page: Page) {
  const calls = { starts: 0, verifies: [] as unknown[], accepts: 0, signups: 0 };
  await page.route("**/functions/v1/backend-v1/account_invitation_password_start_v1", (route) => {
    calls.starts++;
    expect(route.request().postDataJSON()).not.toHaveProperty("password");
    return route.fulfill({
      json: {
        ok: true,
        data: {
          email: "fixture@example.invalid",
          token_hash: proof,
          verification_type: "recovery",
        },
        trace_id: id,
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/account_access_accept_v1", (route) => {
    calls.accepts++;
    return route.fulfill({
      json: {
        ok: true,
        data: { operation_id: id, primary_id: id, replayed: false, related: [] },
        trace_id: id,
      } satisfies SuccessAccountAccessAccept,
    });
  });
  await page.route("**/auth/v1/signup**", (route) => {
    calls.signups++;
    return route.abort();
  });
  await page.goto("/login");
  const session: unknown = await page.evaluate(() =>
    fetch("/auth/v1/token?grant_type=pkce", { method: "POST" }).then((response) => response.json()),
  );
  await page.route("**/auth/v1/verify**", (route) => {
    calls.verifies.push(route.request().postDataJSON());
    return route.fulfill({ json: session });
  });
  return calls;
}

test("an invited person without an account joins by setting only a password", async ({ page }) => {
  const native = await mockNative(page);
  await mockInvitation(page, { account_state: "password_required", roles: ["center_manager"] });
  const calls = await mockPasswordStart(page);
  await page.goto("/invite#token=fixture-new-person");
  await expect(page).toHaveURL(`${origin}/invite`);
  await expect(page.getByText("Fixture Studio stüdyosunun Fixture Center merkezine")).toBeVisible();
  await expect(page.getByText("Görevin: Merkez yöneticisi", { exact: true })).toBeVisible();
  const email = page.getByLabel("E-posta", { exact: true });
  await expect(email).toHaveValue("fixture@example.invalid");
  await expect(email).toHaveAttribute("readonly", "");
  await expect(page.getByRole("button", { name: "Hesap oluştur" })).toHaveCount(0);

  const password = page.getByLabel("Parola", { exact: true });
  const submit = page.getByRole("button", { name: "Parolayı kaydet ve katıl", exact: true });
  await expect(submit).toBeDisabled();
  await password.fill("kisa");
  await expect(password).toHaveAttribute("aria-invalid", "false");
  await password.press("Enter");
  await expect(password).toHaveAttribute("aria-invalid", "true");
  const missing = page.locator("#invite-password-error");
  await expect(missing.getByRole("listitem")).toHaveText([
    "En az 8 karakter kullan.",
    "En az bir büyük harf ekle (A-Z).",
    "En az bir sayı ekle.",
  ]);
  await expect(submit).toBeDisabled();
  expect((await scanAccessibility(page, "invitation-password-error")).violations).toEqual([]);
  expect(calls.starts).toBe(0);

  await password.fill("kisa1234");
  await expect(missing).toHaveText("En az bir büyük harf ekle (A-Z).");
  await expect(submit).toBeDisabled();
  await password.fill("Fixture123");
  await expect(missing).toHaveCount(0);
  await expect(submit).toBeEnabled();
  await activate(page.getByRole("button", { name: "Göster", exact: true }));
  await expect(password).toHaveAttribute("type", "text");
  await activate(submit);
  await expect(page.getByRole("status")).toContainText("Davet kabul edildi");
  expect(calls.starts).toBe(1);
  expect(calls.verifies).toEqual([
    expect.objectContaining({ type: "recovery", token_hash: proof }),
  ]);
  expect(native.password).toBe(1);
  expect(calls.accepts).toBe(1);
  expect(calls.signups).toBe(0);
  await activate(page.getByRole("link", { name: "Hesabıma git", exact: true }));
  await expect(page).toHaveURL(`${origin}/account`);
});

test("a password refused by the provider keeps the form and can be replaced", async ({ page }) => {
  await mockNative(page);
  await mockInvitation(page, { account_state: "password_required" });
  const calls = await mockPasswordStart(page);
  let refuse = true;
  await page.route("**/auth/v1/user", (route) => {
    if (route.request().method() !== "PUT" || !refuse) return route.fallback();
    refuse = false;
    return route.fulfill({
      status: 422,
      headers: { "x-supabase-api-version": "2024-01-01" },
      json: { code: "weak_password", msg: "weak", weak_password: { reasons: ["pwned"] } },
    });
  });
  await page.goto("/invite#token=fixture-weak");
  const password = page.getByLabel("Parola", { exact: true });
  const submit = page.getByRole("button", { name: "Parolayı kaydet ve katıl", exact: true });
  await password.fill("Fixture123");
  await activate(submit);
  await expect(page.getByText("Daha güçlü bir parola dene.", { exact: false })).toBeVisible();
  expect(calls.accepts).toBe(0);
  await password.fill("Stronger456");
  await activate(submit);
  await expect(page.getByRole("status")).toContainText("Davet kabul edildi");
  expect(calls.starts).toBe(2);
});

test("a different signed-in account is named and cannot use up the invitation", async ({
  page,
}) => {
  await mockNative(page);
  await mockInvitation(page, {
    email: "invited@example.invalid",
    account_state: "password_required",
  });
  let accepts = 0;
  await page.route("**/functions/v1/backend-v1/account_access_accept_v1", (route) => {
    accepts++;
    return route.fulfill({
      json: {
        ok: false,
        error: { code: "INVITATION_UNAVAILABLE", retryable: false, trace_id: id },
      } satisfies FailureEnvelope,
    });
  });
  await page.route("**/auth/v1/logout**", (route) => route.fulfill({ status: 204 }));
  await page.goto("/login");
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/account`);
  await page.goto("/invite#token=fixture-other-address");
  await expect(page.getByRole("alert")).toContainText(
    "Bu davet invited@example.invalid adresine gönderildi. Şu anda fixture@example.invalid hesabıyla giriş yaptın.",
  );
  await expect(page.getByRole("button", { name: "Daveti kabul et", exact: true })).toHaveCount(0);
  expect((await scanAccessibility(page, "invitation-other-account")).violations).toEqual([]);
  await activate(page.getByRole("button", { name: "Çıkış yap ve davetle devam et", exact: true }));
  await expect(page.getByLabel("E-posta", { exact: true })).toHaveValue("invited@example.invalid");
  await expect(page.getByLabel("Parola", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/invite`);
  expect(accepts).toBe(0);
});

test("leaving an unfinished password names what is missing", async ({ page }) => {
  await mockNative(page);
  await mockInvitation(page, { account_state: "password_required" });
  await page.goto("/invite#token=fixture-unfinished");
  const password = page.getByLabel("Parola", { exact: true });
  await password.fill("UZUNPAROLA");
  await password.blur();
  await expect(page.locator("#invite-password-error").getByRole("listitem")).toHaveText([
    "En az bir küçük harf ekle (a-z).",
    "En az bir sayı ekle.",
  ]);
});

test("an address that already has an account is asked to sign in", async ({ page }) => {
  await mockNative(page);
  await mockInvitation(page);
  await page.goto("/invite#token=fixture-existing-account");
  await expect(
    page.getByText("fixture@example.invalid adresinin zaten bir hesabı var.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Giriş yap", exact: true })).toBeVisible();
  await expect(page.getByLabel("Parola", { exact: true })).toHaveCount(0);
});

test("a closed link says so without offering an account", async ({ page }) => {
  await mockNative(page);
  const invitation = await mockInvitation(page);
  invitation.view = null;
  await page.goto("/invite#token=fixture-closed");
  await expect(page.getByRole("alert")).toContainText("Bu davet bağlantısı artık geçerli değil.");
  await expect(
    page.getByRole("heading", { name: "Bu davet kullanılamıyor", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Davetin gönderildiği adresle giriş yaparak")).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(0);
});

test("invitation password visual composition", async ({ page }, testInfo) => {
  await mockNative(page);
  await mockInvitation(page, { account_state: "password_required", roles: ["center_manager"] });
  await page.goto("/invite#token=fixture-visual-password");
  await expect(page.getByLabel("Parola", { exact: true })).toBeVisible();
  await captureAuth(page, "e07-password", testInfo);
});

async function openPassword(page: Page) {
  await mockNative(page);
  await mockInvitation(page, { account_state: "password_required", roles: ["center_manager"] });
  await page.goto("/invite#token=fixture-lock-password");
  await expect(page.getByLabel("Parola", { exact: true })).toBeVisible();
}

lockShots("davet-parola", { dark: true, open: openPassword });
lockShots("davet-parola-eksik", {
  dark: true,
  open: async (page) => {
    await openPassword(page);
    const password = page.getByLabel("Parola", { exact: true });
    await password.fill("kisa");
    await password.press("Enter");
    await expect(page.locator("#invite-password-error").getByRole("listitem")).toHaveCount(3);
  },
});
lockShots("davet-hesap-var", {
  dark: true,
  open: async (page) => {
    await mockNative(page);
    await mockInvitation(page);
    await page.goto("/invite#token=fixture-lock-existing");
    await expect(page.getByRole("button", { name: "Giriş yap", exact: true })).toBeVisible();
  },
});
lockShots("davet-baska-hesap", {
  dark: true,
  open: async (page) => {
    await mockNative(page);
    await mockInvitation(page, {
      email: "invited@example.invalid",
      account_state: "password_required",
    });
    await page.goto("/login");
    await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
    await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
    await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
    await expect(page).toHaveURL(`${origin}/account`);
    await page.goto("/invite#token=fixture-lock-other");
    await expect(page.getByRole("alert")).toContainText("invited@example.invalid");
  },
});
lockShots("davet-kapali", {
  dark: true,
  open: async (page) => {
    await mockNative(page);
    const invitation = await mockInvitation(page);
    invitation.view = null;
    await page.goto("/invite#token=fixture-lock-closed");
    await expect(page.getByRole("alert")).toContainText("artık geçerli değil");
  },
});
lockShots("davet-kabul-edildi", {
  dark: true,
  open: async (page) => {
    await mockNative(page);
    await mockInvitation(page, { account_state: "password_required" });
    await mockPasswordStart(page);
    await page.goto("/invite#token=fixture-lock-joined");
    await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
    await activate(page.getByRole("button", { name: "Parolayı kaydet ve katıl", exact: true }));
    await expect(page.getByRole("status")).toContainText("Davet kabul edildi");
  },
});
