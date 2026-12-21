import type { Page } from "@playwright/test";
import { expect } from "./test.js";
import { activate } from "./device-input.js";
import { lockShots } from "./lock-shot.js";
import { mockReports } from "./reports-native-fixture.js";
import { openReportComparison } from "./raporlar-lock-fixture.js";

async function summary(page: Page) {
  await openReportComparison(page);
  const main = page.getByRole("main");
  await expect(main.getByText("₺16.150", { exact: true })).toBeVisible();
  await expect(main.getByText("9 kayıt · ₺4.050", { exact: true })).toBeVisible();
  await expect(
    main.getByRole("row").filter({ hasText: "Salsa orta" }).getByRole("gridcell"),
  ).toHaveText(["8", "%83", "%91"]);
}

lockShots("raporlar-ozet", { dark: true, open: summary });
lockShots("raporlar-ozel-aralik", {
  dark: true,
  open: async (page) => {
    await summary(page);
    await activate(page.getByRole("radio", { name: "Özel aralık", exact: true }));
    await expect(page.getByLabel("Başlangıç", { exact: true })).toHaveValue("2026-10-01");
    await expect(page.getByLabel("Bitiş", { exact: true })).toHaveValue("2026-11-04");
    await expect(page.getByText("35 gün", { exact: true })).toBeVisible();
    await expect(page.getByText("₺16.150", { exact: true })).toBeVisible();
    await expect(page.getByText("%91", { exact: true })).toBeVisible();
  },
});
lockShots("raporlar-disa-aktar", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await summary(page);
    await activate(page.getByRole("button", { name: "Dışa aktar", exact: true }));
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("combobox", { name: "Rapor" })).toHaveValue("summary");
    await expect(dialog.getByRole("button", { name: "Dışa aktarmayı başlat" })).toBeDisabled();
  },
  close: async (page) => {
    const dialog = page.getByRole("dialog");
    await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
    await expect(dialog).toBeHidden();
  },
});
for (const [screen, tab, row, value] of [
  ["uye", "Üye", "Derya Sönmez", "₺450"],
  ["egitmen", "Eğitmen", "Ceren B.", "₺5.491"],
  ["paket", "Paket", "8 derslik paket", "₺3.600"],
] as const) {
  lockShots("raporlar-tahsilat-" + screen, {
    dark: true,
    open: async (page) => {
      await summary(page);
      await activate(page.getByRole("tab", { name: "Tahsilat ve borç", exact: true }));
      await expect(page.getByText("₺13.556", { exact: true })).toBeVisible();
      if (tab !== "Üye") await activate(page.getByRole("radio", { name: tab, exact: true }));
      await expect(
        page.getByRole("row").filter({ hasText: row }).getByText(value, { exact: true }),
      ).toBeVisible();
    },
  });
}
lockShots("raporlar-egitmen-ve-adaylar", {
  dark: true,
  open: async (page) => {
    await summary(page);
    await activate(page.getByRole("tab", { name: "Eğitmen ve adaylar", exact: true }));
    await expect(page.getByText("₺27.685", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "Deneme dersi 6 kişi", exact: true }),
    ).toHaveAttribute("aria-valuenow", "60");
  },
});
lockShots("raporlar-dosyalar", {
  dark: true,
  open: async (page) => {
    await page.clock.setFixedTime(new Date("2026-11-04T12:00:00Z"));
    await mockReports(page);
    await activate(page.getByRole("tab", { name: "Dosyalar", exact: true }));
    await expect(page.getByText(/^Henüz dışa aktarma yok/)).toBeVisible();
    await expect(page.getByText("Henüz içe aktarma yok.", { exact: true })).toBeVisible();
  },
});
