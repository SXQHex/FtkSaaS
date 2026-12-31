import { answerOpeningReads } from "./opening-reads.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { mockFinanceDirectory } from "./finance-directory-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { returnToStalePage } from "./stale-return.js";
test("center finance uses native cursor and target server filters without summing currencies", async ({
  page,
}) => {
  const state = await mockFinanceDirectory(page);
  const grid = page.getByRole("grid", { name: "Hareketler", exact: true });
  const pagination = page.getByRole("navigation", { name: "Finans bölümleri", exact: true });
  const previous = pagination.getByRole("button", { name: "Önceki sayfa", exact: true });
  const next = pagination.getByRole("button", { name: "Sonraki sayfa", exact: true });
  await expect(grid.getByText("8 derslik paket", { exact: true })).toBeVisible();
  await expect(page.getByText("₺1.000 · EUR €200,00", { exact: true })).toBeVisible();
  await expect(previous).toHaveCount(0);
  await activate(next);
  await expect(grid.getByText("İkinci sayfa üyesi", { exact: true })).toBeVisible();
  expect(state.requests.at(-1)?.page.cursor).toBe("native-next");
  await expect(next).toHaveCount(0);
  await activate(previous);
  await expect(grid.getByText("8 derslik paket", { exact: true })).toBeVisible();
  await activate(next);
  await expect(grid.getByText("İkinci sayfa üyesi", { exact: true })).toBeVisible();
  const filters = page.getByRole("radiogroup", { name: "İşlem türü", exact: true });
  await activate(filters.getByRole("radio", { name: "Tahsilat", exact: true }));
  await page.getByRole("combobox", { name: "Yöntem", exact: true }).selectOption("cash");
  await page.getByRole("textbox", { name: "Üye ara", exact: true }).fill("Örnek");
  await expect.poll(() => state.requests.at(-1)?.query).toBe("Örnek");
  expect(state.requests.at(-1)).toMatchObject({
    kind: "collection",
    method: "cash",
    page: { limit: 20, sort: "created_at_asc" },
  });
  expect(state.requests.at(-1)?.page.cursor).toBeUndefined();
  await expect(grid.getByText("8 derslik paket", { exact: true })).toHaveCount(0);
  await expect(pagination).toHaveCount(0);
  expect((await scanAccessibility(page, "finance-native-directory")).violations).toEqual([]);
});
test("the combined refund and correction filter uses one native cursor", async ({ page }) => {
  const state = await mockFinanceDirectory(page);
  const filters = page.getByRole("radiogroup", { name: "İşlem türü", exact: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 930 });
    await expect
      .poll(() =>
        filters.getByRole("radio").evaluateAll((items, viewportWidth) => {
          const boxes = items.map((item) => item.getBoundingClientRect());
          return (
            boxes.length === 4 &&
            boxes.every(
              (box) => box.top === boxes[0]?.top && box.left >= 0 && box.right <= viewportWidth,
            )
          );
        }, width),
      )
      .toBe(true);
  }
  await activate(filters.getByRole("radio", { name: "İade ve düzeltme", exact: true }));
  const grid = page.getByRole("grid", { name: "Hareketler", exact: true });
  await expect(grid.getByText("Nakit iade", { exact: true })).toBeVisible();
  expect(state.requests.at(-1)).toMatchObject({ kind: "refund_and_correction" });
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(grid.getByText("Çıkış düzeltmesi", { exact: true })).toBeVisible();
  expect(state.requests.at(-1)).toMatchObject({
    kind: "refund_and_correction",
    page: { cursor: "native-next" },
  });
});
test("mobile center debt and credit pages preserve per-currency identity and read only visible person balances", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  await page.emulateMedia({ colorScheme: "dark" });
  const state = await mockFinanceDirectory(page);
  await expect(page.getByRole("button", { name: "Dönemi göster", exact: true })).toHaveCount(0);
  await activate(page.getByRole("tab", { name: /Açık borçlar/ }));
  const debt = page.getByRole("grid", { name: "Açık borçlar", exact: true });
  await expect(debt.getByRole("columnheader", { name: "Kaynak satış", exact: true })).toBeVisible();
  await expect(debt.getByText("8 derslik paket", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Üye ara", exact: true })).toHaveCount(0);
  await expect(debt.getByRole("button", { name: "Tahsilat al", exact: true })).toBeVisible();
  await expect(debt.getByRole("button", { name: "Üye alacağını kullan", exact: true })).toHaveCount(
    0,
  );
  await activate(page.getByRole("tab", { name: /Alacaklar/ }));
  const credits = page.getByRole("grid", { name: "Alacaklar", exact: true });
  await expect(credits.getByRole("row")).toHaveCount(3);
  await expect.poll(() => state.personalReads.length).toBe(2);
  await expect(credits.getByText("₺600,00", { exact: true })).toBeVisible();
  await expect(credits.getByText("€100,00", { exact: true })).toBeVisible();
  expect(new Set(state.personalReads.map((row) => row.person_id)).size).toBe(1);
  expect(state.personalReads.map((row) => row.currency).sort((a, b) => a.localeCompare(b))).toEqual(
    ["EUR", "TRY"],
  );
  expect(await page.evaluate("document.documentElement.scrollWidth>innerWidth")).toBe(false);
  expect((await scanAccessibility(page, "finance-native-mobile-credits")).violations).toEqual([]);
});
test("directory denial is distinct from an empty authorized list and preserves the existing person flow", async ({
  page,
}) => {
  const state = await mockFinanceDirectory(page, { denied: true });
  await expect(page.getByText("Finans kayıtları okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByText("₺1.000 · EUR €200,00", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Üye bazlı finans", exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Tahsilat al", exact: true }));
  await expect(page.getByRole("button", { name: "Finansı getir", exact: true })).toBeVisible();
  expect(state.personalReads).toHaveLength(0);
  expect(state.studio.writes).toHaveLength(0);
  expect(
    (await scanAccessibility(page, "finance-denied-directory-person-context")).violations,
  ).toEqual([]);
});
test("the directory uses the default center period and opens member finance from the row", async ({
  page,
}) => {
  const state = await mockFinanceDirectory(page, { asOf: "2026-11-15T10:00:00Z" });
  const grid = page.getByRole("grid", { name: "Hareketler", exact: true });
  await expect(grid.getByText("8 derslik paket", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Başlangıç günü", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Bitiş günü (dahil)", { exact: true })).toHaveCount(0);
  await expect.poll(() => state.requests.at(-1)?.interval.ends_at).toBe("2026-11-15T21:00:00Z");
  expect(state.requests.at(-1)?.interval.starts_at).toBe("2026-10-31T21:00:00Z");
  await activate(grid.getByRole("button", { name: "Örnek Eğitmen", exact: true }).first());
  await expect(
    page.getByRole("button", { name: "Merkez finansına dön", exact: true }),
  ).toBeVisible();
  await expect.poll(() => state.personalReads.at(-1)?.currency).toBe("TRY");
  expect(state.studio.writes).toHaveLength(0);
});
test("a temporarily failed credit balance is read once more and shown", async ({ page }) => {
  const state = await mockFinanceDirectory(page, { creditBusyOnce: true });
  await activate(page.getByRole("tab", { name: /Alacaklar/ }));
  const credits = page.getByRole("grid", { name: "Alacaklar", exact: true });
  await expect(credits.getByText("₺600,00", { exact: true })).toBeVisible();
  await expect(credits.getByText("€100,00", { exact: true })).toBeVisible();
  expect(state.personalReads).toHaveLength(3);
});
test("denied credit balance reads remain unknown rather than zero and malformed directory rows never render", async ({
  page,
}) => {
  const state = await mockFinanceDirectory(page, { creditDenied: true });
  await activate(page.getByRole("tab", { name: /Alacaklar/ }));
  const credits = page.getByRole("grid", { name: "Alacaklar", exact: true });
  await expect.poll(() => state.personalReads.length).toBe(2);
  await expect(credits.getByText("Bilinmiyor", { exact: true })).toHaveCount(2);
  await expect(credits.getByText("₺0,00", { exact: true })).toHaveCount(0);
  const unread = credits.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(unread).toHaveCount(2);
  state.options.creditDenied = false;
  await activate(unread.first());
  await expect(credits.getByText("₺600,00", { exact: true })).toBeVisible();
  await expect(unread).toHaveCount(1);
  expect(state.personalReads).toHaveLength(3);
  const context = await page.context().browser()!.newPage();
  await answerOpeningReads(context);
  await mockFinanceDirectory(context, { malformed: true });
  await expect(context.getByText("Finans kayıtları okunamadı.", { exact: true })).toBeVisible();
  await expect(
    context
      .getByRole("grid", { name: "Hareketler", exact: true })
      .getByText("Örnek Eğitmen", { exact: true }),
  ).toHaveCount(0);
  await context.close();
});
test("a temporarily failed refresh keeps the verified rows and totals beside one retry icon", async ({
  page,
}) => {
  const state = await mockFinanceDirectory(page);
  const grid = page.getByRole("grid", { name: "Hareketler", exact: true });
  await expect(grid.getByText("8 derslik paket", { exact: true })).toBeVisible();
  state.options.directoryBusy = true;
  const before = state.requests.length;
  await returnToStalePage(page);
  const retry = page.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  // One automatic repeat, then the verified rows and totals stay with the icon by the heading.
  expect(state.requests.length - before).toBe(2);
  await expect(grid.getByText("8 derslik paket", { exact: true })).toBeVisible();
  await expect(page.getByText("₺1.000 · EUR €200,00", { exact: true })).toBeVisible();
  state.options.directoryBusy = false;
  await activate(retry);
  await expect(retry).toHaveCount(0);
  expect(state.studio.writes).toHaveLength(0);
});
