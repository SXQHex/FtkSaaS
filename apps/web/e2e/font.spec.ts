import { expect, test } from "./test.js";

// Ürün yazı tipi (apps/web/docs/remaining-work.md#urun-yazi-tipi): Geist ürünle paketlenir ve
// her tarayıcı profilinde platform fontuna düşmeden yüklenir. Türkçe metin için yalnız latin ve
// latin-ext alt kümeleri iner; kiril ve vietnamca dosyaları istenmez.

const FONT_FILE = /geist-([a-z-]+)-wght-(normal|italic)\.woff2(?:\?|$)/;

test("loads the bundled Geist font with only the Turkish subsets", async ({ page }) => {
  const requested = new Set<string>();
  page.on("request", (request) => {
    const match = FONT_FILE.exec(new URL(request.url()).pathname);
    if (match) requested.add(`${match[1]}-${match[2]}`);
  });

  await page.goto("/login");
  const heading = page.getByRole("heading", { name: "Hesabına giriş yap", exact: true });
  await expect(heading).toBeVisible();
  // e2e tsconfig DOM tiplerini içermez; tarayıcı tarafı ölçüm metin ifadesiyle çalışır.
  const font = (await page.evaluate(`document.fonts.ready.then(() => ({
    family: getComputedStyle(document.querySelector("h1")).fontFamily,
    loaded: [...document.fonts].filter(
      (face) => face.family.replace(/["']/g, "") === "Geist Variable" && face.status === "loaded",
    ).length,
    renders: document.fonts.check('600 16px "Geist Variable"', "Hesabına giriş yap ĞÜŞİÖÇ"),
  }))`)) as { family: string; loaded: number; renders: boolean };

  // WebKit seri hale getirirken boşluklu aile adının tırnaklarını atar.
  expect(font.family.split(",")[0]?.replace(/["']/g, "").trim()).toBe("Geist Variable");
  expect(font.loaded).toBeGreaterThan(0);
  expect(font.renders).toBe(true);
  expect([...requested].sort()).toEqual(["latin-ext-normal", "latin-normal"]);
});
