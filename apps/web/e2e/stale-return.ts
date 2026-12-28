import type { Page } from "@playwright/test";

/** Moves past the five minute freshness window of the shared data and returns to the tab. */
export async function returnToStalePage(page: Page) {
  const staleAt = await page.evaluate(() => Date.now() + 301_000);
  await page.clock.setFixedTime(new Date(staleAt));
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
}
