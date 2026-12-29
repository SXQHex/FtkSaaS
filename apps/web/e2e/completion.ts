import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Ortak bitiş: sonuç tek bildirimde görünür ve verilen panel kendiliğinden kapanır.
 * Çeviri metnindeki `{{alan}}` yerleri herhangi bir değerle eşleşir.
 */
export async function expectCompletion(page: Page, message: string, panel?: Locator) {
  const text = new RegExp(
    message
      .split(/\{\{\w+\}\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".+"),
  );
  await expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
  // While the notice slides in it can move over the next control between Playwright's hit check and its tap.
  await page.waitForFunction(
    `[...document.querySelectorAll("[data-sonner-toast]")].every(
      (toast) => toast.dataset.mounted === "true" && toast.getAnimations().length === 0,
    )`,
  );
  if (panel) await expect(panel).toHaveCount(0);
}
