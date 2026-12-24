import { expectCompletion } from "./completion.js";
import { activate, attemptOutsideDismissal } from "./device-input.js";
import { test, expect } from "./test.js";
import { mockEvents, openEvent, product, reviewEvent } from "./events-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
test("event list reads all dates and sends native search and status filters", async ({ page }) => {
  const state = await mockEvents(page);
  await expect(page.getByRole("row", { name: /Tango atölyesi/ })).toBeVisible();
  const table = page.getByRole("grid", { name: "Etkinlikler" });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Etkinlik",
    "Tarih",
    "Mekân",
    "Kayıt",
    "Ücret",
    "Durum",
  ]);
  await expect(table.getByRole("row", { name: /Tango atölyesi/ }).locator("td")).toHaveCount(6);
  await expect(page.getByRole("searchbox", { name: "Etkinlik ara", exact: true })).toBeEnabled();
  await expect(page.getByRole("radio", { name: "Yayında", exact: true })).toBeEnabled();
  expect(state.reads[0]).toMatchObject({
    include_summary: true,
    status: "all",
    interval: { starts_at: "0001-01-01T00:00:00Z", ends_at: "9999-12-31T23:59:59.999999Z" },
  });
  await expect(page.getByRole("button", { name: "Listeyi yeniden oku", exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Sonraki", exact: true })).toHaveCount(0);
  await expect(page.getByText("1 etkinlik", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Dönem", { exact: true })).toHaveCount(0);
  await activate(page.getByRole("radio", { name: "Yayında", exact: true }));
  await expect.poll(() => state.reads.at(-1)).toMatchObject({ status: "published" });
  await page.getByRole("searchbox", { name: "Etkinlik ara", exact: true }).fill("bulunmayan");
  await expect
    .poll(() => state.reads.at(-1))
    .toMatchObject({
      query: "bulunmayan",
      status: "published",
      interval: { starts_at: "0001-01-01T00:00:00Z", ends_at: "9999-12-31T23:59:59.999999Z" },
    });
  await expect(page.getByText("Bu kapsamda görünür etkinlik yok.", { exact: true })).toBeVisible();
  await expect(page.getByText("0 etkinlik", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
test("event edit requires review and confirms the exact draft without publishing or registering", async ({
  page,
}) => {
  const state = await mockEvents(page),
    dialog = await openEvent(page);
  await dialog.getByLabel("Başlık", { exact: true }).fill("Yeni atölye");
  await expect(dialog.getByRole("button", { name: "Taslak kaydet", exact: true })).toBeDisabled();
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expectCompletion(page, "Etkinlik güncellendi", dialog);
  expect(state.effects).toBe(1);
  expect(state.writes[0]).toMatchObject({ expected_version: 1, name: "Yeni atölye" });
  expect(state.events[0]!.state).toBe("draft");
  await expect(page.getByRole("heading", { name: "Yeni atölye", exact: true })).toBeVisible();
  await activate(page.getByRole("main").getByRole("link", { name: "Etkinlikler", exact: true }));
  await expect(page.getByRole("row", { name: /Yeni atölye/ })).toBeVisible();
});
test("invalid event capacity focuses the error summary and never reaches a writer", async ({
  page,
}) => {
  const state = await mockEvents(page),
    dialog = await openEvent(page);
  await dialog.getByLabel("En yüksek kontenjan", { exact: true }).fill("9");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expect(dialog.locator('[role="alert"][tabindex="-1"]')).toBeFocused();
  expect(state.writes).toHaveLength(0);
});
test("unknown event reply freezes the form and recovers the receipt with one writer", async ({
  page,
}) => {
  const state = await mockEvents(page, "unknown"),
    dialog = await openEvent(page);
  await dialog.getByLabel("Başlık", { exact: true }).fill("Kurtarılan atölye");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expect(dialog.getByText(/Sonuç bilinmiyor/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expectCompletion(page, "Etkinlik güncellendi", dialog);
  expect(state.writes).toHaveLength(1);
  expect(state.effects).toBe(1);
});
test("acknowledged event result failure only rereads the native result", async ({ page }) => {
  const state = await mockEvents(page, "result"),
    dialog = await openEvent(page);
  await dialog.getByLabel("Başlık", { exact: true }).fill("Okunan atölye");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expect(dialog.getByText(/güncel sonuç henüz okunamadı/)).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expectCompletion(page, "Etkinlik güncellendi", dialog);
  expect(state.writes).toHaveLength(1);
});
test("stale event preflight reloads the current version before a new reviewed write", async ({
  page,
}) => {
  const state = await mockEvents(page),
    dialog = await openEvent(page);
  state.events[0]!.version = 2;
  await dialog.getByLabel("Başlık", { exact: true }).fill("Yeni sürüm");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expect(
    dialog.getByText("Kaynak sürümü değişti. Güncel kaydı oku, şartları yeniden incele.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(dialog.getByRole("button", { name: "Güncel verileri yükle", exact: true }));
  await dialog.getByLabel("Başlık", { exact: true }).fill("Güncel sürüm");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expectCompletion(page, "Etkinlik güncellendi", dialog);
  expect(state.writes[0]!.expected_version).toBe(2);
});
test("forbidden event directory stays unread and does not claim an empty program", async ({
  page,
}) => {
  await mockEvents(page, "denied");
  await expect(
    page.getByText("Etkinlik kaynağı okunamadı. Güncel yetkili kaynağı yeniden oku.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("Bu kapsamda görünür etkinlik yok.", { exact: true })).toHaveCount(0);
});
test("Starter event plan denial disables creation on the direct directory route", async ({
  page,
}) => {
  const state = await mockEvents(page, "starter");
  await expect(page.getByRole("button", { name: "Etkinlik ekle", exact: true })).toBeDisabled();
  await expect(page.getByText(/Etkinlik kaynağı okunamadı/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
test("new package practice draft uses an external unlimited venue and never consumes a lesson right", async ({
  page,
}) => {
  const state = await mockEvents(page, "empty");
  const source = { scope: "center", center_id: I.center, key: "practice", version: 2 };
  const defaults = {
    capacity: { kind: "unlimited" },
    terms: {
      fee_minor: "0",
      currency: "TRY",
      full_payment_required: false,
      package_usage: "eligibility_only",
      allowed_product_version_ids: [product.version_id],
      cancellation: { before_cutoff: "release", after_cutoff: "consume", no_show: "consume" },
      refund: { method: "none" },
    },
  };
  await page.route("**/functions/v1/backend-v1/settings_catalog_get_v1", (route) => {
    const request = route.request().postDataJSON();
    if (request.scope !== "center") return route.fallback();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center });
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          scope: "center",
          catalog_version: 24,
          fields: [],
          defaults: {},
          brand_packages: [],
          limitations: [],
          preparation_templates: {
            availability: [],
            packages: [],
            package_currency_suggestion: "TRY",
            events: [{ source, template: { key: "practice", name: "Paketli Pratik", defaults } }],
          },
        },
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/settings_preparation_resolve_v1", (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      source,
      kind: "event",
    });
    return route.fulfill({
      json: { ok: true, trace_id: I.role, data: { source, kind: "event", defaults } },
    });
  });
  await page.setViewportSize({ width: 320, height: 750 });
  await activate(page.getByRole("button", { name: "Etkinlik ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Hazırlık şablonu" })
    .selectOption({ label: "Paketli Pratik · Merkez" });
  await activate(dialog.getByRole("button", { name: "Taslağa uygula", exact: true }));
  expect(state.writes).toHaveLength(0);
  await dialog.getByLabel("Başlık", { exact: true }).fill("Pratik gecesi");
  await expect(dialog.getByRole("radio", { name: "Paketli Pratik", exact: true })).toBeChecked();
  await dialog.getByLabel("Başlangıç tarihi ve saati", { exact: true }).fill("2026-11-20T20:00");
  await dialog.getByLabel("Bitiş tarihi ve saati", { exact: true }).fill("2026-11-20T23:00");
  await activate(dialog.getByRole("radio", { name: "Dış mekân", exact: true }));
  await dialog.getByLabel("Mekân adı", { exact: true }).fill("Açık alan");
  await dialog.getByLabel("Adres", { exact: true }).fill("Açık adres");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expectCompletion(page, "Taslak kaydedildi", dialog);
  expect(state.writes[0]).toMatchObject({
    ...defaults,
    discipline_ids: [],
  });
  expect(state.effects).toBe(1);
});

test("event directory uses server filters and independent summaries while resetting every cursor", async ({
  page,
}) => {
  const state = await mockEvents(page, "directory");
  await expect(page.getByRole("row", { name: /Tango 0 Atölye/ })).toBeVisible();
  const metric = (label: string) =>
    page
      .locator('[data-slot="card"]')
      .filter({ has: page.locator('[data-slot="card-description"]', { hasText: label }) })
      .first()
      .locator('[data-slot="card-title"]');
  await expect(metric("Yayında")).toHaveText("11");
  await expect(metric("Taslak")).toHaveText("10");
  await expect(metric("Kayıtlı üye")).toHaveText("22");
  await expect(metric("Bekleyen ödeme")).toContainText("900,00");
  await expect(metric("Bekleyen ödeme")).toContainText("200,00");
  await expect(page.getByRole("row", { name: /Tango 0 Atölye/ })).toContainText("2 / 16");
  await activate(page.getByRole("button", { name: "Sonraki", exact: true }));
  await expect(page.getByRole("row", { name: /Tango 20 Atölye/ })).toBeVisible();
  expect(state.reads.at(-1)!.page).toMatchObject({ cursor: "directory-next" });
  await expect(page.getByRole("button", { name: "Sonraki", exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Önceki", exact: true }));
  await expect(page.getByRole("row", { name: /Tango 0 Atölye/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Önceki", exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Sonraki", exact: true }));
  await expect(page.getByRole("row", { name: /Tango 20 Atölye/ })).toBeVisible();
  await expect(metric("Yayında")).toHaveText("11");
  await activate(page.getByRole("radio", { name: "Yayında", exact: true }));
  await expect.poll(() => state.reads.at(-1)!.status).toBe("published");
  expect(state.reads.at(-1)!.page).not.toHaveProperty("cursor");
  await expect(metric("Taslak")).toHaveText("10");
  await page.getByRole("searchbox", { name: "Etkinlik ara", exact: true }).fill(" Tango 20 ");
  await expect.poll(() => state.reads.at(-1)!.query).toBe("Tango 20");
  await expect(page.getByRole("row", { name: /Tango 20 Atölye/ })).toBeVisible();
  await expect(page.getByText("1 etkinlik", { exact: true })).toBeVisible();
  await expect(metric("Yayında")).toHaveText("11");
  await expect(metric("Taslak")).toHaveText("10");
  expect(state.reads.at(-1)!.page).not.toHaveProperty("cursor");
  await page.getByRole("searchbox", { name: "Etkinlik ara", exact: true }).fill("   ");
  await expect(page.getByRole("row", { name: /Tango 0 Atölye/ })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Etkinlik ara", exact: true })).toHaveValue(
    "   ",
  );
  expect(state.reads.filter((r) => r.query === undefined).at(-1)!).toMatchObject({
    status: "published",
  });
  expect(state.writes).toHaveLength(0);
});
test("event directory never presents missing payment sources as zero debt", async ({ page }) => {
  await mockEvents(page, "directory", { missingPayments: true });
  await expect(page.getByText("Ödeme kaynağı eksik", { exact: true })).toBeVisible();
  await expect(
    page.getByText("1 kaydın ödeme kaynağı eksik; bakiyesi sıfır sayılmadı.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Bekleyen borç yok", { exact: true })).toHaveCount(0);
});
test("limited event reader retains native filters without requesting manager summaries", async ({
  page,
}) => {
  const state = await mockEvents(page, "directory", { limited: true });
  await expect(
    page.getByText("Merkez özeti bu yetki kapsamında okunamıyor.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /Tango 0 Atölye/ })).toBeVisible();
  expect(state.reads[0]).not.toHaveProperty("include_summary");
  await expect(page.getByRole("row", { name: /Tango 0 Atölye/ })).toContainText("— / 16");
  await activate(page.getByRole("radio", { name: "Yayında", exact: true }));
  await expect.poll(() => state.reads.at(-1)!.status).toBe("published");
  expect(state.reads.at(-1)!).not.toHaveProperty("include_summary");
});

test("staff with event management save a draft without terms and leave the decision to the manager", async ({
  page,
}) => {
  const state = await mockEvents(page, "normal", { staff: ["schedule.read", "event.manage"] });
  const dialog = await openEvent(page);
  await expect(
    dialog.getByText(
      "Ücreti, iptal koşullarını ve görev ücretlerini yönetici belirler. Etkinlik, yönetici koşulları kaydedince yayımlanabilir.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(dialog.locator("#event-fee")).toHaveCount(0);
  await expect(dialog.locator("#event-currency")).toHaveCount(0);
  await dialog.getByLabel("Başlık", { exact: true }).fill("Personel taslağı");
  await reviewEvent(page);
  await activate(dialog.getByRole("button", { name: "Taslak kaydet", exact: true }));
  await expectCompletion(page, "Etkinlik güncellendi", dialog);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).not.toHaveProperty("terms");
  for (const row of state.writes[0]!.assignments) {
    expect(row).not.toHaveProperty("fee_minor");
    expect(row).not.toHaveProperty("currency");
  }
  await expect(
    page.getByText("Koşulları yönetici belirleyecek", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Yayınla", exact: true })).toHaveCount(0);
});

test("a manager opens a pending draft with blank terms and cannot publish it yet", async ({
  page,
}) => {
  const state = await mockEvents(page);
  Object.assign(state.events[0]!, {
    terms_pending: true,
    terms: { ...state.events[0]!.terms, fee_minor: "0" },
    assignment_terms: undefined,
  });
  await page.reload();
  await expect(page.getByRole("row", { name: /Tango atölyesi/ })).toContainText(
    "Koşulları yönetici belirleyecek",
  );
  await activate(page.getByRole("row", { name: /Tango atölyesi/ }));
  await expect(page.getByRole("button", { name: "Yayınla", exact: true })).toBeDisabled();
  await activate(page.getByRole("button", { name: "Düzenle", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#event-fee")).toHaveValue("");
  expect(state.writes).toHaveLength(0);
});
