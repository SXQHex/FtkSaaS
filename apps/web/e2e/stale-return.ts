import type { Page } from "@playwright/test";

/** Moves past the shared 30 second freshness window and returns to the tab. */
export async function returnToStalePage(page: Page) {
  const staleAt = await page.evaluate(() => Date.now() + 31_000);
  await page.clock.setFixedTime(new Date(staleAt));
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
}
