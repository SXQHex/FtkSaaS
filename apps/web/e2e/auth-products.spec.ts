import { restoreAuthState } from "./auth-fixture.js";
import { activate, attemptOutsideDismissal, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import type { ProductView, ProductLifecycleState } from "@ftksaas/api-contracts";
import { mockStudio, studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { lockShots } from "./lock-shot.js";
const seedProduct: ProductView = {
  id: "019a7b00-0000-7000-8000-000000000021",
  version_id: "019a7b00-0000-7000-8000-000000000022",
  terms: {
    name: "Sentetik mevcut paket",
    kind: "credits",
    booking_mode: "flexible",
    credits: 8,
    price_minor: "120000",
    currency: "TRY",
    quota: null,
    freeze: { enabled: false, extends_validity: false },
    refund: { method: "credit_ratio" },
    scopes: [
      {
        scope_kind: "center_discipline",
        center_id: I.center,
        discipline_id: I.discipline,
        usage_targets: ["lesson"],
      },
    ],
  },
};
async function productsFixture(
  page: Page,
  unknown = false,
  withProduct = false,
  initialState: ProductLifecycleState = "active",
) {
  await mockStudio(page);
  const writes: Record<string, unknown>[] = [];
  const managementReads: Record<string, unknown>[] = [];
  let product: ProductView | undefined = withProduct ? structuredClone(seedProduct) : undefined;
  const lifecycle = {
    state: initialState,
    version: 1,
    lostReply: false,
    failResult: 0,
    effects: 0,
    conflict: false,
    versionNumber: 2,
    note: "",
    draft: null as null | {
      id: string;
      version: number;
      terms: ProductView["terms"];
      version_note?: string;
    },
  };
  const stateWrites: Record<string, unknown>[] = [],
    keys = new Set<string>();
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1),
      req = route.request().postDataJSON();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.role } });
    if (op === "products_management_list_v1") {
      managementReads.push(req);
      expect(req).toMatchObject({
        org_id: I.org,
        center_id: I.center,
        include_timed_products: true,
      });
      if (req.view === "versions")
        return send({
          view: "versions",
          as_of: "2026-11-16T00:00:00Z",
          next_cursor: req.page.cursor ? null : "older-versions",
          items: product
            ? [
                {
                  id: req.page.cursor ? "019a7b00-0000-7000-8000-000000000020" : product.version_id,
                  product_id: product.id,
                  version: 1,
                  version_number: req.page.cursor ? 1 : lifecycle.versionNumber,
                  ...(req.page.cursor
                    ? { version_note: "Önceki sürüm notu" }
                    : lifecycle.note
                      ? { version_note: lifecycle.note }
                      : {}),
                  created_at: "2026-11-15T00:00:00Z",
                  terms: req.page.cursor
                    ? { ...seedProduct.terms, name: "Önceki sürüm", price_minor: "100000" }
                    : product.terms,
                },
              ]
            : [],
          totals: { on_sale: 0, closed: 0, archived: 0, active_right_holders: 3, last_30_days: [] },
        });
      if (req.view === "sales")
        return send({
          view: "sales",
          as_of: "2026-11-16T00:00:00Z",
          next_cursor: null,
          items: [
            {
              id: "019a7b00-0000-7000-8000-000000000024",
              version: 1,
              created_at: "2026-11-15T00:00:00Z",
              person_id: I.self,
              display_name: "Sentetik kişi",
              product_version_id: seedProduct.version_id,
              product_version_number: 1,
              product_name: "Geçmiş satış",
              net_minor: "9007199254740993",
              currency: "TRY",
              state: "active",
            },
          ],
          totals: { on_sale: 0, closed: 0, archived: 0, active_right_holders: 3, last_30_days: [] },
        });
      if (req.view === "drafts") {
        expect(req.product_id).toBe(product?.id);
        return send({
          view: "drafts",
          as_of: "2026-11-16T00:00:00Z",
          next_cursor: null,
          items: lifecycle.draft
            ? [
                {
                  ...lifecycle.draft,
                  created_at: "2026-11-16T00:00:00Z",
                  updated_at: "2026-11-16T00:00:00Z",
                  target_product_id: product!.id,
                },
              ]
            : [],
          totals: { on_sale: 0, closed: 0, archived: 0, active_right_holders: 3, last_30_days: [] },
        });
      }
      if (req.product_id && lifecycle.failResult > 0) {
        lifecycle.failResult--;
        return route.abort();
      }
      const status =
        lifecycle.state === "active"
          ? "on_sale"
          : lifecycle.state === "inactive"
            ? "closed"
            : "archived";
      return send({
        view: "products",
        as_of: new Date().toISOString(),
        next_cursor: null,
        items:
          product &&
          (req.status === status ||
            req.status === "all" ||
            (req.status === "not_archived" && status !== "archived")) &&
          (!req.query || product.terms.name.includes(req.query))
            ? [
                {
                  ...product,
                  version: lifecycle.version,
                  name: product.terms.name,
                  created_at: "2026-11-15T00:00:00Z",
                  state: lifecycle.state,
                  active_right_holders: 3,
                  version_number: lifecycle.versionNumber,
                  draft: lifecycle.draft
                    ? { id: lifecycle.draft.id, version: lifecycle.draft.version }
                    : null,
                },
              ]
            : [],
        totals: {
          on_sale: product && lifecycle.state === "active" ? 1 : 0,
          closed: product && lifecycle.state === "inactive" ? 1 : 0,
          archived: product && lifecycle.state === "archived" ? 1 : 0,
          active_right_holders: 3,
          last_30_days: [
            { currency: "TRY", sales: 2, net_minor: "9007199254740993" },
            { currency: "USD", sales: 1, net_minor: "100" },
          ],
        },
      });
    }
    if (op === "product_state_set_v1") {
      stateWrites.push(req);
      expect(req).not.toHaveProperty("terms");
      expect(req.product_id).toBe(product?.id);
      if (!keys.has(req.operation_key)) {
        if (lifecycle.conflict)
          return route.fulfill({
            json: {
              ok: false,
              error: { code: "VERSION_CONFLICT", retryable: false, trace_id: I.role },
            },
          });
        expect(req.expected_version).toBe(lifecycle.version);
        keys.add(req.operation_key);
        lifecycle.version++;
        lifecycle.effects++;
        lifecycle.state =
          req.action === "open" ? "active" : req.action === "close" ? "inactive" : "archived";
        if (lifecycle.lostReply) {
          lifecycle.lostReply = false;
          return route.abort();
        }
      }
      return send({ primary_id: product!.id, changed: [], jobs: [] });
    }
    if (op === "products_list_v1") {
      expect(req.center_id).toBe(I.center);
      expect(req.include_timed_products).toBe(true);
      expect(req).not.toHaveProperty("query");
      return send({
        items: product && lifecycle.state === "active" ? [product] : [],
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    }
    if (op === "product_publish_v1") {
      writes.push(req);
      if (req.draft?.action === "save" || req.draft?.action === "discard") {
        // Drafts never carry the product's concurrency version or change the product.
        expect(req).not.toHaveProperty("expected_version");
        if (req.draft.id) {
          expect(req.draft.id).toBe(lifecycle.draft?.id);
          expect(req.draft.expected_version).toBe(lifecycle.draft?.version);
        }
        lifecycle.draft =
          req.draft.action === "discard"
            ? null
            : {
                id: "019a7b00-0000-7000-8000-000000000031",
                version: (lifecycle.draft?.version ?? 0) + 1,
                terms: req.terms,
                ...(req.version_note ? { version_note: req.version_note } : {}),
              };
        return send({
          primary_id: "019a7b00-0000-7000-8000-000000000031",
          changed: [],
          jobs: [],
        });
      }
      if (req.draft?.action === "publish") lifecycle.draft = null;
      if (unknown && writes.length === 1) return route.abort();
      if (withProduct) {
        expect(req.expected_version).toBe(lifecycle.version);
        lifecycle.version++;
        lifecycle.versionNumber++;
        lifecycle.note = req.version_note ?? "";
      }
      product = {
        id: "019a7b00-0000-7000-8000-000000000021",
        version_id: withProduct
          ? "019a7b00-0000-7000-8000-000000000023"
          : "019a7b00-0000-7000-8000-000000000022",
        terms: req.terms,
      };
      return send({ primary_id: product.version_id, changed: [], jobs: [] });
    }
    if (op === "operation_status_get_v1")
      return route.fulfill({
        json: {
          ok: false,
          error: { code: "VALIDATION_FAILED", retryable: false, trace_id: I.role },
        },
      });
    return route.fallback();
  });
  await restoreAuthState(page);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/products`);
  await expect(page.getByRole("button", { name: "Paket ekle", exact: true })).toBeEnabled();
  return { writes, managementReads, lifecycle, stateWrites };
}
async function fillProduct(page: Page, timed = false) {
  await activate(page.getByRole("button", { name: "Paket ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Paket adı", { exact: true }).fill("Sentetik kabul paketi");
  if (timed) await activate(dialog.getByRole("radio", { name: "Süreli, sınırsız", exact: true }));
  else await dialog.getByLabel("Ders sayısı", { exact: true }).fill("8");
  await dialog.getByLabel("Fiyat", { exact: true }).fill("1200");
  await dialog.getByLabel("Rezervasyon biçimi", { exact: true }).selectOption("flexible");
  await dialog
    .getByLabel("İade hesabı", { exact: true })
    .selectOption(timed ? "time_ratio" : "credit_ratio");
  await dialog.getByLabel("Geçerli olduğu alan", { exact: true }).selectOption("center_discipline");
  await dialog.getByLabel("Disiplin", { exact: true }).selectOption(I.discipline);
  for (const name of ["Grup dersleri", "Özel ders"]) {
    await activate(dialog.getByRole("checkbox", { name, exact: true }), "Space");
    await expect(dialog.getByRole("checkbox", { name, exact: true })).toBeChecked();
  }
  return dialog;
}

test("product management reads native center totals and sends search and lifecycle filters to the server", async ({
  page,
}) => {
  const { managementReads, writes } = await productsFixture(page);
  await expect(page.getByText(/90\.071\.992\.547\.409,93.*1,00/)).toBeVisible();
  const recentSales = page.getByRole("article").filter({ hasText: "Son 30 gün satış" });
  const activeHolders = page.getByRole("article").filter({ hasText: "Aktif hak sahibi" });
  await expect(recentSales.getByText("3", { exact: true })).toBeVisible();
  await expect(activeHolders.getByText("3", { exact: true })).toBeVisible();
  await activate(
    page
      .getByRole("radiogroup", { name: "Durum", exact: true })
      .getByRole("radio", { name: "Kapalı", exact: true }),
  );
  await expect.poll(() => managementReads.at(-1)?.status).toBe("closed");
  await page.getByRole("textbox", { name: "Paket ara", exact: true }).fill("Fixture");
  await expect.poll(() => managementReads.at(-1)?.query).toBe("Fixture");
  expect(managementReads.at(-1)?.page).toEqual({ limit: 20 });
  await activate(
    page
      .getByRole("radiogroup", { name: "Durum", exact: true })
      .getByRole("radio", { name: "Arşiv", exact: true }),
  );
  await expect.poll(() => managementReads.at(-1)?.status).toBe("archived");
  await expect(recentSales.getByText("3", { exact: true })).toBeVisible();
  await expect(activeHolders.getByText("3", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
  expect(
    (await scanAccessibility(page, "product-management-native-totals-mobile")).violations,
  ).toEqual([]);
});

test("mobile product composition reviews explicit terms, publishes, and rereads the native version", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const state = await productsFixture(page);
  const grid = page.getByRole("grid", { name: "Paketler", exact: true });
  await expect(grid.getByRole("columnheader")).toHaveCount(6);
  await expect(
    grid.getByRole("rowheader", { name: "Henüz paket yok.", exact: true }),
  ).toHaveAttribute("colspan", "6");
  await expect(grid.getByRole("gridcell")).toHaveCount(0);
  await expect(page.getByPlaceholder("Paket ara")).toBeEnabled();
  expect((await scanAccessibility(page, "products-list")).violations).toEqual([]);
  const dialog = await fillProduct(page, true);
  await dialog.getByLabel("Dönem", { exact: true }).selectOption("week");
  await dialog.getByLabel("Dönemde en fazla ders", { exact: true }).fill("2");
  await dialog.getByLabel("Geçerlilik (gün)", { exact: true }).fill("30");
  expect((await scanAccessibility(page, "product-editor")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Değişiklikleri incele", exact: true }));
  await expect(dialog.getByRole("button", { name: "Yayınla", exact: true })).toBeDisabled();
  await activate(dialog.getByRole("checkbox", { name: "Etkiyi okudum", exact: true }), "Space");
  await expect(dialog.getByRole("checkbox", { name: "Etkiyi okudum", exact: true })).toBeChecked();
  expect(state.writes).toHaveLength(0);
  expect((await scanAccessibility(page, "product-review")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Yayınla", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText(
    "Sentetik kabul paketi v1 olarak yayınlandı. Mevcut haklar satın alındıkları sürümle sürer.",
  );
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]!.terms).toMatchObject({
    kind: "timed",
    credits: null,
    price_minor: "120000",
    currency: "TRY",
    quota: { period: "week", limit: 2 },
    suggested_validity_days: 30,
    scopes: [
      {
        scope_kind: "center_discipline",
        center_id: I.center,
        discipline_id: I.discipline,
        usage_targets: ["lesson"],
      },
    ],
  });
  expect((state.writes[0]!.terms as ProductView["terms"]).scopes[0]).not.toHaveProperty(
    "session_formats",
  );
  await expect(page.getByText("Sentetik kabul paketi", { exact: true })).toBeVisible();
  const productRow = grid.getByRole("row").filter({ hasText: "Sentetik kabul paketi" });
  await expect(productRow.getByRole("rowheader")).toContainText("Sentetik kabul paketi");
  await expect(productRow.getByRole("gridcell")).toHaveCount(5);
  expect(await page.evaluate("document.documentElement.scrollWidth>innerWidth")).toBe(false);
});
test("unknown publish survives a failed receipt read and retries the same frozen operation", async ({
  page,
}) => {
  const state = await productsFixture(page, true);
  const dialog = await fillProduct(page);
  await activate(dialog.getByRole("button", { name: "Değişiklikleri incele", exact: true }));
  await activate(dialog.getByRole("checkbox", { name: "Etkiyi okudum", exact: true }), "Space");
  await expect(dialog.getByRole("checkbox", { name: "Etkiyi okudum", exact: true })).toBeChecked();
  await activate(dialog.getByRole("button", { name: "Yayınla", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "Aynı işlemi tekrar dene", exact: true }),
  ).toBeEnabled();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "Aynı işlemi tekrar dene", exact: true }),
  ).toBeEnabled();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Aynı işlemi tekrar dene", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("v1 olarak yayınlandı.");
  expect(state.writes).toHaveLength(2);
  expect(state.writes[0]!.operation_key).toBe(state.writes[1]!.operation_key);
  expect(state.writes[0]!.terms).toEqual(state.writes[1]!.terms);
});

test("package list sale switch waits for a reason and reflects confirmed native state", async ({
  page,
}) => {
  const fixture = await productsFixture(page, false, true);
  const control = page.getByRole("switch", {
    name: `${seedProduct.terms.name} satışta`,
    exact: true,
  });
  await expect(control).toBeChecked();
  if (hasTouchInput(page)) {
    await activate(control);
  } else {
    const row = page.getByRole("row").filter({ has: control });
    await row.focus();
    await expect(row).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(control).toBeFocused();
    await page.keyboard.press("Space");
  }
  const confirmation = page.getByRole("alertdialog", { name: "Satışa kapat", exact: true });
  await expect(confirmation).toBeVisible();
  await expect(
    confirmation.getByRole("button", { name: "Satışa kapat", exact: true }),
  ).toBeDisabled();
  expect(fixture.stateWrites).toHaveLength(0);
  await confirmation.getByLabel("İşlem gerekçesi").fill("Yeni satışlar durduruldu.");
  await activate(confirmation.getByRole("button", { name: "Satışa kapat", exact: true }));
  await expect(confirmation).toContainText("Satış durumu kaydedildi ve güncel ürün okundu.");
  expect(fixture.stateWrites).toHaveLength(1);
  expect(fixture.stateWrites[0]).toMatchObject({
    action: "close",
    expected_version: 1,
    product_id: seedProduct.id,
  });
  await activate(confirmation.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(confirmation).toHaveCount(0);
  await expect(control).not.toBeChecked();
});

test("product lifecycle keeps history and recovers one close effect, then opens and archives with fresh versions", async ({
  page,
}) => {
  const state = await productsFixture(page, false, true);
  await activate(page.getByText(seedProduct.terms.name, { exact: true }));
  let editor = page.getByRole("dialog");
  const versions = editor.getByRole("region", { name: "Sürümler", exact: true });
  await expect(versions.getByText("v2", { exact: true })).toBeVisible();
  await activate(versions.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(versions.getByText("Önceki sürüm notu", { exact: true })).toBeVisible();
  expect(state.managementReads.at(-1)).toMatchObject({
    product_id: seedProduct.id,
    view: "versions",
    order: "newest_first",
    page: { limit: 20, cursor: "older-versions" },
  });
  await activate(versions.getByRole("button", { name: "Önceki sayfa", exact: true }));
  await expect(versions.getByText("v2", { exact: true })).toBeVisible();
  await expect(editor.getByText("Sentetik kişi", { exact: true })).toBeVisible();
  await expect(editor.getByText(/· v1$/)).toBeVisible();
  await activate(editor.getByRole("switch", { name: "Satışta", exact: true }), "Space");
  let confirm = page.getByRole("alertdialog");
  await expect(confirm.getByRole("button", { name: "Vazgeç", exact: true })).toBeFocused();
  await expect(confirm.getByRole("button", { name: "Satışa kapat", exact: true })).toBeDisabled();
  await confirm.getByLabel("İşlem gerekçesi", { exact: true }).fill("Kontrollü kapatma");
  expect(state.stateWrites).toHaveLength(0);
  state.lifecycle.lostReply = true;
  await activate(confirm.getByRole("button", { name: "Satışa kapat", exact: true }));
  await expect(
    confirm.getByRole("button", { name: "Aynı işlemi tekrar dene", exact: true }),
  ).toBeVisible();
  await attemptOutsideDismissal(confirm);
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  state.lifecycle.failResult = 1;
  await activate(confirm.getByRole("button", { name: "Aynı işlemi tekrar dene", exact: true }));
  await activate(confirm.getByRole("button", { name: "Güncel kaydı oku", exact: true }));
  await expect(
    confirm.getByText("Satış durumu kaydedildi ve güncel ürün okundu.", { exact: true }),
  ).toBeVisible();
  expect(state.stateWrites).toHaveLength(2);
  expect(state.stateWrites[0]!.operation_key).toBe(state.stateWrites[1]!.operation_key);
  expect(state.lifecycle.effects).toBe(1);
  expect(state.stateWrites[0]).not.toHaveProperty("terms");
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect((await scanAccessibility(page, "product-close-result-mobile")).violations).toEqual([]);
  await activate(confirm.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  for (const action of ["open", "archive"] as const) {
    await activate(page.getByText(seedProduct.terms.name, { exact: true }));
    editor = page.getByRole("dialog");
    await expect(editor.getByText("Sentetik kişi", { exact: true })).toBeVisible();
    if (action === "open")
      await activate(editor.getByRole("switch", { name: "Satışta", exact: true }), "Space");
    else await activate(editor.getByRole("button", { name: "Arşivle", exact: true }));
    confirm = page.getByRole("alertdialog");
    await confirm.getByLabel("İşlem gerekçesi", { exact: true }).fill(`Kontrollü ${action}`);
    await activate(
      confirm.getByRole("button", {
        name: action === "open" ? "Satışa aç" : "Arşivle",
        exact: true,
      }),
    );
    await expect(
      confirm.getByText("Satış durumu kaydedildi ve güncel ürün okundu.", { exact: true }),
    ).toBeVisible();
    await activate(confirm.getByRole("button", { name: "Vazgeç", exact: true }));
  }
  expect(state.lifecycle.effects).toBe(3);
  expect(state.stateWrites.map((write) => write.expected_version)).toEqual([1, 1, 2, 3]);
  expect(state.lifecycle.state).toBe("archived");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // "Tümü" is the reference's unarchived list; archived packages live under "Arşiv".
  await expect(page.getByText(seedProduct.terms.name, { exact: true })).toHaveCount(0);
  await activate(
    page
      .getByRole("radiogroup", { name: "Durum", exact: true })
      .getByRole("radio", { name: "Arşiv", exact: true }),
  );
  await expect(page.getByText(/Ders sayılı · v2 · Arşivde/)).toBeVisible();
  await activate(page.getByText(seedProduct.terms.name, { exact: true }));
  await activate(page.getByRole("button", { name: "Arşivden çıkar", exact: true }));
  const restore = page.getByRole("alertdialog", { name: "Arşivden çıkar", exact: true });
  await restore.getByLabel("İşlem gerekçesi").fill("Satışa kapalı kataloğa geri al.");
  await activate(restore.getByRole("button", { name: "Arşivden çıkar", exact: true }));
  await expect(restore).toContainText("Satış durumu kaydedildi ve güncel ürün okundu.");
  expect(state.stateWrites.at(-1)).toMatchObject({ action: "close", expected_version: 4 });
  expect(state.lifecycle.state).toBe("inactive");
  await activate(restore.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
});

test("a closed product publishes a renamed immutable version and rereads history without opening sales", async ({
  page,
}) => {
  const state = await productsFixture(page, false, true, "inactive");
  const historyReads = () => state.managementReads.filter((request) => request.view === "versions");
  const previousReads = historyReads().length;
  await activate(page.getByText(seedProduct.terms.name, { exact: true }));
  const editor = page.getByRole("dialog");
  const versions = editor.getByRole("region", { name: "Sürümler", exact: true });
  await expect(versions.getByText("v2", { exact: true })).toBeVisible();
  expect(historyReads()).toHaveLength(previousReads + 1);
  await editor.getByLabel("Paket adı", { exact: true }).fill("Yeni sürüm adı");
  await activate(editor.getByRole("button", { name: "Sürümü hazırla", exact: true }));
  await expect(editor.getByText("v2 → v3", { exact: true })).toBeVisible();
  await editor.getByLabel("Sürüm notu", { exact: true }).fill("Kasım fiyat güncellemesi");
  await activate(editor.getByRole("checkbox", { name: "Etkiyi okudum", exact: true }), "Space");
  await activate(editor.getByRole("button", { name: "Yayınla", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText(
    "Yeni sürüm adı v3 olarak yayınlandı. Mevcut haklar satın alındıkları sürümle sürer.",
  );
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    expected_version: 1,
    product_id: seedProduct.id,
    terms: { name: "Yeni sürüm adı" },
    version_note: "Kasım fiyat güncellemesi",
  });
  expect(historyReads()).toHaveLength(previousReads + 2);
  expect(state.lifecycle.state).toBe("inactive");
  expect(state.stateWrites).toHaveLength(0);
  await activate(page.getByText("Yeni sürüm adı", { exact: true }));
  await expect(versions.getByText("Kasım fiyat güncellemesi", { exact: true })).toBeVisible();
  await expect(versions.getByText("v3", { exact: true })).toBeVisible();
  expect(historyReads()).toHaveLength(previousReads + 2);
  await activate(editor.getByRole("button", { name: "Kapat", exact: true }).first());
});

test("an edited package version is kept as a draft, reloads with its note, and is deleted without a new version", async ({
  page,
}) => {
  const state = await productsFixture(page, false, true);
  await activate(page.getByText(seedProduct.terms.name, { exact: true }));
  let editor = page.getByRole("dialog");
  await editor.getByLabel("Fiyat", { exact: true }).fill("1500");
  await editor.getByLabel("Geçerlilik (gün)", { exact: true }).fill("60");
  await activate(editor.getByRole("button", { name: "Sürümü hazırla", exact: true }));
  await expect(editor.getByText(/Geçerlilik: Süre satışta belirlenir → 60 gün/)).toBeVisible();
  await editor.getByLabel("Sürüm notu", { exact: true }).fill("Aralık fiyatı");
  await activate(editor.getByRole("button", { name: "Taslak olarak sakla", exact: true }));
  await expect(
    editor.getByText("Taslak saklandı, satışta v2 sürüyor.", { exact: true }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    product_id: seedProduct.id,
    draft: { action: "save" },
    version_note: "Aralık fiyatı",
    terms: { price_minor: "150000", suggested_validity_days: 60 },
  });
  expect(state.lifecycle.versionNumber).toBe(2);
  await activate(editor.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(page.getByText(/Ders sayılı · v2 · Taslak var/)).toBeVisible();
  const documentScan = await scanAccessibility(page, "product-draft-list");
  expect(documentScan.violations).toEqual([]);
  await activate(page.getByText(seedProduct.terms.name, { exact: true }));
  editor = page.getByRole("dialog");
  await expect(
    editor.getByText("Yayınlanmamış taslak yüklendi. Satışta yayınlanan sürüm sürüyor.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(editor.getByLabel("Fiyat", { exact: true })).toHaveValue("1500");
  await expect(editor.getByLabel("Geçerlilik (gün)", { exact: true })).toHaveValue("60");
  // The modal hides the document landmarks. Check the modal and its owning page separately.
  await expect
    .poll(() =>
      page
        .locator("main")
        .evaluate((element) => Boolean(element.closest('[inert], [aria-hidden="true"]'))),
    )
    .toBe(true);
  expect(
    (
      await scanAccessibility(page, "product-draft-loaded", {
        selector: '[data-slot="sheet"]',
        documentScan,
      })
    ).violations,
  ).toEqual([]);
  await activate(editor.getByRole("button", { name: "Taslağı sil", exact: true }));
  await expect(editor.getByRole("button", { name: "Taslağı sil", exact: true })).toHaveCount(0);
  await expect(editor.getByLabel("Fiyat", { exact: true })).toHaveValue("1200");
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1]).toMatchObject({
    product_id: seedProduct.id,
    draft: {
      action: "discard",
      id: "019a7b00-0000-7000-8000-000000000031",
      expected_version: 1,
    },
  });
  expect(state.lifecycle.draft).toBeNull();
  expect(state.lifecycle.versionNumber).toBe(2);
  await activate(editor.getByRole("button", { name: "Kapat", exact: true }).first());
});

test("package form shows each problem under its field after leaving it or submitting, then focuses the first", async ({
  page,
}) => {
  const state = await productsFixture(page);
  const documentScan = await scanAccessibility(page, "products-validation-list");
  expect(documentScan.violations).toEqual([]);
  await activate(page.getByRole("button", { name: "Paket ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Para birimi", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Kullanım sınırı", { exact: true })).toHaveCount(0);
  const name = dialog.getByLabel("Paket adı", { exact: true });
  await expect(name).not.toHaveAttribute("aria-invalid");
  const price = dialog.getByLabel("Fiyat", { exact: true });
  await price.fill("12x");
  await expect(price).not.toHaveAttribute("aria-invalid");
  await dialog.getByLabel("Ders sayısı", { exact: true }).focus();
  await expect(price).toHaveAttribute("aria-invalid", "true");
  const priceError = dialog.getByText(
    "Fiyatı rakamla yaz; kuruş için virgül kullan, örneğin 1200 veya 1200,50.",
    { exact: true },
  );
  await expect(priceError).toBeVisible();
  await expect(price).toHaveAccessibleDescription(/Fiyatı rakamla yaz/);
  await activate(dialog.getByRole("button", { name: "Değişiklikleri incele", exact: true }));
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription("Paket adını yaz.");
  await expect(dialog.getByText("Rezervasyon biçimini seç.", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Zorunlu alanları ve tutarları kontrol et.")).toHaveCount(0);
  await expect
    .poll(() =>
      page
        .locator("main")
        .evaluate((element) => Boolean(element.closest('[inert], [aria-hidden="true"]'))),
    )
    .toBe(true);
  expect(
    (
      await scanAccessibility(page, "product-validation", {
        selector: '[data-slot="sheet"]',
        documentScan,
      })
    ).violations,
  ).toEqual([]);
  await name.fill("Sentetik paket");
  await expect(name).not.toHaveAttribute("aria-invalid");
  await expect(dialog.getByText("Paket adını yaz.", { exact: true })).toHaveCount(0);
  await price.fill("1200");
  await expect(priceError).toHaveCount(0);
  await activate(dialog.getByRole("radio", { name: "Süreli, sınırsız", exact: true }));
  const period = dialog.getByLabel("Dönem", { exact: true });
  await period.selectOption("week");
  const limit = dialog.getByLabel("Dönemde en fazla ders", { exact: true });
  const [periodBox, limitBox] = [await period.boundingBox(), await limit.boundingBox()];
  expect(periodBox && limitBox && Math.abs(periodBox.y - limitBox.y)).toBeLessThanOrEqual(1);
  const freeze = dialog.getByRole("switch", { name: "Dondurulabilir", exact: true });
  await activate(freeze, "Space");
  await expect(freeze).toBeChecked();
  await expect(dialog.getByLabel("Dondurma süresi (en fazla gün)", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Dondurma geçerliliği uzatsın")).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

// Kabul kilidi (lock-shot.ts): Paketler, bu dosyanın ürün fixture'ı ve tek yayımlı paketle.
const lockNow = new Date("2026-11-16T08:00:00Z");
async function openLockedProducts(page: Page, draft = false) {
  await page.clock.setFixedTime(lockNow);
  const state = await productsFixture(page, false, true);
  if (draft) {
    state.lifecycle.draft = {
      id: "019a7b00-0000-7000-8000-000000000031",
      version: 1,
      terms: { ...seedProduct.terms, price_minor: "150000", suggested_validity_days: 60 },
      version_note: "Aralık fiyatı",
    };
    await page.reload();
  }
  await expect(page.getByText(seedProduct.terms.name, { exact: true })).toBeVisible();
  return state;
}
async function sheetSettled(page: Page) {
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator('[data-slot="sheet-overlay"]')).toHaveCSS("opacity", "1");
  await expect(page.locator('[data-slot="sheet-content"]')).toHaveCSS("clip-path", "none");
}
async function closeSheet(page: Page) {
  await activate(
    page.getByRole("dialog").getByRole("button", { name: "Kapat", exact: true }).first(),
  );
  await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(0);
}

lockShots("paketler", { dark: true, open: (page) => openLockedProducts(page).then(() => {}) });

lockShots("paket-ekle", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openLockedProducts(page);
    await activate(page.getByRole("button", { name: "Paket ekle", exact: true }));
    await sheetSettled(page);
    await expect(page.getByLabel("Paket adı", { exact: true })).toBeFocused();
  },
  close: closeSheet,
});

lockShots("paket-duzenle", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openLockedProducts(page);
    await activate(page.getByText(seedProduct.terms.name, { exact: true }));
    await sheetSettled(page);
    const versions = page.getByRole("region", { name: "Sürümler", exact: true });
    await expect(versions.getByText("v2", { exact: true })).toBeVisible();
    await expect(page.getByText(/Sentetik kişi/)).toBeVisible();
  },
  close: closeSheet,
});

lockShots("paket-taslak", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openLockedProducts(page, true);
    await activate(page.getByText(seedProduct.terms.name, { exact: true }));
    await sheetSettled(page);
    await expect(
      page.getByText("Yayınlanmamış taslak yüklendi. Satışta yayınlanan sürüm sürüyor.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByLabel("Geçerlilik (gün)", { exact: true })).toHaveValue("60");
  },
  close: closeSheet,
});

lockShots("paket-yayin-inceleme", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openLockedProducts(page);
    await activate(page.getByText(seedProduct.terms.name, { exact: true }));
    await sheetSettled(page);
    await page.getByLabel("Fiyat", { exact: true }).fill("1500");
    await activate(page.getByRole("button", { name: "Sürümü hazırla", exact: true }));
    await expect(page.getByText("v2 → v3", { exact: true })).toBeVisible();
  },
  close: closeSheet,
});
