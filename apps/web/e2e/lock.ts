import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test.js";

// Kabul kilidi (apps/web/docs/remaining-work.md#kabul-kilit-testleri) için ortak ölçüm düzeneği.
// Ekran dosyası yalnız beklenen veriyi ve ekrana özgü kurulumu verir; dört varyantın (iki görünüm
// alanı x açık/koyu) kurulumu, kutu/renk/token okuması ve karşılaştırmalar burada tek yerdedir.

const VARIANTS = [
  { name: "light-1440x900", scheme: "light", width: 1440, height: 900 },
  { name: "dark-1440x900", scheme: "dark", width: 1440, height: 900 },
  { name: "light-390x844", scheme: "light", width: 390, height: 844 },
  { name: "dark-390x844", scheme: "dark", width: 390, height: 844 },
] as const;

export type LockVariantName = (typeof VARIANTS)[number]["name"];
/** Sayfa koordinatında [x, y, genişlik, yükseklik]; CSS px. */
export type Rect = readonly [number, number, number, number];
/** Renk beklentisi: "transparent", "token:<ad>" (çözülmüş token), ham renk veya VARIANTS sırasıyla 4 renk. */
type ColorSpec = string | readonly string[];
export type ColorLock = { fg?: ColorSpec; bg?: ColorSpec; bd?: ColorSpec };
/** VARIANTS sırasıyla 4 değer; her değer [ham --token, çözülmüş token] ya da ikisi eşitse tek dizge. */
export type TokenLock = readonly [TokenValue, TokenValue, TokenValue, TokenValue];
type TokenValue = string | readonly [raw: string, resolved: string];
/** Sayfa betiğinin döndürdüğü olgu anahtarı için [ileti, beklenen değer]. */
export type FactLock = readonly [label: string, expected: unknown];

// Ölçüm hassasiyeti, gevşetme değil: WebKit oklch bileşenlerinde float gürültüsü üretir (ör. 27.325 -> 27.325001); sayısal bileşen farkı <= 1e-3 eşit sayılır.
const COLOR_EPSILON = 1e-3;
const TRANSPARENT = "rgba(0, 0, 0, 0)";
const numbers = (color: string) => (color.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number);
const colorFn = (color: string) => color.slice(0, Math.max(0, color.indexOf("(")));
function normalizeColor(actual: string, expected: string) {
  if (colorFn(actual) !== colorFn(expected)) return actual;
  const a = numbers(actual);
  const e = numbers(expected);
  return a.length === e.length && a.every((n, i) => Math.abs(n - e[i]!) <= COLOR_EPSILON)
    ? expected
    : actual;
}

// Tarayıcıda çalışan betikler dizgedir: e2e tsconfig'inde DOM tipi yoktur (bkz. layout.ts).
const SETTLE_SCRIPT =
  "document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))";
const tokenValues = (page: Page, names: string[]) =>
  page.evaluate<Record<string, [string, string]>>(`((names) => {
    const probe = document.createElement("div");
    document.body.appendChild(probe);
    const root = getComputedStyle(document.documentElement);
    const values = {};
    for (const name of names) {
      probe.style.cssText = "background-color:var(--" + name + ")";
      values[name] = [root.getPropertyValue("--" + name).trim(), getComputedStyle(probe).backgroundColor];
    }
    probe.remove();
    return values;
  })(${JSON.stringify(names)})`);

// Locator.evaluate dizge ifadeyi çağırmaz; DOM tipi olmadığı için yapısal en küçük tip kullanılır.
interface BrowserElement {
  getBoundingClientRect(): { x: number; y: number; width: number; height: number };
  ownerDocument: {
    defaultView: {
      scrollX: number;
      scrollY: number;
      getComputedStyle(element: BrowserElement): {
        color: string;
        backgroundColor: string;
        borderTopColor: string;
      };
    };
  };
}
const readBox = (element: BrowserElement) => {
  const r = element.getBoundingClientRect();
  const view = element.ownerDocument.defaultView;
  return [r.x + view.scrollX, r.y + view.scrollY, r.width, r.height];
};
const readStyle = (element: BrowserElement) => {
  const s = element.ownerDocument.defaultView.getComputedStyle(element);
  return { fg: s.color, bg: s.backgroundColor, bd: s.borderTopColor };
};

/**
 * Bir ekranın kilit testlerini dört varyantta üretir: `[<ekran>-L01]` olgular, `[<ekran>-L02]`
 * kutular (açık |fark| <= 1 px), `[<ekran>-L03]` token ve öğe renkleri. `open` görünüm alanı ve
 * tema ayarlandıktan sonra ekrana özgü kurulumu (route/goto/hazır beklemesi) yapar.
 *
 * Linux Chromium metin ilerlemelerini tam piksele yuvarlar (subpixel konumlandırma kapalı); macOS ve
 * WebKit kesirli ölçer. Bu yüzden Linux Chromium kutuları `linuxChromiumRects` ile ayrıca kilitlenir;
 * tolerans her tabloda aynı ±1 px'tir. L02 ölçtüğü kutuları `[lock-measure]` satırı olarak yazar; Linux
 * değerleri yerel Linux tarayıcısı olmadan CI günlüğünden alınır.
 */
export function lockScreen<K extends string>(
  screen: string,
  lock: {
    open: (page: Page) => Promise<void>;
    factsScript: string;
    facts: Record<string, FactLock>;
    tokens: Record<string, TokenLock>;
    locators: Record<K, (page: Page) => Locator>;
    rects: Record<LockVariantName, Record<K, Rect>>;
    linuxChromiumRects: Record<LockVariantName, Record<K, Rect>>;
    colors: Record<K, ColorLock>;
  },
) {
  const tokenNames = Object.keys(lock.tokens);
  for (const [index, variant] of VARIANTS.entries()) {
    const open = async (page: Page) => {
      await page.setViewportSize({ width: variant.width, height: variant.height });
      await page.emulateMedia({ colorScheme: variant.scheme });
      await lock.open(page);
      await page.evaluate(SETTLE_SCRIPT);
    };
    test.describe(`[${screen}-lock] ${variant.name}`, () => {
      test(`[${screen}-L01] bölüm/öğe sayıları, başlıklar, etiketler ve eylemler kilitli`, async ({
        page,
      }) => {
        await open(page);
        const actual = await page.evaluate<Record<string, unknown>>(lock.factsScript);
        for (const [key, [label, expected]] of Object.entries(lock.facts)) {
          const assertion = expect.soft(actual[key], label);
          if (typeof expected === "object") assertion.toEqual(expected);
          else assertion.toBe(expected);
        }
      });

      test(`[${screen}-L02] kritik öğelerin konumu ve boyutu ±1 CSS px`, async ({
        page,
        browserName,
      }) => {
        await open(page);
        const table =
          process.platform === "linux" && browserName === "chromium"
            ? lock.linuxChromiumRects
            : lock.rects;
        const measured: Record<string, number[]> = {};
        for (const [name, expected] of Object.entries<Rect>(table[variant.name])) {
          const locate = lock.locators[name as K];
          expect(locate, `${name} için locator tanımlı`).toBeDefined();
          const box = await locate(page).evaluate(readBox);
          measured[name] = box;
          for (const [axis, key] of ["x", "y", "genişlik", "yükseklik"].entries()) {
            expect
              .soft(
                Math.abs(box[axis]! - expected[axis]!) <= 1,
                `${name} ${key}: ${box[axis]} beklenen ${expected[axis]} ±1`,
              )
              .toBe(true);
          }
        }
        console.log(
          `[lock-measure] ${screen} ${variant.name} ${browserName}/${process.platform} ${JSON.stringify(measured)}`,
        );
      });

      test(`[${screen}-L03] semantik renk tokenları ve öğe renkleri kilitli`, async ({ page }) => {
        await open(page);
        const live = await tokenValues(page, tokenNames);
        for (const [name, perVariant] of Object.entries(lock.tokens)) {
          const value = perVariant[index]!;
          const [rawExpected, resolvedExpected] =
            typeof value === "string" ? [value, value] : value;
          expect
            .soft(normalizeColor(live[name]![0], rawExpected), `--${name} ham`)
            .toBe(rawExpected);
          expect
            .soft(normalizeColor(live[name]![1], resolvedExpected), `--${name} çözülmüş`)
            .toBe(resolvedExpected);
        }
        for (const [name, specs] of Object.entries<ColorLock>(lock.colors)) {
          const styles = await lock.locators[name as K](page).evaluate(readStyle);
          for (const side of ["fg", "bg", "bd"] as const) {
            const spec = specs[side];
            if (spec === undefined) continue;
            const wanted = typeof spec === "string" ? spec : spec[index]!;
            const expected =
              wanted === "transparent"
                ? TRANSPARENT
                : wanted.startsWith("token:")
                  ? live[wanted.slice(6)]![1]
                  : wanted;
            expect
              .soft(normalizeColor(styles[side], expected), `${name} ${side} ${wanted}`)
              .toBe(expected);
          }
        }
      });
    });
  }
}
