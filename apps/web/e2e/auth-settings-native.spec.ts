import { expectCompletion } from "./completion.js";
import { authBuildAsset } from "./static-assets.js";
import type { Locator } from "@playwright/test";
import { activate, hasTouchInput, submitWithDevice } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import { mockSettingsCompletion } from "./settings-native-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { uid, requestsFor } from "./pro-completion-fixture.js";
import {
  closeWorkspaceNavigation,
  openWorkspaceNavigation,
  openWorkspaceSearch,
  origin,
} from "./auth-fixture.js";
import common from "../src/locales/tr/common.json" with { type: "json" };
async function confirm(page: import("@playwright/test").Page) {
  const dialog = page.getByRole("dialog");
  await activate(
    dialog.getByRole("checkbox", {
      name: "Kapsamı ve güncel etkileri okudum, bu değişikliği onaylıyorum.",
      exact: true,
    }),
    "Space",
  );
  await activate(
    dialog.getByRole("button", { name: "Onaylanan değişiklikleri uygula", exact: true }),
  );
  return dialog;
}
/** Rol kutuları roller okunana kadar kapalıdır; tuş vuruşu açılmasını kendisi beklemez. */
async function toggleRole(editor: Locator, name: string) {
  const role = editor.getByRole("checkbox", { name, exact: true });
  await expect(role).toBeEnabled();
  await activate(role, "Space");
}

test("a pending subscription owner can reach the first payment form through the Plan link", async ({
  page,
}) => {
  const fixture = await mockSettingsCompletion(page, {
    bootstrapBilling: "owner",
    startUrl: `${origin}/account?org=${I.org}&center=${I.center}`,
  });
  await activate(page.getByRole("link", { name: common.settings.tabs.plan, exact: true }), "Enter");
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/settings?section=plan`);
  const plan = page.getByRole("tabpanel", { name: common.settings.tabs.plan, exact: true });
  await expect(plan.getByText(/Ödeme bekliyor/)).toBeVisible();
  await expect(plan.getByRole("button", { name: common.settings.changePlan })).toBeDisabled();
  await activate(
    plan.getByRole("button", { name: common.settings.reportPayment, exact: true }),
    "Enter",
  );
  await expect(
    page.getByRole("dialog", { name: common.settings.paymentEditor.title }),
  ).toBeVisible();
  await activate(
    page
      .getByRole("dialog", { name: common.settings.paymentEditor.title })
      .getByRole("button", { name: common.settings.discard, exact: true }),
  );
  await expect(
    page.getByRole("dialog", { name: common.settings.paymentEditor.title }),
  ).toBeHidden();
  expect(fixture.writes).toEqual([]);
});

test("a pending organization's member gets no billing link or payment action", async ({ page }) => {
  const fixture = await mockSettingsCompletion(page, {
    bootstrapBilling: "member",
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=plan`,
  });
  await expect(
    page.getByRole("alert").filter({ hasText: common.settings.subscriptionReadError }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: common.settings.tabs.plan, exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: common.settings.reportPayment, exact: true }),
  ).toBeDisabled();
  expect(fixture.writes).toEqual([]);
});
test("command palette opens a settings section in the current managed center", async ({ page }) => {
  const fixture = await mockSettingsCompletion(page);
  await openWorkspaceSearch(page);
  const dialog = page.getByRole("dialog", { name: "Sayfalarda ara", exact: true });
  const search = dialog.getByPlaceholder("Sayfa adı ara…");
  await expect(search).toBeFocused();
  await search.fill("Politikalar");
  if (hasTouchInput(page)) {
    await activate(page.getByRole("menuitem", { name: "Politikalar", exact: true }));
  } else {
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  }
  await expect(page).toHaveURL(
    new RegExp(`/o/${I.org}/c/${I.center}/settings\\?section=politika$`),
  );
  await expect(page.getByRole("tab", { name: "Politikalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.reload();
  await expect(page.getByRole("tab", { name: "Politikalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(fixture.writes).toEqual([]);
});

test("public settings explicitly bind the selected form and published consent source with native versioned readback", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Yayın", exact: true }));
  await activate(page.getByRole("button", { name: "Yayın ayarlarını düzenle", exact: true }));
  const editor = page.getByRole("dialog");
  await activate(
    editor.getByRole("checkbox", { name: "Public profili göster", exact: true }),
    "Space",
  );
  await editor
    .getByRole("combobox", { name: "Etkin web formu", exact: true })
    .selectOption(uid(105));
  await expect(
    editor.getByRole("button", { name: "Yayın önizlemesine geç", exact: true }),
  ).toBeDisabled();
  await editor
    .getByRole("textbox", { name: "Yayımlanmış belge kodu", exact: true })
    .fill("document.synthetic");
  await activate(editor.getByRole("button", { name: "Belge sürümlerini oku", exact: true }));
  await editor
    .getByRole("combobox", { name: "Yayımlanmış metin", exact: true })
    .selectOption(uid(106));
  await editor.getByRole("textbox", { name: "Onay amacı", exact: true }).fill("application");
  await activate(editor.getByRole("button", { name: "Onay kaynağını ekle", exact: true }));
  await activate(editor.getByRole("button", { name: "Yayın önizlemesine geç", exact: true }));
  const review = await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]!.r).toMatchObject({
    scope: "center",
    expected_version: 1,
    patch: {
      public_profile_enabled: true,
      public_application_form: {
        form_id: uid(105),
        consents: [
          {
            purpose: "application",
            version: "approved-1",
            required: true,
            content_template_id: uid(106),
          },
        ],
      },
    },
  });
  await expect(
    page.getByRole("switch", { name: "Ziyaretçi profili görünür", exact: true }),
  ).toBeChecked();
});
test("publication settings share the scoped visitor route and preview live closed and open states", async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === "webkit") {
    await page.addInitScript(() => {
      let copied = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copied = text;
          },
          readText: async () => copied,
        },
      });
    });
  } else {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  }
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Yayın", exact: true }));
  const centerUrl = `${origin}/public/${I.org}/calendar?center_id=${I.center}`;
  const address = page.getByRole("textbox", { name: "Sayfa adresi", exact: true });
  await expect(address).toHaveValue(centerUrl);
  await expect(address).toHaveAttribute("readonly", "");
  await activate(page.getByRole("button", { name: "Bağlantıyı kopyala", exact: true }));
  await expect(
    page.getByRole("status").filter({ hasText: "Yayın bağlantısı kopyalandı." }),
  ).toBeVisible();
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(centerUrl);

  let available = false;
  await page.route("**/api/public/calendar", (route) => {
    const request = route.request();
    expect(request.headers()).not.toHaveProperty("authorization");
    expect(request.headers()).not.toHaveProperty("apikey");
    expect(request.postDataJSON()).toMatchObject({ slug: I.org, center_id: I.center });
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [],
          as_of: "2026-11-16T12:00:00Z",
          next_cursor: null,
          publication_state: available ? "available" : "unavailable",
          application: { state: "closed", form: null },
        },
      },
    });
  });
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  await activate(page.getByRole("button", { name: "Sayfayı önizle", exact: true }));
  await expect(page).toHaveURL(centerUrl);
  await expect(
    page.getByRole("heading", { name: "Bu sayfa şu an yayında değil", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
  available = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ders programı", exact: true })).toBeVisible();
  await expect(
    page.getByText("Bu aralıkta yayınlanan bir içerik yok.", { exact: true }),
  ).toBeVisible();
  expect(f.writes).toHaveLength(0);
});
test("organization publication address uses versioned settings and closes old addresses and visitor access", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  f.state.values.organization!.public_page = { slug: "ilk-adres", enabled: true };
  const publicReads: string[] = [];
  const publicationReadRequests: Record<string, unknown>[] = [];
  await page.route("**/api/public/calendar", (route) => {
    const request = route.request();
    expect(request.headers()).not.toHaveProperty("authorization");
    const { slug } = request.postDataJSON() as { slug: string };
    publicReads.push(slug);
    publicationReadRequests.push(request.postDataJSON() as Record<string, unknown>);
    const current = f.state.values.organization!.public_page as { slug: string; enabled: boolean };
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [],
          as_of: "2026-11-16T12:00:00Z",
          next_cursor: null,
          publication_state: current.slug === slug && current.enabled ? "available" : "unavailable",
          application: { state: "closed", form: null },
        },
      },
    });
  });
  await activate(page.getByRole("tab", { name: "Yayın", exact: true }));
  const scope = page.getByRole("combobox", { name: "Ayar kapsamı", exact: true });
  const address = page.getByRole("textbox", { name: "Sayfa adresi", exact: true });
  await expect(address).toHaveValue(`${origin}/public/ilk-adres/calendar?center_id=${I.center}`);
  await scope.selectOption("organization");
  await activate(page.getByRole("button", { name: "Yayın ayarlarını düzenle", exact: true }));
  const editor = page.getByRole("dialog");
  const slug = editor.getByLabel("Yayın adresi kısa adı", { exact: true });
  const reviewButton = editor.getByRole("button", { name: "Yayın önizlemesine geç", exact: true });
  await slug.fill("Geçersiz Adres");
  await activate(reviewButton);
  await expect(slug).toBeFocused();
  await expect(slug).toHaveAttribute("aria-invalid", "true");
  expect(f.writes).toHaveLength(0);
  await slug.fill("yeni-adres");
  await activate(reviewButton);
  const review = await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[0]?.r).toMatchObject({
    scope: "organization",
    expected_version: 1,
    patch: { public_page: { slug: "yeni-adres", enabled: true } },
  });
  expect(publicReads).toEqual(expect.arrayContaining(["ilk-adres", "yeni-adres"]));
  expect(publicationReadRequests).toHaveLength(2);
  for (const request of publicationReadRequests) {
    expect(request).toMatchObject({ mode: "context", page: {} });
    expect(request).not.toHaveProperty("interval");
    expect(request).not.toHaveProperty("include_disciplines");
  }
  await expect(address).toHaveValue(`${origin}/public/yeni-adres/calendar`);
  await activate(page.getByRole("button", { name: "Yayın ayarlarını düzenle", exact: true }));
  await activate(
    editor.getByRole("checkbox", { name: "Ziyaretçi sayfasını yayına aç", exact: true }),
    "Space",
  );
  await activate(reviewButton);
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[1]?.r).toMatchObject({
    scope: "organization",
    expected_version: 2,
    patch: { public_page: { slug: "yeni-adres", enabled: false } },
  });
  await expect(
    page.getByRole("switch", { name: "Ziyaretçi sayfası yayında", exact: true }),
  ).not.toBeChecked();
  await activate(page.getByRole("button", { name: "Sayfayı önizle", exact: true }));
  await expect(page).toHaveURL(`${origin}/public/yeni-adres/calendar`);
  await expect(
    page.getByRole("heading", { name: "Bu sayfa şu an yayında değil", exact: true }),
  ).toBeVisible();
});
test("policy editing publishes a native protected change after review and keeps source scope and local instant", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  await page
    .getByRole("combobox", { name: "Ayar kapsamı", exact: true })
    .selectOption("organization");
  await activate(page.getByRole("tab", { name: "Politikalar", exact: true }));
  await activate(page.getByRole("button", { name: "Düzenle", exact: true }));
  const editor = page.getByRole("dialog");
  await editor.getByRole("spinbutton", { name: "Kapanış (dakika önce)", exact: true }).fill("120");
  await editor.locator('input[type="datetime-local"]').fill("2098-12-01T15:00");
  await editor
    .getByRole("textbox", { name: "Değişiklik gerekçesi", exact: true })
    .fill("Sentetik politika değişikliği");
  await activate(editor.getByRole("button", { name: "Yayın önizlemesine geç", exact: true }));
  const review = await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  const write = f.writes.find((row) => row.op === "policy_publish_v1")!.r;
  expect(write).toMatchObject({
    value: { kind: "window", closes_minutes_before: 120 },
    effective_at: "2098-12-01T12:00:00Z",
    mandatory: false,
    accepted_reservation_ids: [],
  });
  expect(write).not.toHaveProperty("center_id");
});
test("program duration changes only the reviewed center setting and survives a fresh read", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  const form = page.getByRole("form", { name: "Stüdyo bilgileri", exact: true });
  const duration = form.getByRole("spinbutton", { name: "Varsayılan program süresi (dakika)" });
  await expect(duration).toHaveValue("60");
  await duration.fill("75");
  await submitWithDevice(
    page.locator(`button[type="submit"][form="${await form.getAttribute("id")}"]`),
    duration,
  );
  expect(f.writes).toHaveLength(0);
  const review = await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({
    op: "settings_update_v1",
    r: { scope: "center", org_id: I.org, center_id: I.center, expected_version: 1 },
  });
  expect(f.writes[0]?.r.patch).toEqual({ program_duration_minutes: 75 });
  await page.reload();
  await expect(duration).toHaveValue("75");
  await page
    .getByRole("combobox", { name: "Ayar kapsamı", exact: true })
    .selectOption("organization");
  await expect(duration).toHaveValue("45");
});
test("V07.1 reviews organization billing fields and reloads the saved values without a center write", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await mockSettingsCompletion(page);
  const scope = page.getByRole("combobox", { name: "Ayar kapsamı", exact: true });
  await scope.selectOption("organization");
  const plan = page.getByRole("tab", { name: "Plan", exact: true });
  await activate(plan);
  await expect(plan).toHaveAttribute("aria-selected", "true");
  await expect(plan).toBeInViewport();
  const form = page.getByRole("form", { name: "Fatura bilgileri", exact: true });
  const name = form.getByRole("textbox", { name: "Fatura unvanı" });
  const address = form.getByRole("textbox", { name: "Fatura adresi" });
  const email = form.getByRole("textbox", { name: "Fatura e-postası" });
  await expect(name).toHaveValue("Sentetik kuruluş");
  await name.fill("Örnek Atölye");
  await address.fill("Örnek Sokak\nAnkara");
  await email.clear();
  await submitWithDevice(
    page.locator(`button[type="submit"][form="${await form.getAttribute("id")}"]`),
    name,
  );
  await expect(page.getByRole("dialog")).toContainText("Örnek Atölye");
  expect(f.writes).toHaveLength(0);
  const review = await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({
    op: "settings_update_v1",
    r: { scope: "organization", org_id: I.org, expected_version: 1 },
  });
  expect(f.writes[0]?.r).not.toHaveProperty("center_id");
  expect(f.writes[0]?.r.patch).toEqual({
    billing_name: "Örnek Atölye",
    billing_address: "Örnek Sokak\nAnkara",
    billing_email: null,
  });
  await page.reload();
  await scope.selectOption("organization");
  await expect(name).toHaveValue("Örnek Atölye");
  await expect(address).toHaveValue("Örnek Sokak\nAnkara");
  await expect(email).toHaveValue("");
  await scope.selectOption("center");
  await expect(form).toHaveCount(0);
});
test("E42 saves an automation preparation and restores the organization source with live scope", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Şablonlar", exact: true }));
  const form = page.getByRole("form", { name: "Otomasyon hazırlık şablonları", exact: true });
  await form.getByLabel("Şablon adı", { exact: true }).fill("Paket takibi");
  await form
    .getByLabel(common.automation.columns.when, { exact: true })
    .selectOption("entitlement_expiring");
  await expect(
    form.getByRole("option", { name: common.automation.triggers.pending_request, exact: true }),
  ).toHaveCount(0);
  await form.getByLabel(common.automation.offsetDays, { exact: true }).fill("0");
  await form
    .getByLabel(common.automation.columns.action, { exact: true })
    .selectOption("create_followup");
  await form.getByLabel("Takip görevi metni", { exact: true }).fill("Paket yenilemesini görüş");
  await activate(form.getByRole("button", { name: "Şablonu incele", exact: true }));
  const review = page.getByRole("dialog");
  expect(f.writes).toHaveLength(0);
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[0]?.r.patch).toEqual({
    automation_templates: [
      {
        key: expect.stringMatching(/^template-/),
        name: "Paket takibi",
        defaults: {
          trigger: { kind: "entitlement_expiring", offset_days: 0 },
          action: {
            kind: "create_followup",
            channel: "in_app",
            template_key: "Paket yenilemesini görüş",
          },
        },
      },
    ],
  });
  await expect(form.getByRole("option", { name: "Paket takibi", exact: true })).toHaveCount(1);
  await activate(form.getByRole("button", { name: "Organizasyon kaynağını kullan", exact: true }));
  await expect(
    review.getByText(common.settings.preparation.inheritReview, { exact: true }),
  ).toBeVisible();
  expect(f.writes).toHaveLength(1);
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[1]).toMatchObject({
    op: "settings_update_v1",
    r: {
      scope: "center",
      center_id: I.center,
      expected_version: 2,
      patch: {},
      inherit_fields: ["automation_templates"],
    },
  });
  await expect(form.getByRole("option", { name: "Organizasyon takibi", exact: true })).toHaveCount(
    1,
  );
  await expect(form.getByRole("option", { name: "Paket takibi", exact: true })).toHaveCount(0);
  expect(f.writes.map(({ op }) => op)).toEqual(["settings_update_v1", "settings_update_v1"]);
});

test("E42 edits event capacity, payment and cancellation defaults without creating an event", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Şablonlar", exact: true }));
  const form = page.getByRole("form", { name: "Etkinlik hazırlık şablonları", exact: true });
  await form.getByLabel("Şablon adı", { exact: true }).fill("Atölye koşulları");
  await form.getByLabel(common.events.editor.nominal, { exact: true }).fill("8");
  await form.getByLabel(common.events.editor.maximum, { exact: true }).fill("12");
  await form.getByLabel(common.events.editor.fee, { exact: true }).fill("15000");
  await form.getByLabel(common.events.editor.currency, { exact: true }).fill("TRY");
  await activate(form.getByLabel(common.events.editor.fullPayment, { exact: true }), "Space");
  await form.getByLabel(common.events.editor.cutoff, { exact: true }).fill("120");
  await form.getByLabel("Sınırdan önce", { exact: true }).selectOption("release");
  await form.getByLabel("Sınırdan sonra", { exact: true }).selectOption("consume");
  await form.getByLabel("Gelmediğinde", { exact: true }).selectOption("consume");
  await form.getByLabel("İade yöntemi", { exact: true }).selectOption("none");
  await activate(form.getByRole("button", { name: "Şablonu incele", exact: true }));
  expect(f.writes).toHaveLength(0);
  const review = page.getByRole("dialog");
  await expect(review.getByText(/Atölye koşulları.*15000 TRY/)).toBeVisible();
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({
    op: "settings_update_v1",
    r: { scope: "center", center_id: I.center, expected_version: 1 },
  });
  expect(f.writes[0]?.r.patch).toEqual({
    event_templates: [
      {
        key: expect.stringMatching(/^template-/),
        name: "Atölye koşulları",
        defaults: {
          capacity: { nominal: 8, maximum: 12 },
          terms: {
            fee_minor: "15000",
            currency: "TRY",
            full_payment_required: true,
            allowed_product_version_ids: [],
            cancellation: {
              cutoff_minutes: 120,
              before_cutoff: "release",
              after_cutoff: "consume",
              no_show: "consume",
            },
            refund: { method: "none" },
          },
        },
      },
    ],
  });
  await form
    .getByLabel("Hazırlık şablonu", { exact: true })
    .selectOption({ label: "Atölye koşulları" });
  await expect(form.getByLabel(common.events.editor.maximum, { exact: true })).toHaveValue("12");
});

test("E42 saves a weekly program template with exact clock and category capacity", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Şablonlar", exact: true }));
  const form = page.getByRole("form", { name: "Program hazırlık şablonları", exact: true });
  await form.getByLabel("Şablon adı", { exact: true }).fill("Hafta sonu");
  await activate(form.getByRole("button", { name: "Cmt", exact: true }), "Space");
  await activate(form.getByRole("button", { name: "Paz", exact: true }), "Space");
  await form.getByLabel("Başlangıç", { exact: true }).fill("10:20:30");
  await form.getByLabel("Süre (dakika)", { exact: true }).fill("75");
  await form.getByLabel(common.schedule.capacity, { exact: true }).fill("10");
  await form.getByLabel("Erkek kontenjanı", { exact: true }).fill("4");
  await form.getByLabel("Kadın kontenjanı", { exact: true }).fill("6");
  await activate(form.getByRole("button", { name: "Şablonu incele", exact: true }));
  expect(f.writes).toHaveLength(0);
  const review = page.getByRole("dialog");
  await expect(review.getByText(/Cmt, Paz · 10:20:30 · 75 dk/)).toBeVisible();
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[0]?.r).toMatchObject({
    scope: "center",
    center_id: I.center,
    expected_version: 1,
  });
  expect(f.writes[0]?.r.patch).toEqual({
    program_templates: [
      {
        key: expect.stringMatching(/^template-/),
        name: "Hafta sonu",
        defaults: {
          weekdays: [6, 7],
          local_start: "10:20:30",
          duration_minutes: 75,
          capacity: { total: 10, categories: { male: 4, female: 6 } },
        },
      },
    ],
  });
  await form.getByLabel("Hazırlık şablonu", { exact: true }).selectOption({ label: "Hafta sonu" });
  await expect(form.getByLabel("Kadın kontenjanı", { exact: true })).toHaveValue("6");
});

test("E42 manages a center payment template and an organization CRM template with separate review", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Şablonlar", exact: true }));
  const collection = page.getByRole("form", { name: "Tahsilat hazırlık şablonları", exact: true });
  await collection.getByLabel("Hazırlık şablonu", { exact: true }).selectOption("cash");
  await collection.getByLabel("Ödeme yöntemi", { exact: true }).selectOption("bank_transfer");
  await activate(collection.getByRole("button", { name: "Şablonu incele", exact: true }));
  const review = page.getByRole("dialog");
  await expect(
    review.getByText("Yerel nakit · TRY · Nakit → Yerel nakit · TRY · Havale", { exact: true }),
  ).toBeVisible();
  expect(f.writes).toHaveLength(0);
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[0]?.r).toMatchObject({
    scope: "center",
    center_id: I.center,
    expected_version: 1,
  });
  expect(f.writes[0]?.r.patch).toEqual({
    collection_templates: [
      {
        key: "cash",
        name: "Yerel nakit",
        defaults: { currency: "TRY", payment_method: "bank_transfer" },
      },
    ],
  });
  await collection.getByLabel("Hazırlık şablonu").selectOption("cash");
  await expect(collection.getByLabel("Ödeme yöntemi")).toHaveValue("bank_transfer");
  await activate(collection.getByRole("button", { name: "Kaldırmayı incele", exact: true }));
  expect(f.writes).toHaveLength(1);
  await activate(review.getByRole("button", { name: "Vazgeç", exact: true }));
  await page
    .getByRole("combobox", { name: "Ayar kapsamı", exact: true })
    .selectOption("organization");
  const crm = page.getByRole("form", { name: "Aday hazırlık şablonları", exact: true });
  await crm.getByLabel("Şablon adı", { exact: true }).fill("Telefon başvurusu");
  await crm.getByLabel(common.leads.source, { exact: true }).fill("phone");
  await crm.getByLabel(common.leads.interest, { exact: true }).fill("Tango");
  await activate(crm.getByRole("button", { name: "Şablonu incele", exact: true }));
  expect(f.writes).toHaveLength(1);
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[1]?.r).toMatchObject({
    scope: "organization",
    expected_version: 1,
    patch: {
      crm_templates: [
        {
          key: expect.stringMatching(/^template-/),
          name: "Telefon başvurusu",
          defaults: { source: "phone", interest: "Tango" },
        },
      ],
    },
  });
  expect(f.writes[1]?.r).not.toHaveProperty("center_id");
  await expect(crm.getByRole("option", { name: "Telefon başvurusu", exact: true })).toHaveCount(1);
  await crm
    .getByLabel("Hazırlık şablonu", { exact: true })
    .selectOption({ label: "Telefon başvurusu" });
  await activate(crm.getByRole("button", { name: "Kaldırmayı incele", exact: true }));
  expect(f.writes).toHaveLength(2);
  await confirm(page);
  await expectCompletion(page, common.settings.completed.changes, review);
  expect(f.writes[2]?.r).toMatchObject({
    scope: "organization",
    expected_version: 2,
    patch: { crm_templates: [] },
  });
  await expect(crm.getByRole("option", { name: "Telefon başvurusu", exact: true })).toHaveCount(0);
});

test("downgrade preserves the selected scope and period, then a stale Pro editor cannot publish after the native transition", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const f = await mockSettingsCompletion(page);
  await page
    .getByRole("combobox", { name: "Ayar kapsamı", exact: true })
    .selectOption("organization");
  await activate(page.getByRole("tab", { name: "Plan", exact: true }));
  await activate(page.getByRole("button", { name: "Planı değiştir", exact: true }));
  const editor = page.getByRole("dialog", { name: "Planı daralt", exact: true });
  await activate(editor.getByRole("radio", { name: /^Starter/ }), "Space");
  await editor
    .getByRole("combobox", { name: "Korunacak merkez", exact: true })
    .selectOption(I.center);
  await editor.getByRole("combobox", { name: "Salon", exact: true }).selectOption(I.room);
  await editor.getByRole("combobox", { name: "Disiplin", exact: true }).selectOption(I.discipline);
  await editor.getByRole("combobox", { name: "Eğitmen", exact: true }).selectOption(I.instructor);
  await expect(
    editor.getByRole("checkbox", { name: "Sentetik öğrenci", exact: true }),
  ).not.toBeChecked();
  await activate(editor.getByRole("button", { name: "Teklifi incele", exact: true }));
  const review = page.getByRole("dialog");
  await expect(review.getByText("Geçerlilik tarihi", { exact: true })).toBeVisible();
  await expect(review.getByText("1.01.2099 03:00", { exact: true })).toBeVisible();
  await expect(
    review.getByText(
      "Salon: Ana salon · Disiplin: Tango · Eğitmen: Sentetik personel · 0 öğrenci",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await confirm(page);
  await expect
    .poll(() => f.writes.some((row) => row.op === "subscription_downgrade_request_v1"))
    .toBe(true);
  await expectCompletion(page, common.settings.completed.downgrade, review);
  const write = f.writes.find((row) => row.op === "subscription_downgrade_request_v1")!.r;
  expect(write).toMatchObject({
    target_plan_id: uid(101),
    expected_version: 2,
    kept_center_id: I.center,
    kept_scope: {
      room_id: I.room,
      discipline_id: I.discipline,
      instructor_id: I.instructor,
      student_person_ids: [],
    },
  });
  expect(f.state.pending).toBe(true);
  const base = `${origin}/o/${I.org}/c/${I.center}`;
  await expect(page.getByText("Pro", { exact: true }).first()).toBeVisible();
  await page.goto(`${base}/studio`);
  await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
  await activate(page.getByRole("button", { name: /Sentetik personel/ }));
  const staleEditor = page.getByRole("dialog");
  await staleEditor.getByLabel("Tutar (en küçük para birimi)", { exact: true }).fill("25000");
  await staleEditor.locator("#agreement-from").fill("2099-01-01T12:00");
  await staleEditor.locator("#agreement-until").fill("2100-01-01T12:00");
  await staleEditor.locator("#agreement-reason").fill("Sentetik eski Pro sekmesi");
  await activate(staleEditor.getByRole("checkbox"), "Space");
  // A native period transition is authoritative even in an already-open editor.
  // Backend period/limit behavior is accepted separately in native CI.
  f.state.transitioned = true;
  let rejected = 0;
  await page.route("**/functions/v1/backend-v1/instructor_agreement_publish_v1", async (route) => {
    rejected++;
    expect(f.state.transitioned).toBe(true);
    return route.fulfill({
      json: {
        ok: false,
        error: { code: "PLAN_FEATURE_UNAVAILABLE", retryable: false, trace_id: I.role },
      },
    });
  });
  await activate(staleEditor.getByRole("button", { name: "Yeni sürümü yayınla", exact: true }));
  await expect(staleEditor.getByRole("status")).toContainText(common.studio.agreementRejected);
  expect(rejected).toBe(1);
  expect(f.studio.agreements).toHaveLength(1);
  expect(f.studio.effects).not.toContain("instructor_agreement_publish_v1");
  await activate(staleEditor.getByRole("button", { name: "Vazgeç", exact: true }));
  await page.goto(`${base}/settings`);
  await page
    .getByRole("combobox", { name: "Ayar kapsamı", exact: true })
    .selectOption("organization");
  await activate(page.getByRole("tab", { name: "Plan", exact: true }));
  await expect(page.getByText("Starter", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Planı değiştir", exact: true })).toBeDisabled();
});
for (const target of [
  { name: "Pro", id: uid(140) },
  { name: "Starter", id: uid(101) },
] as const) {
  test(`Business downgrade review names the kept center and submits the selected ${target.name} scope`, async ({
    page,
  }) => {
    const f = await mockSettingsCompletion(page, { billingOwner: true, businessDowngrade: true });
    await page
      .getByRole("combobox", { name: "Ayar kapsamı", exact: true })
      .selectOption("organization");
    await activate(page.getByRole("tab", { name: "Plan", exact: true }));
    await activate(page.getByRole("button", { name: "Planı değiştir", exact: true }));
    const dialog = page.getByRole("dialog", { name: "Planı daralt", exact: true });
    await activate(dialog.getByRole("radio", { name: new RegExp(`^${target.name}`) }), "Space");
    await dialog
      .getByRole("combobox", { name: "Korunacak merkez", exact: true })
      .selectOption(uid(141));
    if (target.name === "Starter") {
      await dialog.getByRole("combobox", { name: "Salon", exact: true }).selectOption(I.room);
      await dialog
        .getByRole("combobox", { name: "Disiplin", exact: true })
        .selectOption(I.discipline);
      await dialog
        .getByRole("combobox", { name: "Eğitmen", exact: true })
        .selectOption(I.instructor);
      await activate(
        dialog.getByRole("checkbox", { name: "Sentetik öğrenci", exact: true }),
        "Space",
      );
    } else {
      await expect(dialog.getByRole("combobox", { name: "Salon", exact: true })).toHaveCount(0);
    }
    await activate(dialog.getByRole("button", { name: "Teklifi incele", exact: true }));
    await expect(
      dialog.getByRole("button", { name: "Onaylanan değişiklikleri uygula", exact: true }),
    ).toBeDisabled();
    await expect(dialog.getByText("Korunacak merkez", { exact: true })).toBeVisible();
    await expect(dialog.getByText("İkinci merkez", { exact: true })).toBeVisible();
    await expect(dialog.getByText("1.01.2099 03:00", { exact: true })).toBeVisible();
    expect(f.writes).toHaveLength(0);
    const review = await confirm(page);
    await expectCompletion(page, common.settings.completed.downgrade, review);
    const writes = f.writes.filter(({ op }) => op === "subscription_downgrade_request_v1");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.r).toMatchObject({
      target_plan_id: target.id,
      expected_version: 2,
      kept_center_id: uid(141),
    });
    if (target.name === "Starter") {
      expect(writes[0]?.r.kept_scope).toEqual({
        room_id: I.room,
        discipline_id: I.discipline,
        instructor_id: I.instructor,
        student_person_ids: [uid(114)],
      });
    } else {
      expect(writes[0]?.r).not.toHaveProperty("kept_scope");
    }
  });
}

test("team matrix saves native permission cells and recovers a lost response with the same key", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    permissionUnknown: true,
    permissionStaleReadback: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  await activate(page.getByRole("tab", { name: "İzinler", exact: true }));
  const panel = page.getByRole("tabpanel", { name: "İzinler", exact: true });
  await expect(panel.getByRole("columnheader", { name: "Canlı M. yöneticisi" })).toBeVisible();
  await expect(panel.getByRole("columnheader", { name: /Stüdyo/ })).toHaveCount(0);
  await expect(panel.getByRole("rowheader")).toHaveText([
    "Kişileri görüntüleme",
    "Kişi yönetimi",
    "Öğrencilik etkinleştirme",
    "Hesap daveti",
    "Programı görüntüleme",
    "Tek dersleri yönetme",
    "Rezervasyon işlemleri",
    "Özel ders talebi oluşturma",
    "Özel ders talebi değerlendirme",
    "Yoklama taslağı",
    "Etkinlik hazırlama",
    "Paketleri görüntüleme",
    "Satış",
    "Satış indirimi",
    "Tahsilat",
    "Adayları görüntüleme",
    "Aday ve CRM işlemleri",
  ]);
  const reservation = panel.getByRole("switch", {
    name: "Sentetik personel: Rezervasyon işlemleri",
    exact: true,
  });
  const attendance = panel.getByRole("switch", {
    name: "Sentetik personel: Yoklama taslağı",
    exact: true,
  });
  const discount = panel.getByRole("switch", {
    name: "Canlı yönetici: Satış indirimi",
    exact: true,
  });
  const scheduleRead = panel.getByRole("switch", {
    name: "Sentetik personel: Programı görüntüleme",
    exact: true,
  });
  const save = panel.getByRole("button", { name: common.settings.save, exact: true });
  const discard = panel.getByRole("button", { name: common.settings.discard, exact: true });
  await expect(save).toBeDisabled();
  await expect(discard).toBeDisabled();
  // A manager row carries one choice, the discount; staff rows never offer it.
  await expect(
    panel.getByRole("switch", { name: /^(Canlı yönetici|Sentetik hesap): (?!Satış indirimi)/ }),
  ).toHaveCount(0);
  await expect(panel.getByRole("switch", { name: /personel: Satış indirimi$/ })).toHaveCount(0);
  await expect(panel.getByText("Kapasite istisnası", { exact: true })).toHaveCount(0);
  await expect(
    panel
      .getByRole("row", { name: /^Kişi yönetimi/ })
      .getByRole("cell", { name: "Açık", exact: true }),
  ).toHaveCount(2);
  await expect(
    panel.getByRole("switch", { name: "Sentetik hesap: Satış indirimi", exact: true }),
  ).toBeChecked();
  await expect(discount).not.toBeChecked();
  await expect(
    panel.getByRole("switch", { name: "Sentetik personel: Kişi yönetimi", exact: true }),
  ).toBeChecked();
  await activate(reservation, "Space");
  await expect(reservation).toBeChecked();
  // The write shows the read it needs as open before anything is saved.
  await expect(scheduleRead).toBeChecked();
  await activate(discard);
  await expect(reservation).not.toBeChecked();
  await expect(scheduleRead).not.toBeChecked();
  expect(requestsFor(f.writes, "permission_set_v1")).toHaveLength(0);
  const permissionReads = () =>
    requestsFor(f.requests, "management_state_get_v1").filter(
      ({ r }) => r.operation === "permission_set_v1",
    );
  const centerPages = [undefined, "team-matrix-page-2"].map((cursor) =>
    expect.objectContaining({
      r: expect.objectContaining({
        selector: { operation: "permission_set_v1", key: { directory: "center" } },
        org_id: I.org,
        center_id: I.center,
        page: expect.objectContaining(cursor ? { cursor } : { sort: "created_at_asc" }),
      }),
    }),
  );
  expect(permissionReads()).toEqual(centerPages);
  await activate(reservation, "Space");
  await activate(attendance, "Space");
  await activate(discount, "Space");
  await activate(save);
  await expect(panel.getByRole("status")).toContainText("aynı isteği");
  await expect(reservation).toBeDisabled();
  await expect(discard).toBeDisabled();
  expect(requestsFor(f.writes, "permission_set_v1")).toHaveLength(2);
  await expect(page.getByRole("tab", { name: "Kişiler", exact: true })).toBeDisabled();
  await expect(page.getByRole("tab", { name: "Genel", exact: true })).toBeDisabled();
  await openWorkspaceNavigation(page);
  await expect(page.locator("[data-workspace-logo]").locator("..")).toBeDisabled();
  await closeWorkspaceNavigation(page);
  await activate(save);
  await expect(panel.getByRole("status")).toHaveText(common.settings.teamNative.permissionsReread);
  await expect(discard).toBeDisabled();
  expect(requestsFor(f.writes, "permission_set_v1")).toHaveLength(4);
  await activate(save);
  await expect(panel.getByRole("status")).toHaveText(common.settings.teamNative.permissionsSaved);
  await expect(reservation).toBeChecked();
  await expect(attendance).toBeChecked();
  await expect(discount).toBeChecked();
  await expect(save).toBeDisabled();
  const writes = requestsFor(f.writes, "permission_set_v1").map(({ r }) => r);
  expect(
    writes.map(({ person_id, permission, expected_version, enabled }) => ({
      person_id,
      permission,
      expected_version,
      enabled,
    })),
  ).toEqual([
    {
      person_id: I.instructor,
      permission: "reservation.write",
      expected_version: 3,
      enabled: true,
    },
    { person_id: I.instructor, permission: "attendance.draft", expected_version: 4, enabled: true },
    { person_id: I.instructor, permission: "attendance.draft", expected_version: 4, enabled: true },
    { person_id: uid(130), permission: "sale.discount", expected_version: 3, enabled: true },
  ]);
  expect(writes.map(({ org_id, center_id }) => ({ org_id, center_id }))).toEqual(
    Array.from({ length: 4 }, () => ({ org_id: I.org, center_id: I.center })),
  );
  expect(writes[1]?.operation_key).toBe(writes[2]?.operation_key);
  expect(new Set(writes.map(({ operation_key }) => operation_key)).size).toBe(3);
  expect(permissionReads()).toEqual([...centerPages, ...centerPages, ...centerPages]);
  await activate(reservation, "Space");
  await expect(reservation).not.toBeChecked();
  await activate(save);
  await expect(panel.getByRole("status")).toHaveText(common.settings.teamNative.permissionsSaved);
  await expect(reservation).not.toBeChecked();
  await expect(save).toBeDisabled();
  const changes = requestsFor(f.writes, "permission_set_v1").filter(
    ({ r }) => r.permission === "reservation.write",
  );
  expect(changes.map((row) => row.r.enabled)).toEqual([true, false]);
  expect(changes.map((row) => row.r.expected_version)).toEqual([3, 5]);
  expect(changes[0]!.r.operation_key).not.toBe(changes[1]!.r.operation_key);
  expect(permissionReads()).toEqual([
    ...centerPages,
    ...centerPages,
    ...centerPages,
    ...centerPages,
  ]);
});
test("closing a read closes its writes on screen and after the server's own readback", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  await activate(page.getByRole("tab", { name: "İzinler", exact: true }));
  const panel = page.getByRole("tabpanel", { name: "İzinler", exact: true });
  const permission = (name: string) =>
    panel.getByRole("switch", { name: `Sentetik personel: ${name}`, exact: true });
  const save = panel.getByRole("button", { name: common.settings.save, exact: true });
  await activate(permission("Rezervasyon işlemleri"), "Space");
  await activate(permission("Yoklama taslağı"), "Space");
  await activate(save);
  await expect(panel.getByRole("status")).toHaveText(common.settings.teamNative.permissionsSaved);
  await expect(permission("Programı görüntüleme")).toBeChecked();

  await activate(permission("Programı görüntüleme"), "Space");
  await expect(permission("Rezervasyon işlemleri")).not.toBeChecked();
  await expect(permission("Yoklama taslağı")).not.toBeChecked();
  await activate(save);
  await expect(panel.getByRole("status")).toHaveText(common.settings.teamNative.permissionsSaved);
  for (const name of ["Programı görüntüleme", "Rezervasyon işlemleri", "Yoklama taslağı"])
    await expect(permission(name)).not.toBeChecked();
  await expect(permission("Kişileri görüntüleme")).toBeChecked();
  const writes = requestsFor(f.writes, "permission_set_v1").map(({ r }) => [
    r.permission,
    r.enabled,
  ]);
  expect(writes).toEqual([
    ["reservation.write", true],
    ["attendance.draft", true],
    ["schedule.read", false],
  ]);
});
test("staff saves from the team drawer and native channel/template limits stay read-only on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const f = await mockSettingsCompletion(page);
  await activate(page.getByRole("tab", { name: "Ekip", exact: true }));
  const directory = page.getByRole("region", { name: "Ekip üyeleri", exact: true });
  const dimensions = await directory.evaluate((region) => ({
    visible: region.clientWidth,
    total: region.scrollWidth,
    document: region.ownerDocument.documentElement.scrollWidth,
  }));
  expect(dimensions.total).toBeGreaterThan(dimensions.visible);
  expect(dimensions.document).toBe(320);
  await activate(
    page
      .getByRole("row")
      .filter({ hasText: "Sentetik yönetici" })
      .getByRole("button", { name: common.settings.teamNative.edit, exact: true }),
  );
  expect(await directory.evaluate((region) => region.scrollLeft)).toBeGreaterThan(0);
  const editor = page.getByRole("dialog");
  await toggleRole(editor, "Personel");
  await activate(
    editor.getByRole("button", { name: common.settings.teamEditor.save, exact: true }),
  );
  await expect(editor).toHaveCount(0);
  await expect.poll(() => f.writes.some((row) => row.op === "role_assign_v1")).toBe(true);
  expect(f.writes.find((row) => row.op === "role_assign_v1")!.r).toMatchObject({
    person_id: uid(130),
    role: "staff",
    scope: { center_id: I.center },
  });
  await activate(page.getByRole("tab", { name: "Şablonlar", exact: true }));
  const documentScan = await scanAccessibility(page, "settings-template-list");
  expect(documentScan.violations).toEqual([]);
  await activate(page.getByRole("button", { name: "Yönetim sınırı", exact: true }).first());
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("platform içerik kataloğunda");
  await expect(sheet.getByRole("textbox").first()).toHaveAttribute("readonly", "");
  // The modal hides the document landmarks. Check the modal and its owning page separately.
  const backgroundIsHidden = () =>
    page
      .locator("main")
      .evaluate((element) => Boolean(element.closest('[inert], [aria-hidden="true"]')));
  await expect.poll(backgroundIsHidden).toBe(true);
  const sheetScan = await scanAccessibility(page, "settings-read-only-template", {
    selector: '[data-slot="sheet"]',
    documentScan,
  });
  expect(sheetScan.violations).toEqual([]);
  await activate(sheet.getByRole("button", { name: common.settings.discard, exact: true }));
  await expect(sheet).toHaveCount(0);
  await expect.poll(backgroundIsHidden).toBe(false);
  await expect(page.getByRole("main")).toBeVisible();
  expect(f.writes.some((row) => row.op === "content_catalog_save_v1")).toBe(false);
});

test("failed role detail readback stays unread and recovers with one acknowledged write", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, { roleDetailReadbackFailure: true });
  await activate(page.getByRole("tab", { name: "Ekip", exact: true }));
  await activate(
    page
      .getByRole("row")
      .filter({ hasText: "Sentetik yönetici" })
      .getByRole("button", { name: common.settings.teamNative.edit, exact: true }),
  );
  const editor = page.getByRole("dialog");
  await toggleRole(editor, "Personel");
  await activate(
    editor.getByRole("button", { name: common.settings.teamEditor.save, exact: true }),
  );
  await expect(
    editor
      .getByRole("alert")
      .getByText(common.events.commandStates["saved-unread"], { exact: true }),
  ).toBeVisible();
  expect(requestsFor(f.writes, "role_assign_v1")).toHaveLength(1);

  await activate(
    editor.getByRole("button", { name: common.settings.teamEditor.save, exact: true }),
  );
  await expect(editor).toHaveCount(0);
  await expect(page.getByText("Roller kaydedildi", { exact: true })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Sentetik yönetici" })).toContainText(
    "Personel",
  );
  expect(requestsFor(f.writes, "role_assign_v1")).toHaveLength(1);
  const writeIndex = f.requests.findIndex(({ op }) => op === "role_assign_v1");
  expect(
    requestsFor(f.requests.slice(writeIndex + 1), "roles_list_v1").filter(
      ({ r }) => r.person_id === uid(130) && r.center_id === I.center,
    ),
  ).toHaveLength(2);
  expect(
    requestsFor(f.requests, "operation_status_get_v1").filter(
      ({ r }) => r.operation === "role_assign_v1",
    ),
  ).toHaveLength(0);
});

test("team role save retries the same command when transport fails before assignment", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, { roleAssignmentTransportFailure: true });
  await activate(page.getByRole("tab", { name: "Ekip", exact: true }));
  const row = page.getByRole("row").filter({ hasText: "Sentetik yönetici" });
  await activate(row.getByRole("button", { name: "Düzenle", exact: true }));
  const editor = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
  await toggleRole(editor, "Personel");
  const save = editor.getByRole("button", { name: "Kaydet", exact: true });
  await activate(save);
  await expect(editor.getByRole("alert")).toHaveText(common.events.commandStates.unknown);
  expect(requestsFor(f.writes, "role_assign_v1")).toHaveLength(1);

  await activate(save);
  await expect(editor).toHaveCount(0);
  await expect(page.getByText("Roller kaydedildi", { exact: true })).toBeVisible();
  await expect(row.getByText("Personel", { exact: true })).toBeVisible();
  const writes = requestsFor(f.writes, "role_assign_v1");
  expect(writes).toHaveLength(2);
  const { request_id: firstRequest, ...first } = writes[0]!.r;
  const { request_id: secondRequest, ...second } = writes[1]!.r;
  expect(second).toEqual(first);
  expect(secondRequest).not.toBe(firstRequest);
  expect(requestsFor(f.requests, "operation_status_get_v1")).toHaveLength(0);
});

test("the team directory shows reference roles and keeps multiple removals staged without an impact read", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    managerWithStaff: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const owner = page.getByRole("row").filter({ hasText: "Sentetik hesap" });
  await expect(owner.getByText("Sahip", { exact: true })).toBeVisible();
  await expect(owner.getByText("Merkez yöneticisi", { exact: true })).toBeVisible();
  const staff = page.getByRole("row").filter({ hasText: "Sentetik personel" });
  await expect(staff.getByRole("button")).toHaveCount(1);
  await expect(staff.getByRole("button", { name: "Düzenle", exact: true })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "Sentetik yönetici" });
  await expect(row.getByText("Sahip", { exact: true })).toHaveCount(0);
  await expect(row).toContainText("Merkez yöneticisi");
  await expect(row).not.toContainText("Organizasyon yöneticisi");
  expect(
    requestsFor(f.requests, "roles_list_v1")
      .filter(({ r }) => r.role === "center_manager")
      .at(-1)?.r,
  ).toMatchObject({ center_id: I.center, state: "active" });
  expect(
    requestsFor(f.requests, "roles_list_v1").filter(({ r }) => r.role === "org_manager"),
  ).toHaveLength(0);
  await activate(row.getByRole("button", { name: "Düzenle", exact: true }));
  const editor = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
  await toggleRole(editor, "Merkez yöneticisi");
  await toggleRole(editor, "Personel");
  await activate(editor.getByRole("button", { name: "Önizlemeye geç", exact: true }));
  const preview = page.getByRole("dialog", { name: "Rol kaldırma önizlemesi", exact: true });
  await expect(preview.getByRole("button", { name: "Rolü kaldır", exact: true })).toBeDisabled();
  await expect(preview).toContainText(common.settings.teamEditor.removalUnavailable);
  expect(requestsFor(f.requests, "role_revoke_preview_v1")).toHaveLength(0);
  expect(f.writes).toEqual([]);
  await activate(preview.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(
    editor.getByRole("checkbox", { name: "Merkez yöneticisi", exact: true }),
  ).not.toBeChecked();
});

for (const managerRemoval of ["handover-stale", "empty"] as const) {
  test(`owner confirms a scoped center manager removal with ${managerRemoval}`, async ({
    page,
  }) => {
    const f = await mockSettingsCompletion(page, {
      billingOwner: true,
      ownerWithoutCenterManagement: managerRemoval === "empty",
      managerRemoval,
      startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
    });
    const row = page.getByRole("row").filter({ hasText: "Sentetik yönetici" });
    await activate(row.getByRole("button", { name: "Düzenle", exact: true }));
    const editor = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
    const manager = editor.getByRole("checkbox", { name: "Merkez yöneticisi", exact: true });
    await expect(manager).toBeEnabled();
    await expect(manager).toBeChecked();
    await activate(manager, "Space");
    await expect(manager).not.toBeChecked();
    await activate(editor.getByRole("button", { name: "Önizlemeye geç", exact: true }));
    const preview = page.getByRole("dialog", { name: "Rol kaldırma önizlemesi", exact: true });
    const remove = preview.getByRole("button", { name: "Rolü kaldır", exact: true });
    const receiver = preview.getByRole("combobox", { name: "Açık işleri devret", exact: true });
    const roleWrites = () => requestsFor(f.writes, "center_manager_revoke_v1");
    await expect(preview).toContainText("Sentetik yönetici: Merkez yöneticisi rolü kaldırılacak.");
    await expect(preview.getByText("Kaybedilecek yetkiler (1)", { exact: true })).toBeVisible();
    await expect(preview.getByText("Ders programını düzenleme", { exact: true })).toBeVisible();
    if (!hasTouchInput(page))
      await expect(preview.getByRole("button", { name: "Vazgeç", exact: true })).toBeFocused();
    expect(roleWrites()).toHaveLength(0);
    const handover = managerRemoval === "handover-stale";
    if (handover) {
      await expect(preview.getByText("Açık işler (2)", { exact: true })).toBeVisible();
      await expect(receiver).toHaveValue("");
      await expect(remove).toBeDisabled();
      await receiver.selectOption(I.self);
      await activate(remove);
      await activate(preview.getByRole("button", { name: "Önizlemeyi yenile", exact: true }));
      await expect(remove).toBeDisabled();
      await expect(receiver).toHaveValue("");
      expect(roleWrites()).toHaveLength(1);
      await receiver.selectOption(I.self);
    } else {
      await expect(preview.getByText("Açık iş yok.", { exact: true })).toBeVisible();
      await expect(receiver).toHaveCount(0);
    }
    await expect(remove).toBeEnabled();
    await activate(remove);
    await expect(preview).toHaveCount(0);
    await expect(editor).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(page.getByText("Roller kaydedildi", { exact: true })).toBeVisible();

    const previews = requestsFor(f.requests, "role_revoke_preview_v1");
    expect(previews.map(({ r }) => r)).toEqual(
      Array.from({ length: handover ? 2 : 1 }, () =>
        expect.objectContaining({
          org_id: I.org,
          center_id: I.center,
          role: "center_manager",
          assignment_id: uid(121),
          expected_version: 2,
        }),
      ),
    );
    expect(roleWrites().map(({ r }) => r)).toEqual(
      previews.map((_, index) =>
        expect.objectContaining({
          org_id: I.org,
          center_id: I.center,
          person_id: uid(130),
          expected_version: 2,
          impact_approval: { id: uid(811 + index), token: `manager-removal-${index + 1}` },
          ...(handover ? { handover_person_id: I.self } : {}),
        }),
      ),
    );
    if (handover)
      expect(roleWrites()[0]?.r.operation_key).not.toBe(roleWrites()[1]?.r.operation_key);
    else expect(roleWrites()[0]?.r).not.toHaveProperty("handover_person_id");
    expect(requestsFor(f.writes, "role_revoke_v1")).toHaveLength(0);
    const lastWrite = f.requests.findLastIndex(({ op }) => op === "center_manager_revoke_v1");
    expect(requestsFor(f.requests.slice(lastWrite + 1), "roles_list_v1")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          r: expect.objectContaining({ person_id: uid(130), center_id: I.center }),
        }),
      ]),
    );
  });
}

test("owner who gives up center management rereads the owner directory under the remaining authority", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    managerRemoval: "empty",
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const owner = page.getByRole("row").filter({ hasText: "Sentetik hesap" });
  await expect(owner.getByText("Merkez yöneticisi", { exact: true })).toBeVisible();
  await activate(owner.getByRole("button", { name: "Düzenle", exact: true }));
  const editor = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
  await toggleRole(editor, "Merkez yöneticisi");
  await activate(editor.getByRole("button", { name: "Önizlemeye geç", exact: true }));
  const preview = page.getByRole("dialog", { name: "Rol kaldırma önizlemesi", exact: true });
  await activate(preview.getByRole("button", { name: "Rolü kaldır", exact: true }));
  await expect(preview).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  await expect(owner.getByText("Sahip", { exact: true })).toBeVisible();
  await expect(owner.getByText("Merkez yöneticisi", { exact: true })).toHaveCount(0);
  await expect(
    owner.getByRole("button", { name: "Merkez yöneticisi rolünü üstlen", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Kişi davet et", exact: true })).toBeDisabled();
  expect(requestsFor(f.writes, "center_manager_revoke_v1")).toHaveLength(1);
  const lastWrite = f.requests.findLastIndex(({ op }) => op === "center_manager_revoke_v1");
  const remainingReads = f.requests.slice(lastWrite + 1);
  expect(
    requestsFor(remainingReads, "management_state_get_v1").filter(
      ({ r }) => r.operation === "account_access_revoke_v1",
    ),
  ).toHaveLength(0);
  expect(
    requestsFor(remainingReads, "roles_list_v1").find(
      ({ r }) => r.role === "center_manager" && r.center_id === I.center,
    ),
  ).toBeDefined();
});

for (const staffRemoval of ["handover-unavailable", "forbidden"] as const) {
  test(`team staff removal cannot write with ${staffRemoval}`, async ({ page }) => {
    const f = await mockSettingsCompletion(page, {
      billingOwner: true,
      staffRemoval,
      startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
    });
    const row = page.getByRole("row").filter({ hasText: "Sentetik personel" });
    await activate(row.getByRole("button", { name: "Düzenle", exact: true }));
    const editor = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
    await toggleRole(editor, "Personel");
    await activate(editor.getByRole("button", { name: "Önizlemeye geç", exact: true }));
    const preview = page.getByRole("dialog", { name: "Rol kaldırma önizlemesi", exact: true });
    const remove = preview.getByRole("button", { name: "Rolü kaldır", exact: true });
    if (staffRemoval === "forbidden") {
      await expect(preview.getByText(common.settings.teamEditor.staffPreviewError)).toBeVisible();
      await expect(remove).toHaveCount(0);
    } else {
      await expect(preview.getByText(common.settings.teamEditor.noHandoverRecipient)).toBeVisible();
      await expect(remove).toBeDisabled();
    }
    expect(requestsFor(f.writes, "role_revoke_v1")).toHaveLength(0);
    await activate(preview.getByRole("button", { name: "Vazgeç", exact: true }));
    await activate(editor.getByRole("button", { name: "Vazgeç", exact: true }));
  });
}

for (const staffRemoval of ["handover-stale", "empty"] as const) {
  test(`team staff removal confirms the current impact even when it is ${staffRemoval}`, async ({
    page,
  }) => {
    let signalDirectoryRead!: () => void;
    let finishDirectoryRead!: () => void;
    const directoryRead = new Promise<void>((resolve) => {
      signalDirectoryRead = resolve;
    });
    const directoryReadFinished = new Promise<void>((resolve) => {
      finishDirectoryRead = resolve;
    });
    const f = await mockSettingsCompletion(page, {
      billingOwner: true,
      staffRemoval,
      onStaffRemovalDirectoryRead:
        staffRemoval === "empty"
          ? async () => {
              signalDirectoryRead();
              await directoryReadFinished;
            }
          : undefined,
      startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
    });
    const row = page.getByRole("row").filter({ hasText: "Sentetik personel" });
    await activate(row.getByRole("button", { name: "Düzenle", exact: true }));
    const drawer = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
    await activate(drawer.getByRole("checkbox", { name: "Personel", exact: true }), "Space");
    await activate(drawer.getByRole("button", { name: "Önizlemeye geç", exact: true }));
    const preview = page.getByRole("dialog", { name: "Rol kaldırma önizlemesi", exact: true });
    const remove = preview.getByRole("button", { name: "Rolü kaldır", exact: true });
    const receiver = preview.getByRole("combobox", { name: "Açık işleri devret", exact: true });
    const roleWrites = () => requestsFor(f.writes, "role_revoke_v1");
    await expect(preview.getByText(/Kaybedilecek yetkiler \(/)).toBeVisible();
    expect(roleWrites()).toHaveLength(0);
    if (staffRemoval === "handover-stale") {
      await expect(preview.getByText("Aday ve CRM işlemleri", { exact: true })).toBeVisible();
      await expect(preview.getByText("Açık işler (2)", { exact: true })).toBeVisible();
      await receiver.selectOption(uid(130));
      await activate(remove);
      await activate(preview.getByRole("button", { name: "Önizlemeyi yenile", exact: true }));
      await expect(remove).toBeEnabled();
      expect(roleWrites()).toHaveLength(1);
      await receiver.selectOption(uid(130));
    } else {
      await expect(preview.getByText("Yetki kaybı yok.", { exact: true })).toBeVisible();
      await expect(preview.getByText("Açık iş yok.", { exact: true })).toBeVisible();
      await expect(receiver).toHaveCount(0);
    }
    try {
      await activate(remove);
      if (staffRemoval === "empty") {
        await directoryRead;
        await expect(page.locator(".settings-team-sheet").getByText(/^Kaydet\b/)).toHaveCount(1);
        // A cache refresh during the confirmed write must not reread the now-inactive preview.
        await page.evaluate(
          `import(${JSON.stringify(authBuildAsset("src/lib/query-client.ts"))}).then(({ queryClient }) => queryClient.invalidateQueries({ queryKey: ['settings-team-role-removal'] }))`,
        );
        await expect(
          preview.getByText("Sentetik personel: Personel rolü kaldırılacak.", { exact: true }),
        ).toBeVisible();
        await expect(preview.getByText("Açık iş yok.", { exact: true })).toBeVisible();
        await expect(
          preview.getByText("Personel rolü kaldırma önizlemesi okunamadı.", { exact: true }),
        ).toHaveCount(0);
      }
    } finally {
      finishDirectoryRead();
    }
    await expect(preview).toHaveCount(0);
    await expect(drawer).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(page.getByText("Roller kaydedildi", { exact: true })).toBeVisible();
    const expectedPreviews = staffRemoval === "handover-stale" ? 2 : 1;
    const reads = requestsFor(f.requests, "role_revoke_preview_v1");
    expect(reads.map(({ r }) => r)).toEqual(
      Array.from({ length: expectedPreviews }, () =>
        expect.objectContaining({
          org_id: I.org,
          center_id: I.center,
          assignment_id: uid(102),
          expected_version: 2,
        }),
      ),
    );
    expect(roleWrites().map(({ r }) => r)).toEqual(
      reads.map((_read, index) =>
        expect.objectContaining({
          org_id: I.org,
          center_id: I.center,
          assignment_id: uid(102),
          expected_version: 2,
          impact_approval: { id: uid(791 + index), token: `staff-removal-${index + 1}` },
          ...(staffRemoval === "handover-stale" ? { handover_person_id: uid(130) } : {}),
        }),
      ),
    );
    if (staffRemoval === "empty")
      expect(roleWrites()[0]?.r).not.toHaveProperty("handover_person_id");
    else expect(roleWrites()[0]?.r.operation_key).not.toBe(roleWrites()[1]?.r.operation_key);
    const lastWrite = f.requests.findLastIndex(({ op }) => op === "role_revoke_v1");
    const resultReads = requestsFor(f.requests.slice(lastWrite + 1), "roles_list_v1").filter(
      ({ r }) => r.person_id === I.instructor && r.center_id === I.center,
    );
    expect(resultReads).toHaveLength(1);
  });
}

test("a blank team invitation shows the first identity error and sends no request", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const invite = page.getByRole("button", { name: "Kişi davet et", exact: true });
  await expect(invite).toBeVisible();
  const documentScan = await scanAccessibility(page, "settings-team-invitation-list");
  expect(documentScan.violations).toEqual([]);
  await activate(invite);
  const drawer = page.getByRole("dialog", { name: "Kişi davet et", exact: true });
  const name = drawer.getByRole("textbox", { name: "Ad soyad", exact: true });
  const email = drawer.getByRole("textbox", { name: "E-posta", exact: true });
  const warning = drawer.getByRole("alert");
  const send = drawer.getByRole("button", { name: "Davet gönder", exact: true });

  await expect(warning).toHaveText("Ad soyad gerekli.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription("Ad soyad gerekli.");
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
  await expect(send).toBeDisabled();

  await name.fill("Sentetik davet");
  await expect(warning).toHaveText("Geçerli bir e-posta gir.");
  await expect(email).toHaveAccessibleDescription("Geçerli bir e-posta gir.");
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  await email.fill("eksik@");
  await expect(warning).toHaveText("Geçerli bir e-posta gir.");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(send).toBeDisabled();

  await email.fill("davet@example.invalid");
  await expect(warning).toHaveCount(0);
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
  await expect(send).toBeEnabled();
  await name.clear();
  await email.clear();
  await expect(warning).toHaveText("Ad soyad gerekli.");
  await expect(send).toBeDisabled();

  const backgroundIsHidden = () =>
    page
      .locator("main")
      .evaluate((element) => Boolean(element.closest('[inert], [aria-hidden="true"]')));
  await expect.poll(backgroundIsHidden).toBe(true);
  const drawerScan = await scanAccessibility(page, "settings-team-invalid-invitation", {
    selector: '[data-slot="sheet"]',
    documentScan,
  });
  expect(drawerScan.violations).toEqual([]);
  await activate(drawer.getByRole("button", { name: common.settings.discard, exact: true }));
  await expect(drawer).toHaveCount(0);
  await expect.poll(backgroundIsHidden).toBe(false);
  await expect(page.getByRole("main")).toBeVisible();
  expect(requestsFor(f.requests, "person_create_v1")).toHaveLength(0);
  expect(requestsFor(f.requests, "account_access_send_v1")).toHaveLength(0);
});

test("the team invitation creates a person and queues one email independently of any role", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    invitationReadbackFailure: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const team = page.getByRole("tabpanel", { name: "Ekip", exact: true });
  await expect(team.getByRole("tab", { name: "Kişiler", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await activate(team.getByRole("button", { name: "Kişi davet et", exact: true }));
  const drawer = page.getByRole("dialog", { name: "Kişi davet et", exact: true });
  const manager = drawer.getByRole("checkbox", { name: "Merkez yöneticisi", exact: true });
  const staff = drawer.getByRole("checkbox", { name: "Personel", exact: true });
  await expect(drawer.getByRole("checkbox")).toHaveCount(2);
  await expect(manager).not.toBeChecked();
  await expect(staff).not.toBeChecked();
  await expect(drawer.getByRole("searchbox")).toHaveCount(0);
  const send = drawer.getByRole("button", { name: "Davet gönder", exact: true });
  await expect(send).toBeDisabled();
  await drawer.getByRole("textbox", { name: "Ad soyad", exact: true }).fill("Sentetik davet");
  const email = drawer.getByRole("textbox", { name: "E-posta", exact: true });
  await email.fill("gecersiz-adres");
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAccessibleDescription(common.settings.teamEditor.invalidEmail);
  await expect(send).toBeDisabled();
  await email.fill("davet@example.invalid");
  await activate(staff, "Space");
  await expect(staff).toBeChecked();
  await expect(drawer.getByRole("combobox")).toHaveCount(0);
  await expect(drawer.getByText("Eklenecek: Personel.", { exact: true })).toBeVisible();
  await expect(send).toBeEnabled();
  expect(requestsFor(f.requests, "person_create_v1")).toHaveLength(0);
  expect(requestsFor(f.requests, "account_access_send_v1")).toHaveLength(0);
  await activate(staff, "Space");
  await expect(send).toBeEnabled();
  await email.press("Enter");
  await expect(drawer).toBeVisible();
  expect(requestsFor(f.requests, "person_create_v1")).toHaveLength(0);
  await activate(send);
  await expect(drawer.getByRole("alert")).toContainText(common.people.jobUnread);
  await activate(send);
  await expect(drawer).toHaveCount(0);
  await expect(
    page.getByRole("status").getByText(common.studio.invitationJobStates.pending, { exact: true }),
  ).toBeVisible();
  const create = requestsFor(f.requests, "person_create_v1");
  expect(create.map(({ r }) => r)).toEqual([
    expect.objectContaining({
      org_id: I.org,
      center_id: I.center,
      display_name: "Sentetik davet",
      contacts: [{ kind: "email", value: "davet@example.invalid" }],
    }),
  ]);
  const person = f.studio.people.find(({ display_name }) => display_name === "Sentetik davet");
  expect(person).toBeDefined();
  expect(requestsFor(f.requests, "account_access_send_v1").map(({ r }) => r)).toEqual([
    expect.objectContaining({ org_id: I.org, center_id: I.center, person_id: person!.id }),
  ]);
  expect(requestsFor(f.requests, "job_status_get_v1").map(({ r }) => r.job_id)).toEqual([
    uid(770),
    uid(770),
  ]);
  expect(requestsFor(f.writes, "role_assign_v1")).toHaveLength(0);
  expect(requestsFor(f.writes, "center_manager_assign_v1")).toHaveLength(0);
});

for (const changedContact of [false, true]) {
  test(`team invitation checks a selected organization person again before sending (contact changed: ${changedContact})`, async ({
    page,
  }) => {
    const f = await mockSettingsCompletion(page, {
      billingOwner: true,
      startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
    });
    const person = {
      ...f.studio.people[0]!,
      id: uid(192),
      display_name: "Aranan ekip kişisi",
      relationships: [],
      contacts: [{ kind: "email" as const, value: "mevcut@example.invalid" }],
    };
    f.studio.people.push(person);
    await activate(page.getByRole("button", { name: "Kişi davet et", exact: true }));
    const drawer = page.getByRole("dialog", { name: "Kişi davet et", exact: true });
    const searchName = common.settings.teamNative.searchOrganization;
    await activate(drawer.getByRole("button", { name: searchName, exact: true }));
    const searchField = drawer.getByRole("combobox", { name: searchName, exact: true });
    await expect(searchField).toBeFocused();
    await searchField.fill("Aranan ekip");
    const option = drawer.getByRole("option", { name: /Aranan ekip kişisi/ });
    if (changedContact) {
      await activate(option);
    } else {
      await expect(option).toBeVisible();
      await searchField.press("ArrowDown");
      await searchField.press("Enter");
    }
    await expect(drawer.getByRole("textbox", { name: "Ad soyad", exact: true })).toHaveValue(
      person.display_name,
    );
    const email = drawer.getByRole("textbox", { name: "E-posta", exact: true });
    await expect(email).toHaveAttribute("readonly", "");
    await expect(email).toHaveValue("mevcut@example.invalid");
    const search = requestsFor(f.requests, "people_list_v1").find(
      ({ r }) => r.query === "Aranan ekip",
    );
    expect(search?.r.org_id).toBe(I.org);
    expect(search?.r.center_id).toBeUndefined();
    const lookup = () =>
      requestsFor(f.requests, "person_get_v1").filter(({ r }) => r.person_id === person.id);
    expect(lookup()).toHaveLength(1);
    if (changedContact) person.contacts[0]!.value = "degismis@example.invalid";
    await activate(drawer.getByRole("button", { name: "Davet gönder", exact: true }));
    if (changedContact) {
      await expect(drawer.getByRole("alert")).toContainText(
        common.settings.teamNative.inviteRecipientChanged,
      );
      expect(requestsFor(f.requests, "account_access_send_v1")).toHaveLength(0);
    } else {
      await expect(drawer).toHaveCount(0);
      expect(requestsFor(f.requests, "account_access_send_v1").map(({ r }) => r)).toEqual([
        expect.objectContaining({ org_id: I.org, center_id: I.center, person_id: person.id }),
      ]);
      expect(requestsFor(f.requests, "job_status_get_v1").map(({ r }) => r.job_id)).toEqual([
        uid(770),
      ]);
    }
    expect(lookup()).toHaveLength(2);
    expect(requestsFor(f.requests, "person_create_v1")).toHaveLength(0);
  });
}

test("team invitation limits a center reader to the selected center and requires a current email", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, { startUrl: null });
  await page.route("**/functions/v1/backend-v1/settings_catalog_get_v1", (route) => {
    if (route.request().postDataJSON().scope !== "organization") return route.fallback();
    return route.fulfill({
      status: 403,
      json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: uid(990) } },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`);
  await activate(page.getByRole("button", { name: "Kişi davet et", exact: true }));
  const drawer = page.getByRole("dialog", { name: "Kişi davet et", exact: true });
  const searchName = common.settings.teamNative.search;
  await activate(drawer.getByRole("button", { name: searchName, exact: true }));
  await drawer.getByRole("combobox", { name: searchName, exact: true }).fill("Sentetik personel");
  await activate(page.getByRole("option", { name: "Sentetik personel", exact: true }));
  await expect(drawer.getByRole("alert")).toContainText(
    common.settings.teamNative.inviteEmailUnavailable,
  );
  await expect(drawer.getByRole("button", { name: "Davet gönder", exact: true })).toBeDisabled();
  const search = requestsFor(f.requests, "people_list_v1").find(
    ({ r }) => r.query === "Sentetik personel",
  );
  expect(search?.r).toMatchObject({ org_id: I.org, center_id: I.center });
  expect(requestsFor(f.requests, "person_create_v1")).toHaveLength(0);
  expect(requestsFor(f.requests, "account_access_send_v1")).toHaveLength(0);
});

test("team invitation saves both roles after the invite and reuses the uncertain role key", async ({
  page,
}) => {
  const url = `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`;
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    teamRoleResponseFailure: true,
    startUrl: url,
  });
  const team = page.getByRole("tabpanel", { name: "Ekip", exact: true });
  const row = team.getByRole("row").filter({ hasText: "Sentetik ekip daveti" });
  await expect(row).toHaveCount(0);
  await activate(team.getByRole("button", { name: "Kişi davet et", exact: true }));
  const drawer = page.getByRole("dialog", { name: "Kişi davet et", exact: true });
  const send = drawer.getByRole("button", { name: "Davet gönder", exact: true });
  await drawer.getByRole("textbox", { name: "Ad soyad", exact: true }).fill("Sentetik ekip daveti");
  await drawer.getByRole("textbox", { name: "E-posta", exact: true }).fill("ekip@example.invalid");
  await activate(drawer.getByRole("checkbox", { name: "Merkez yöneticisi", exact: true }), "Space");
  await activate(drawer.getByRole("checkbox", { name: "Personel", exact: true }), "Space");
  await expect(drawer.getByRole("checkbox")).toHaveCount(2);
  await expect(drawer.getByRole("combobox")).toHaveCount(0);
  await activate(send);
  await expect(drawer.getByRole("alert")).toContainText(
    common.settings.teamEditor.inviteRoleUnread,
  );
  expect(f.pendingTeamRoles.size).toBe(2);
  expect(requestsFor(f.requests, "job_status_get_v1")).toHaveLength(0);
  await activate(send);
  await expect(drawer).toHaveCount(0);
  await expect(row.getByText("Davet bekliyor", { exact: true })).toBeVisible();
  await expect(row.getByText("Merkez yöneticisi", { exact: true })).toBeVisible();
  await expect(row.getByText("Personel", { exact: true })).toBeVisible();
  await expect(row.getByText("Aktif", { exact: true })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Düzenle", exact: true })).toBeDisabled();
  await expect(team.getByRole("row").filter({ hasText: "Sentetik personel" })).toHaveCount(1);
  await expect(team.getByRole("row").filter({ hasText: "Sentetik bekleyen eğitmen" })).toHaveCount(
    0,
  );
  expect(
    requestsFor(f.requests, "management_state_get_v1")
      .filter(({ r }) => r.operation === "account_access_revoke_v1")
      .map(({ r }) => r),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        org_id: I.org,
        center_id: I.center,
        selector: {
          operation: "account_access_revoke_v1",
          key: { directory: "center", status: "pending", include_pending_team_roles: true },
        },
        page: expect.objectContaining({ cursor: "pending-team-next" }),
      }),
    ]),
  );
  const person = f.studio.people.find(
    ({ display_name }) => display_name === "Sentetik ekip daveti",
  );
  expect(person).toBeDefined();
  const personReadIndex = f.requests.findIndex(
    ({ op, r }) => op === "person_get_v1" && r.person_id === person!.id,
  );
  expect(personReadIndex).toBeGreaterThan(
    f.requests.findIndex(({ op }) => op === "person_create_v1"),
  );
  expect(personReadIndex).toBeLessThan(
    f.requests.findIndex(({ op }) => op === "account_access_send_v1"),
  );
  const flow = f.requests.filter(({ op }) =>
    [
      "person_create_v1",
      "account_access_send_v1",
      "center_manager_assign_v1",
      "role_assign_v1",
      "job_status_get_v1",
    ].includes(op),
  );
  expect(flow.map(({ op }) => op)).toEqual([
    "person_create_v1",
    "account_access_send_v1",
    "center_manager_assign_v1",
    "role_assign_v1",
    "role_assign_v1",
    "job_status_get_v1",
  ]);
  for (const { r } of requestsFor(flow, "role_assign_v1"))
    expect(r).toMatchObject({
      person_id: person!.id,
      org_id: I.org,
      center_id: I.center,
      role: "staff",
      scope: { center_id: I.center },
    });
  expect(requestsFor(flow, "center_manager_assign_v1")[0]?.r).toMatchObject({
    person_id: person!.id,
    org_id: I.org,
    center_id: I.center,
  });
  const staffKeys = requestsFor(flow, "role_assign_v1").map(({ r }) => r.operation_key);
  expect(staffKeys[0]).toBe(staffKeys[1]);
  expect(new Set(f.pendingTeamRoles.keys()).size).toBe(2);
  await page.reload();
  await expect(row.getByText("Davet bekliyor", { exact: true })).toBeVisible();
  await expect(row.getByText("Merkez yöneticisi", { exact: true })).toBeVisible();
  await expect(row.getByText("Personel", { exact: true })).toBeVisible();
  const pendingIds = [...f.pendingTeamRoles.values()].map(({ id }) => id).sort();
  f.acceptTeamInvitation(person!.id);
  await page.reload();
  await expect(row.getByText("Aktif", { exact: true })).toBeVisible();
  await expect(row.getByText("Merkez yöneticisi", { exact: true })).toBeVisible();
  await expect(row.getByText("Personel", { exact: true })).toBeVisible();
  const activeIds = ["center_manager", "staff"]
    .flatMap(
      (role) =>
        f.teamDirectoryReads
          .findLast((read) => read.role === role)
          ?.assignments.filter((item) => item.person_id === person!.id && item.state === "active")
          .map(({ id }) => id) ?? [],
    )
    .sort();
  expect(activeIds).toEqual(pendingIds);
  await expect(row.getByText("Davet bekliyor", { exact: true })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Düzenle", exact: true })).toBeEnabled();
});

test("editing staff and a manager always shows both selected-center role options", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const edit = (person: string) =>
    page
      .getByRole("row")
      .filter({ hasText: person })
      .getByRole("button", { name: "Düzenle", exact: true });
  const drawer = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
  const manager = drawer.getByRole("checkbox", { name: "Merkez yöneticisi", exact: true });
  const staff = drawer.getByRole("checkbox", { name: "Personel", exact: true });

  const staffRow = page.getByRole("row").filter({ hasText: "Sentetik personel" });
  await expect(staffRow.getByRole("button")).toHaveCount(1);
  await activate(edit("Sentetik personel"));
  await expect(drawer.getByRole("checkbox")).toHaveCount(2);
  await expect(drawer.getByText("Diğer roller", { exact: true })).toHaveCount(0);
  await expect(manager).toBeEnabled();
  await expect(manager).not.toBeChecked();
  await expect(staff).toBeChecked();
  await expect(drawer.getByText("Personel türü", { exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("combobox")).toHaveCount(0);
  await expect(drawer.getByRole("textbox", { name: "Ad soyad", exact: true })).toHaveValue(
    "Sentetik personel",
  );
  await activate(drawer.getByRole("button", { name: "Kapat", exact: true }));

  await activate(edit("Sentetik yönetici"));
  await expect(drawer.getByRole("checkbox")).toHaveCount(2);
  await expect(drawer.getByText("Diğer roller", { exact: true })).toHaveCount(0);
  await expect(manager).toBeChecked();
  await expect(staff).toBeEnabled();
  await expect(staff).not.toBeChecked();
  const save = drawer.getByRole("button", { name: "Kaydet", exact: true });
  await expect(save).toBeDisabled();
  await activate(staff, "Space");
  await expect(staff).toBeChecked();
  await expect(drawer.getByRole("combobox")).toHaveCount(0);
  await expect(drawer.getByText("Eklenecek: Personel.", { exact: true })).toBeVisible();
  await activate(save);
  await expect(drawer).toHaveCount(0);
  expect(requestsFor(f.writes, "role_assign_v1").map(({ r }) => r)).toEqual([
    expect.objectContaining({
      org_id: I.org,
      center_id: I.center,
      person_id: uid(130),
      role: "staff",
      scope: { center_id: I.center },
    }),
  ]);
  expect(requestsFor(f.writes, "center_manager_assign_v1")).toHaveLength(0);
});

test("an owner without center management can select staff while editing without writing", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    billingOwner: true,
    ownerWithoutCenterManagement: true,
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const owner = page.getByRole("row").filter({ hasText: "Sentetik hesap" });
  await expect(owner.getByText("Sahip", { exact: true })).toBeVisible();
  await expect(owner.getByText("Merkez yöneticisi rolünü üstlen", { exact: true })).toBeVisible();
  await activate(owner.getByRole("button", { name: "Düzenle", exact: true }));
  const editor = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
  const staff = editor.getByRole("checkbox", { name: "Personel", exact: true });
  const ownership = editor.getByRole("checkbox", { name: "Sahip", exact: true });
  await expect(editor.getByRole("checkbox")).toHaveCount(3);
  await expect(editor.getByText("Diğer roller", { exact: true })).toHaveCount(0);
  await expect(ownership).toBeChecked();
  await expect(ownership).toBeDisabled();
  await expect(staff).toBeEnabled();
  await activate(staff, "Space");
  await expect(staff).toBeChecked();
  await expect(editor.getByRole("button", { name: "Kaydet", exact: true })).toBeDisabled();
  await expect(editor.getByRole("alert")).toContainText(
    common.settings.teamNative.staffSaveAuthority,
  );
  expect(
    requestsFor(f.requests, "management_state_get_v1").filter(
      ({ r }) => r.operation === "account_access_revoke_v1",
    ),
  ).toHaveLength(0);
  expect(f.writes).toEqual([]);
});

test("center manager can edit staff on the manager's row without changing manager authority", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, {
    startUrl: `${origin}/o/${I.org}/c/${I.center}/settings?section=ekip`,
  });
  const row = page.getByRole("row").filter({ hasText: "Sentetik yönetici" });
  await activate(row.getByRole("button", { name: "Düzenle", exact: true }));
  const drawer = page.getByRole("dialog", { name: "Rolleri düzenle", exact: true });
  const manager = drawer.getByRole("checkbox", { name: "Merkez yöneticisi", exact: true });
  await expect(manager).toBeChecked();
  await expect(manager).toBeDisabled();
  await expect(drawer.getByRole("checkbox", { name: "Personel", exact: true })).toBeEnabled();
  expect(f.writes).toEqual([]);
  await activate(drawer.getByRole("button", { name: "Kapat", exact: true }));
});
