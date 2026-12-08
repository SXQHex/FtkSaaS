import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockStudio, openStudio, studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: ortak Durum görünümü, temsilci hal olarak yayımlanmış NOT_FOUND yanıtı (Sayfa bulunamadı).
lockShots("durum", {
  open: async (page) => {
    await mockStudio(page);
    await openStudio(page);
    await page.route("**/functions/v1/backend-v1/account_get_v1", (route) =>
      route.fulfill({
        status: 404,
        json: { ok: false, error: { code: "NOT_FOUND", retryable: false, trace_id: I.role } },
      }),
    );
    await page.goto(`${origin}/help`);
    await expect(
      page.getByRole("heading", { name: "Sayfa bulunamadı", exact: true }),
    ).toBeVisible();
  },
});
