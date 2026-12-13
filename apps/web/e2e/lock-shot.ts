import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test.js";

// Kabul kilidi, görüntü karşılaştırması (apps/web/docs/remaining-work.md#kabul-kilit-testleri).
// Ekran dosyası yalnız ekranı açan kurulumu verir; görüntü alanı, tema ve karşılaştırma burada tek yerdedir.
//
// Referans görüntüler yalnız CI'ın Linux tarayıcılarında üretilir ve karşılaştırılır: yazı tipi
// rasterleştirmesi işletim sistemine göre değiştiği için macOS görüntüsü Linux referansıyla aynı olamaz.
// Bu yüzden testler yalnız Linux'ta ve iki temsilci profilde tanımlanır: masaüstü Chromium (1440x900)
// ve mobil WebKit (iPhone 15 cihaz görünümü). Referanslar PR'ye "update-snapshots" etiketi eklenince
// .github/workflows/frontend-snapshots.yml tarafından üretilip `<spec>-snapshots/` altına işlenir.
//
// Ekran kendi `e2e/lock-<ekran>.spec.ts` dosyasında kilitlenir. Onaylı durumu yalnız bir regresyon
// spec'inin yerel fixture'ı kuruyorsa (Üye Profili, Kişileri birleştir, Davetler) kilit o spec'in sonuna
// eklenir: fixture'ı başka dosyaya taşımak assertion taşıma bulgusu üretir. Bu kilitlerin referansları
// `auth-<spec>.spec.ts-snapshots/` altındadır; snapshot workflow'u yalnız `[<ekran>-lock]` testlerini koşarak
// bunları da üretir.

// playwright.config.ts profili aynı değişkenden seçer (scripts/playwright-device.ts).
const project = process.env.FTK_BROWSER_PROJECT ?? "chromium";
const VARIANTS = {
  chromium: { width: 1440, height: 900 },
  "mobile-webkit": undefined,
} as const satisfies Record<string, { width: number; height: number } | undefined>;

const SETTLE_SCRIPT =
  "document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))";

export function lockShots(
  screen: string,
  lock: {
    /** Ekran verisini kurar, sayfayı açar ve hazır olana kadar bekler. */
    open: (page: Page) => Promise<void>;
    /** Görüntüden sonra açık katmanı kapatır. */
    close?: (page: Page) => Promise<void>;
    /** Çekmece ve diyaloglar için görüntü alanıyla sınırlandırılabilir. */
    fullPage?: boolean;
    /** Koyu tema yalnız temsilci ekranlarda ayrıca kilitlenir. */
    dark?: boolean;
    /** Kararsız öğeler (canlı saat, rastgele kimlik) maskelenir. */
    mask?: (page: Page) => Locator[];
  },
) {
  if (process.platform !== "linux" || !Object.hasOwn(VARIANTS, project)) return;
  const viewport = VARIANTS[project as keyof typeof VARIANTS];
  const schemes = lock.dark ? (["light", "dark"] as const) : (["light"] as const);
  for (const scheme of schemes) {
    test(`[${screen}-lock] ${scheme} görünüm onaylı referansla aynı`, async ({ page }) => {
      if (viewport) await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: scheme });
      await lock.open(page);
      await page.evaluate(SETTLE_SCRIPT);
      try {
        await expect(page).toHaveScreenshot(`${screen}-${scheme}.png`, {
          fullPage: lock.fullPage ?? true,
          mask: lock.mask?.(page) ?? [],
        });
      } finally {
        await lock.close?.(page);
      }
    });
  }
}
