import type { Page } from "@playwright/test";
import { activate } from "./device-input.js";
import { mockFinanceDirectory } from "./finance-directory-fixture.js";
import { lockShots } from "./lock-shot.js";
import { expect } from "./test.js";

async function openMovements(page: Page) {
  await mockFinanceDirectory(page);
  const grid = page.getByRole("grid", { name: "Hareketler", exact: true });
  await expect(grid.getByText("8 derslik paket", { exact: true })).toBeVisible();
  return grid;
}

lockShots("finans-hareketler", {
  dark: true,
  open: async (page) => {
    await openMovements(page);
  },
});

for (const [screen, tab, readyTexts] of [
  ["finans-acik-borclar", "Açık borçlar", ["8 derslik paket"]],
  ["finans-alacaklar", "Alacaklar", ["₺600,00", "€100,00"]],
] as const) {
  lockShots(screen, {
    dark: true,
    open: async (page) => {
      await openMovements(page);
      await activate(page.getByRole("tab", { name: new RegExp(`^${tab}`) }));
      const grid = page.getByRole("grid", { name: tab, exact: true });
      await Promise.all(
        readyTexts.map((text) => expect(grid.getByText(text, { exact: true })).toBeVisible()),
      );
    },
  });
}

lockShots("finans-iade-duzeltme-filtresi", {
  dark: true,
  open: async (page) => {
    const grid = await openMovements(page);
    await activate(page.getByRole("radio", { name: "İade ve düzeltme", exact: true }));
    await expect(grid.getByText("Nakit iade", { exact: true })).toBeVisible();
  },
});
