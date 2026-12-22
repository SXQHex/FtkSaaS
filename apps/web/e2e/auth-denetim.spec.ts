import type { Page } from "@playwright/test";
import { expect } from "./test.js";
import { activate, closeWithDevice } from "./device-input.js";
import { auditNow, mockAuditTarget } from "./audit-fixture.js";
import { lockShots } from "./lock-shot.js";
import { completionUrl } from "./pro-completion-fixture.js";

const row = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });
const operations = (page: Page) =>
  page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");

async function openAudit(page: Page) {
  await mockAuditTarget(page, { supplied: true, past: true });
  // Önizlemenin geri sayımı görüntüler arasında ilerlemesin.
  await page.clock.setFixedTime(auditNow);
  await page.goto(completionUrl("audit"));
}

async function records(page: Page) {
  await openAudit(page);
  // Satır adları ayrı okumalarla tamamlanır; görüntü hepsinden sonra alınır.
  await expect(row(page, "Tahsilat kaydedildi")).toContainText("Burak Kaya · ₺1.800");
  await expect(row(page, "Hakediş ödemesi kaydı denendi")).toContainText("Elif Kara · ₺1.800");
  await expect(row(page, "Yoklama düzeltildi")).toContainText("Salsa orta, 3 Kas · Derya Sönmez");
  await expect(row(page, "Dondurma uygulandı")).toContainText("Nehir Gür · 5 gün");
  await expect(row(page, "İade yapıldı")).toContainText("Mert Aydın · ₺450");
}

async function operationList(page: Page) {
  await openAudit(page);
  await activate(page.getByRole("tab", { name: "İşlemler 3", exact: true }));
  await expect(operations(page)).toHaveText([
    /Seans taşıma: Salsa orta, 6 Kas 18:00 → 19:00OP-2041 · 12 üyeye bildirim gider, çakışma yok\./,
    /Toplu bildirim: Yeni dönem duyurusuOP-2040 · 4 alıcıya iletilemedi \(geçersiz adres\)\./,
    /Hakediş ödemesi düzeltmesi: Ceren Bulut/,
    /Üye içe aktarma: uyeler-ornek\.csvOP-2038 · Dosya okunamadı, zaman aşımı\./,
    /Dışa aktarma: .*%55/,
    /İade: Mert Aydın · ₺450/,
    /Paket sürümü yayını: 12 derslik paket v3/,
    /Hak düzeltmesi: Onur Çelik · 8 derslik paket/,
    /Etkinlik katılım kaydı: Derya Sönmez · Tango Milonga Atölyesi/,
    /Üye aktifleştirme/,
  ]);
}

async function closeDetail(page: Page) {
  const detail = page.getByRole("dialog");
  await closeWithDevice(detail.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(detail).toBeHidden();
}

lockShots("denetim-kayitlar", { dark: true, open: records });
lockShots("denetim-kayit-ayrintisi", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await records(page);
    await activate(row(page, "Yoklama düzeltildi").getByRole("button"));
    const detail = page.getByRole("dialog");
    await expect(detail).toContainText("Gelmedi → Geldi · Gerekçe: Yanlış işaretlendi");
    await expect(detail).toContainText("Chrome, Windows · İstanbul (yaklaşık)");
  },
  close: closeDetail,
});
lockShots("denetim-reddedilen-deneme", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await records(page);
    await activate(row(page, "Hakediş ödemesi kaydı denendi").getByRole("button"));
    const detail = page.getByRole("dialog");
    await expect(detail).toContainText("Bu işlem için yetkisi yok");
    await expect(detail).toContainText("90 gün saklanır.");
  },
  close: closeDetail,
});
lockShots("denetim-islemler", { dark: true, open: operationList });
lockShots("denetim-dikkat-suzgeci", {
  dark: true,
  open: async (page) => {
    await operationList(page);
    const card = page.getByRole("button", {
      name: "Yalnız Dikkat gerektiren işlemleri göster",
      exact: true,
    });
    await activate(card);
    await expect(card).toHaveAttribute("aria-pressed", "true");
    await expect(operations(page)).toHaveText([
      /^Seans taşıma/,
      /^Toplu bildirim/,
      /^Üye içe aktarma/,
    ]);
    // Üzerine gelme görünümü kilide girmesin.
    await page.mouse.move(0, 0);
  },
});
lockShots("denetim-onizleme", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await operationList(page);
    await activate(
      operations(page).first().getByRole("button", { name: "Önizlemeyi aç", exact: true }),
    );
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("6 Kas 18:00 → 19:00, Salon A");
    await expect(sheet).toContainText("12 üye");
    await expect(sheet).toContainText("Salon A ve Elif Kara o saatte uygun.");
  },
  close: closeDetail,
});
