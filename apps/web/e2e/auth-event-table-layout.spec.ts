import type { Page } from "@playwright/test";
import { mockEventDetail } from "./event-detail-fixture.js";
import { mockEvents } from "./events-fixture.js";
import { expect, test } from "./test.js";

const tables = [
  { name: "Etkinlikler", open: (page: Page) => mockEvents(page) },
  {
    name: "Katılımcılar",
    open: (page: Page) => mockEventDetail(page, "normal", { existing: "available" }),
  },
];

for (const { name, open } of tables) {
  test(`mobile event table retains its card inset at both scroll edges (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 930 });
    await open(page);
    const region = page.getByRole("region", { name, exact: true });
    const grid = region.getByRole("grid", { name, exact: true });
    await expect(grid.getByRole("row").nth(1)).toBeVisible();
    await expect(region).toHaveAttribute("tabindex", "0");

    const insets = await grid.evaluate((table) => {
      const viewport = table.parentElement;
      if (!viewport) throw new Error("Missing table viewport");
      const frame = viewport.getBoundingClientRect();
      const left = table.getBoundingClientRect().left - frame.left;
      viewport.scrollLeft = viewport.scrollWidth;
      return {
        left,
        right: frame.right - table.getBoundingClientRect().right,
        scroll: viewport.scrollLeft,
      };
    });
    expect(insets.scroll).toBeGreaterThan(0);
    expect(insets.left).toBeCloseTo(20, 0);
    expect(insets.right).toBeCloseTo(20, 0);
  });
}
