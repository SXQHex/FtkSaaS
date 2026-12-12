import type { Locator, Page } from "@playwright/test";
import { activate, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import { origin, restoreAuthState } from "./auth-fixture.js";
import {
  automationNow,
  automationFixtureExpected as expected,
  automationFixtureIds as ids,
  automationFixtureRunTargets,
  mockAutomation,
  openAutomation,
} from "./automation-fixture.js";
import { studioIds } from "./studio-fixture.js";

// Otomasyonlar sekmesi: dizin/sayım okuması, anında anahtar, kurtarma, durumlar, çekmece ve
// XREQ-089 kontrolleri. Davranış kimlikleri: B01 dizin+sayım, B02 anında anahtar, B03 kayıp
// yanıt kurtarma, B04 boş/yükleme/hata, B05 sheet/editor, B06 elle çalıştırma ve silme, B07 çok
// sayfalı dizin.
const grid = (page: Page) => page.getByRole("grid", { name: "Otomasyonlar", exact: true });
const rowOf = (page: Page, name: string) => grid(page).getByRole("row").filter({ hasText: name });
// React Aria's grid owns keyboard focus: enter the switch through its row instead
// of focusing the nested native input while the grid still owns the row.
async function pressSwitch(toggle: Locator) {
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toHaveAttribute("aria-readonly", "true");
  const page = toggle.page();
  if (hasTouchInput(page)) {
    await activate(toggle);
  } else {
    const row = grid(page).getByRole("row").filter({ has: toggle });
    await row.focus();
    await expect(row).toBeFocused();
    // Left from a row enters its last cell (the switch) in this LTR grid.
    await page.keyboard.press("ArrowLeft");
    await expect(toggle).toBeFocused();
    await page.keyboard.press("Space");
  }
}
const switchOf = (page: Page, name: string) =>
  page.getByRole("switch", { name: `${name} otomasyonunu aç veya kapat`, exact: true });
const tabNamed = (page: Page, name: string) =>
  page.getByRole("tab", { name: new RegExp(`^${name}( \\d+)?$`) });
const triggerText = (trigger: { kind: string; offsetDays: number }) =>
  `${trigger.kind === "entitlement_expiring" ? "Paketin süresi yaklaşınca" : "Üye etkin değilken"}, ${trigger.offsetDays} gün`;
const actionText = (action: { kind: string; text?: string }) =>
  action.kind === "followup" ? `Görev: ${action.text}` : "Gelen kutusu uyarısı";
const jobText = { succeeded: "Tamamlandı", failed: "Başarısız" } as const;
const readOps = (state: { reads: { operation: string; key: Record<string, unknown> }[] }) =>
  state.reads.filter((read) => read.operation === "automation_save_v1");

test("[otomasyon-B01] dizin satırları, sekme sayaçları, alt bilgi ve uyarı yalnız okunan değerlerden gelir", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await expect(grid(page)).toBeVisible();
  await expect(grid(page).getByRole("row")).toHaveCount(expected.rows.length + 1);
  for (const row of expected.rows) {
    const cells = rowOf(page, row.name);
    await expect(cells).toContainText(row.segment);
    await expect(cells).toContainText(triggerText(row.trigger));
    await expect(cells).toContainText(actionText(row.action));
    await expect(cells).toContainText(jobText[row.lastJob]);
    // recent_jobs bugün created_at taşımaz: saat uydurulmaz.
    await expect(cells).not.toContainText(row.at);
    await expect(switchOf(page, row.name)).toBeChecked({ checked: row.enabled });
  }
  await expect(tabNamed(page, "Otomasyonlar")).toHaveText(
    `Otomasyonlar${expected.counts.automations}`,
  );
  await expect(tabNamed(page, "Segmentler")).toHaveText(`Segmentler${expected.counts.segments}`);
  const tabList = page.getByRole("tablist", { name: "Otomasyon bölümleri" });
  await expect
    .poll(() =>
      tabList.evaluate((list) => {
        const bounds = list.getBoundingClientRect();
        return [...list.querySelectorAll("[role=tab]")].map((tab) => {
          const rect = tab.getBoundingClientRect();
          return Math.max(bounds.left - rect.left, rect.right - bounds.right, 0);
        });
      }),
    )
    .toEqual([0, 0, 0]);
  await expect(
    page.getByText(`${expected.counts.automations} otomasyon, ${expected.counts.enabled} açık`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("status")).toContainText(
    `${expected.counts.retryableJobs} iş yeniden denenebilir.`,
  );
  const first = readOps(state)[0]!;
  expect(first.key).toMatchObject({ scope: { kind: "center" } });
  expect(first.key).not.toHaveProperty("discovery");
  expect(state.writes).toHaveLength(0);
  await activate(page.getByRole("button", { name: "Son işlere git", exact: true }));
  await expect(tabNamed(page, "Son işler")).toHaveAttribute("aria-selected", "true");
});

test("[otomasyon-B01] son iş zamanı yalnız recent_jobs created_at verirse merkez saatinde görünür", async ({
  page,
}) => {
  await mockAutomation(page, { recentJobTimes: true });
  for (const row of expected.rows) await expect(rowOf(page, row.name)).toContainText(row.at);
});

test("[otomasyon-B01] retry yapılamayan fikstürde uyarı ve sayaç çizilmez", async ({ page }) => {
  await mockAutomation(page, { mode: "no-retry" });
  await expect(grid(page)).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByText(/iş yeniden denenebilir/)).toHaveCount(0);
});

test("[otomasyon-B02] anahtar onaysız anında yazar, gerçek sürümü kullanır ve okuyup bildirir", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  const debt = state.automations.find((row) => row.id === ids.automations.debt)!;
  const original = structuredClone(debt.definition);
  const toggle = switchOf(page, "Borç hatırlatması");
  await expect(toggle).not.toBeChecked();
  await pressSwitch(toggle);
  await expect(page.getByText("Borç hatırlatması açıldı", { exact: true })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    automation_id: ids.automations.debt,
    expected_version: 4,
    definition: { ...original, enabled: true },
  });
  expect(state.writes[0]).not.toHaveProperty("retry_job");
  await expect(toggle).toBeChecked();
  await expect(page.getByText("4 otomasyon, 4 açık", { exact: true })).toBeVisible();
  // Okuma tazeleme: yazıdan sonra dizin yeniden okunur ve sürüm artar.
  expect(debt.version).toBe(5);
  // Aynı anahtarı tekrar kapatmak ikinci, ayrı ve yeni sürümle yazılan işlemdir.
  await pressSwitch(toggle);
  await expect(page.getByText("Borç hatırlatması kapatıldı", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1]).toMatchObject({ expected_version: 5, definition: { enabled: false } });
  expect(state.writes[1]!.operation_key).not.toBe(state.writes[0]!.operation_key);
});

test("[otomasyon-B02] anahtar basılı değilken diğer satırlar ve sekmeler değişmez, yazma yoktur", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await expect(grid(page)).toBeVisible();
  await activate(tabNamed(page, "Segmentler"));
  await activate(tabNamed(page, "Otomasyonlar"));
  for (const row of expected.rows)
    await expect(switchOf(page, row.name)).toBeChecked({ checked: row.enabled });
  expect(state.writes).toHaveLength(0);
});

test("[otomasyon-B03] kayıp yanıt aynı işlem anahtarıyla kurtarılır ve ikinci yazma olmaz", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { unknownWrite: true });
  const toggle = switchOf(page, "Borç hatırlatması");
  await pressSwitch(toggle);
  const check = page.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true });
  await expect(check).toBeVisible();
  // Sonuç doğrulanana kadar başka anahtar basılamaz.
  await expect(switchOf(page, "Paket bitişi hatırlatması")).toHaveAttribute(
    "aria-readonly",
    "true",
  );
  expect(state.writes).toHaveLength(1);
  const key = state.writes[0]!.operation_key as string;
  await activate(check);
  await expect(page.getByText("Borç hatırlatması açıldı", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.receipts.get(key)).toMatchObject({ operation: "automation_save_v1" });
  await expect(toggle).toBeChecked();
  await expect(switchOf(page, "Paket bitişi hatırlatması")).not.toHaveAttribute(
    "aria-readonly",
    "true",
  );
  // The final Axe scan must measure the unlocked tabs, not their opacity transition.
  for (const tab of ["Segmentler", "Son işler"]) {
    await expect(tabNamed(page, tab)).toBeEnabled();
    await expect(tabNamed(page, tab)).toHaveCSS("opacity", "1");
  }
});

test("[otomasyon-B03] yazı onaylandı ama okuma düşerse kayıtlı-okunmadı kilidi okuma bitince açılır", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { unreadAfterWrite: true });
  const toggle = switchOf(page, "Borç hatırlatması");
  await pressSwitch(toggle);
  await expect(
    page.getByText("İşlem kaydedildi, güncel sonuç henüz okunamadı. Yalnız sonucu yeniden oku.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await expect(switchOf(page, "Paket bitişi hatırlatması")).toHaveAttribute(
    "aria-readonly",
    "true",
  );
  await activate(page.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(toggle).toBeChecked();
  await expect(switchOf(page, "Paket bitişi hatırlatması")).not.toHaveAttribute(
    "aria-readonly",
    "true",
  );
  expect(state.writes).toHaveLength(1);
});

test("[otomasyon-B04] boş kapsam tablo içinde boş durumu ve sıfır sayımı gösterir, yazma denetimi çizmez", async ({
  page,
}) => {
  await mockAutomation(page, { mode: "empty" });
  await expect(
    grid(page).getByText("Bu kapsamda görünür kayıt yok.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("0 otomasyon, 0 açık", { exact: true })).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await activate(tabNamed(page, "Son işler"));
  const history = page.getByRole("grid", { name: "Son işler", exact: true });
  await expect(history.getByText("Bu kapsamda görünür kayıt yok.", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Son işler", exact: true })).toHaveCount(0);
});

test("[otomasyon-B04] yükleme görünümü okuma bitene kadar tablo ve anahtar çizmez", async ({
  page,
}) => {
  const controls = await mockAutomation(page, { hold: true });
  await expect(page.getByRole("heading", { name: "Otomasyon", exact: true })).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByRole("progressbar", { name: "Yükleniyor" })).toBeVisible();
  controls.release();
  await expect(grid(page)).toBeVisible();
});

test("[otomasyon-B04] okuma hatası yalnız okumayı yeniden dener ve yazma yapmaz", async ({
  page,
}) => {
  const controls = await mockAutomation(page, { mode: "error" });
  await expect(
    page.getByText("Otomasyon kaynağı okunamadı. Güncel yetkili kaynağı yeniden oku.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
  controls.setMode("default");
  await activate(page.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expect(grid(page)).toBeVisible();
  await expect(rowOf(page, "Borç hatırlatması")).toBeVisible();
  expect(controls.state.writes).toHaveLength(0);
});

for (const mode of ["forbidden", "starter"] as const)
  test(`[otomasyon-B04] ${mode} durumu satır göstermez, anahtar çizmez ve ekleme kapalıdır`, async ({
    page,
  }) => {
    const { state } = await mockAutomation(page, { mode });
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
    await expect(grid(page)).toHaveCount(0);
    await expect(page.getByRole("switch")).toHaveCount(0);
    const add = page.getByRole("button", { name: "Otomasyon ekle", exact: true });
    // Yetkisiz kullanıcıya ekleme hiç sunulmaz; plan dışı merkezde görünür ama kapalıdır.
    if (mode === "starter") await expect(add).toBeDisabled();
    else await expect(add).toHaveCount(0);
    expect(state.writes).toHaveLength(0);
  });

test("[otomasyon-B05] Düzenle satırın kaydını çekmecede açar, desteklenmeyen kontroller etkisizdir ve vazgeçmek yazmaz", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await activate(
    rowOf(page, "Hak azalınca takip görevi").getByRole("button", { name: "Düzenle", exact: true }),
  );
  const sheet = page.getByRole("dialog");
  await expect(
    sheet.getByRole("heading", { name: "Otomasyonu düzenle", exact: true }),
  ).toBeVisible();
  await expect(sheet.getByLabel("Otomasyon adı", { exact: true })).toHaveValue(
    "Hak azalınca takip görevi",
  );
  await expect(sheet.getByLabel("Gün eşiği", { exact: true })).toHaveValue("3");
  await expect(sheet.getByLabel("Görev metni", { exact: true })).toHaveValue(
    "Paket yenilemesi için ara",
  );
  const trigger = sheet.getByLabel("Ne zaman", { exact: true });
  // XREQ-089: segment triggers, e-mail and the versioned delete are native controls now.
  await expect(trigger.getByRole("option", { name: "Üye segmente girdiğinde" })).toBeEnabled();
  await expect(
    trigger.getByRole("option", { name: "Segmentteyken, haftada en çok bir kez" }),
  ).toBeEnabled();
  await expect(
    sheet
      .getByLabel("Ne yapar", { exact: true })
      .getByRole("option", { name: "Üyeye e-posta gönder" }),
  ).toBeEnabled();
  await expect(sheet.getByLabel("Görev sorumlusu", { exact: true })).toBeEnabled();
  await expect(
    sheet.getByRole("button", { name: "Otomasyonu sil", exact: true }),
  ).not.toHaveAttribute("aria-disabled");
  expect(state.writes).toHaveLength(0);
  await expect(sheet.getByRole("switch", { name: "Açık", exact: true })).toBeVisible();
  // On touch devices React Aria keeps the modal hidden (opacity 0) until the
  // virtual keyboard settles after the name field takes focus.
  for (const slot of ["sheet-overlay", "sheet-content"]) {
    await expect(page.locator(`[data-slot="${slot}"]`)).toHaveCSS("opacity", "1");
  }
  expect((await scanAccessibility(page, "automation-edit-sheet")).violations).toEqual([]);
  await activate(sheet.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(sheet).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

test("[otomasyon-B05] yeni otomasyon incelemeyle kapalı kaydedilir ve dizin yeni satırı okur", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await activate(page.getByRole("button", { name: "Otomasyon ekle", exact: true }));
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Otomasyon adı", { exact: true }).fill("Yeni takip");
  await sheet.getByLabel("Segment", { exact: true }).selectOption(ids.segments.low);
  await sheet.getByLabel("Ne zaman", { exact: true }).selectOption("weekly");
  await expect(sheet.getByLabel("Gün eşiği", { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel("Hazırlık şablonu", { exact: true })).toHaveCount(0);
  const action = sheet.getByLabel("Ne yapar", { exact: true });
  await expect(
    action.getByRole("option", { name: "Yönetici için takip görevi oluştur", exact: true }),
  ).toBeEnabled();
  await action.selectOption({ label: "Yönetici için takip görevi oluştur" });
  await sheet.getByLabel("Görev metni", { exact: true }).fill("Üyeyle görüş");
  await expect(sheet.getByRole("checkbox", { name: /Tanımı ve etkilerini/ })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  await activate(sheet.getByRole("button", { name: "Kaydet", exact: true }));
  await expect(
    page.getByText("İşlem kaydedildi; güncel kayıt okundu.", { exact: true }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    definition: {
      name: "Yeni takip",
      enabled: false,
      segment_id: ids.segments.low,
      trigger: { kind: "weekly" },
      action: { kind: "create_followup", template_key: "Üyeyle görüş" },
    },
  });
  expect(state.writes[0]).not.toHaveProperty("expected_version");
  await expect(sheet).toHaveCount(0);
  await expect(rowOf(page, "Yeni takip")).toContainText("Görev: Üyeyle görüş");
  await expect(switchOf(page, "Yeni takip")).not.toBeChecked();
});

test("[otomasyon-B06] Şimdi çalıştır önizlemeyi okur, onayla run_now yazar ve sonucu yeniden okur", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  const runs = grid(page).getByRole("button", { name: "Şimdi çalıştır", exact: true });
  await expect(runs).toHaveCount(expected.rows.length);
  await activate(
    rowOf(page, "Hak azalınca takip görevi").getByRole("button", {
      name: "Şimdi çalıştır",
      exact: true,
    }),
  );
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: "Şimdi çalıştır", exact: true })).toBeVisible();
  await expect(dialog).toContainText("şu an 3 üye eşleşiyor");
  await expect(dialog).toContainText("Deniz Kaya");
  await expect(dialog).toContainText("Görev açılacak");
  await expect(dialog).toContainText("Atlanacak: Son 7 günde işlendi");
  expect(state.writes).toHaveLength(0);
  expect((await scanAccessibility(page, "automation-run-preview")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "2 üye için çalıştır", exact: true }));
  await expect(
    page.getByText("Hak azalınca takip görevi çalıştırıldı, 2 üye", { exact: true }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    automation_id: ids.automations.lowFollowup,
    expected_version: 2,
    run_now: { preview_fingerprint: "a".repeat(64) },
  });
  // Running does not enable or change the definition.
  await expect(switchOf(page, "Hak azalınca takip görevi")).toBeChecked();
});

test("[otomasyon-B06b] çalıştırılamayan otomasyonda neden gösterilir ve yazma yapılmaz", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { runPreview: "blocked" });
  await activate(
    rowOf(page, "Borç hatırlatması").getByRole("button", { name: "Şimdi çalıştır", exact: true }),
  );
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: "Çalıştırılamaz", exact: true })).toBeVisible();
  await expect(dialog).toContainText("Bu otomasyonun segmenti silinmiş.");
  await expect(dialog.getByRole("button", { name: /üye için çalıştır/ })).toHaveCount(0);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

test("[otomasyon-B06c] Otomasyonu sil onay ister, sürümlü siler ve satır dizinden kalkar", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await activate(
    rowOf(page, "Borç hatırlatması").getByRole("button", { name: "Düzenle", exact: true }),
  );
  const sheet = page.getByRole("dialog");
  await activate(sheet.getByRole("button", { name: "Otomasyonu sil", exact: true }));
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Borç hatırlatması silinecek. Geçmiş işler kayıtta kalır.");
  expect(state.writes).toHaveLength(0);
  await activate(confirm.getByRole("button", { name: "Otomasyonu sil", exact: true }));
  await expect(page.getByText("Otomasyon silindi", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    automation_id: ids.automations.debt,
    expected_version: 4,
    delete: true,
  });
  await expect(rowOf(page, "Borç hatırlatması")).toHaveCount(0);
});

test("[otomasyon-B07] çok sayfalı dizin kesin toplam ve açık sayısı iddia etmez; kapsam geneli yeniden deneme sayısı kalır", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { mode: "paged" });
  await expect(grid(page).getByRole("row")).toHaveCount(3);
  await expect(page.getByText(/\d+ otomasyon, \d+ açık/)).toHaveCount(0);
  // WF16: automation_queue_summary.retry_available is scope-wide, so it stays exact while paging.
  await expect(page.getByText(/iş yeniden denenebilir/)).toBeVisible();
  await expect(tabNamed(page, "Otomasyonlar")).toHaveText("Otomasyonlar");
  const next = page.getByRole("button", { name: "Sonraki", exact: true });
  await activate(next);
  await expect(rowOf(page, "Borç hatırlatması")).toBeVisible();
  await activate(page.getByRole("button", { name: "Önceki", exact: true }));
  await expect(rowOf(page, "Paket bitişi hatırlatması")).toBeVisible();
  await activate(next);
  await expect(rowOf(page, "Borç hatırlatması")).toBeVisible();
  expect(readOps(state).some((read) => "cursor" in read)).toBe(true);
  await expect(page.getByText(/\d+ otomasyon, \d+ açık/)).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

test("Otomasyon tabloları ortak sayfalamada en fazla on kayıt gösterir", async ({ page }) => {
  const { state } = await mockAutomation(page, { navigate: false });
  const id = (value: number) => `019ab7c0-0000-7000-8000-${String(value).padStart(12, "0")}`;
  const automation = state.automations[0]!;
  const segment = state.segments[0]!;
  for (let index = 0; index < 7; index++) {
    state.automations.push({
      ...automation,
      id: id(300 + index),
      definition: { ...automation.definition, name: `Sentetik otomasyon ${index + 1}` },
    });
  }
  for (let index = 0; index < 6; index++) {
    state.segments.push({ ...segment, id: id(400 + index), name: `Sentetik segment ${index + 1}` });
  }
  automation.runs = Array.from({ length: 6 }, (_, index) => ({
    run_id: id(500 + index),
    automation_id: automation.id,
    automation_name: automation.definition.name,
    automation_version: automation.version,
    center_id: studioIds.center,
    initiator_kind: "automation",
    initiator_person_id: null,
    initiator_display_name: null,
    created_at: automationNow,
    state: "succeeded",
    job_count: 1,
    target_count: 1,
    succeeded_count: 1,
    failed_count: 0,
    cancelled_count: 0,
    in_progress_count: 0,
    retry_available_count: 0,
    email_accepted_count: 0,
    email_delivered_count: 0,
  }));
  await restoreAuthState(page);
  await openAutomation(page);

  for (const [label, lastPageCount, lastRecord] of [
    ["Otomasyonlar", 1, "Sentetik otomasyon 7"],
    ["Segmentler", 1, "Sentetik segment 6"],
    ["Son işler", 2, "Borç hatırlatması"],
  ] as const) {
    await activate(tabNamed(page, label));
    const table = page.getByRole("grid", { name: label, exact: true });
    const records = table.getByRole("row").filter({ has: page.getByRole("gridcell") });
    const pager = page.getByRole("navigation", { name: label, exact: true });
    const next = pager.getByRole("button", { name: "Sonraki", exact: true });
    const previous = pager.getByRole("button", { name: "Önceki", exact: true });
    await expect(records).toHaveCount(10);
    await expect(records.filter({ hasText: lastRecord })).toHaveCount(0);
    await expect(previous).toBeDisabled();
    await activate(next);
    await expect(records).toHaveCount(lastPageCount);
    await expect(records.filter({ hasText: lastRecord })).toHaveCount(1);
    await expect(next).toBeDisabled();
    await activate(previous);
    await expect(records).toHaveCount(10);
    await expect(records.filter({ hasText: lastRecord })).toHaveCount(0);
  }
  expect(state.writes).toHaveLength(0);
});

test("[otomasyon-B07] segmenti okunamayan hücre güvenli yer tutucu, son işi olmayan satır nötr metin gösterir", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { navigate: false });
  const debt = state.automations.find((row) => row.id === ids.automations.debt)!;
  debt.definition.segment_id = "019ab7c0-0000-7000-8000-000000000999";
  state.jobs = state.jobs.filter((job) => job.automation_id !== ids.automations.debt);
  await restoreAuthState(page);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await openAutomation(page);
  const row = rowOf(page, "Borç hatırlatması");
  await expect(row).toContainText("Segment bu listede yok");
  await expect(row).toContainText("Henüz çalışmadı");
});

test("[segment-S02] liste özeti sayıyı ve kullanan otomasyonları satırda verir; çekmece kaydetmeden önizler", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { listSummary: true });
  await activate(tabNamed(page, "Segmentler"));
  const segments = page.getByRole("grid", { name: "Segmentler", exact: true });
  const low = segments.getByRole("row").filter({ hasText: "Hakkı azalanlar" });
  await expect(low.getByRole("button", { name: "0 üye, eşleşmeleri göster" })).toBeVisible();
  await expect(segments.getByText("Kullanılmıyor").first()).toBeVisible();
  // Liste özeti satır başına ek okuma yapmaz.
  expect(
    state.reads.filter((read) => ["matches", "automations"].includes(String(read.key.discovery))),
  ).toHaveLength(0);
  await activate(page.getByRole("button", { name: "Segment ekle", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("yalnız aktif üyeler");
  await expect(sheet.getByRole("button", { name: "Kaydet", exact: true })).toBeDisabled();
  await sheet.getByLabel("Koşul ekle", { exact: true }).selectOption("debt");
  await expect(sheet).toContainText("0 üye");
  await expect
    .poll(() => state.reads.filter((read) => read.key.discovery === "preview").length)
    .toBeGreaterThan(1);
  const preview = state.reads.filter((read) => read.key.discovery === "preview").at(-1)!;
  expect(preview.key).toMatchObject({
    discovery: "preview",
    // Fikstür açık merkezi ayrıca doğrular.
    execution_center_id: expect.any(String),
    definition: {
      all: [
        { field: "active_student", operator: "eq", value: true },
        { field: "has_open_debt", operator: "eq", value: true },
      ],
    },
  });
  expect(state.writes).toHaveLength(0);
  expect((await scanAccessibility(page, "segment-preview-sheet")).violations).toEqual([]);
});

test("[son-isler-J02] elle çalıştırma çalışma satırında başlatan adıyla görünür; Ayrıntı diyaloğu yalnız o çalışmanın işlerini okur", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  const visiblePerson = automationFixtureRunTargets[0]!;
  state.studio.people.push({
    id: visiblePerson.person_id,
    display_name: visiblePerson.display_name,
    version: 1,
    relationships: [],
    discipline_relationships: [],
  });
  await activate(
    rowOf(page, "Hak azalınca takip görevi").getByRole("button", {
      name: "Şimdi çalıştır",
      exact: true,
    }),
  );
  const dialog = page.getByRole("alertdialog");
  await activate(dialog.getByRole("button", { name: "2 üye için çalıştır", exact: true }));
  await expect(dialog).toHaveCount(0);
  await activate(tabNamed(page, "Son işler"));
  const runs = page.getByRole("grid", { name: "Son işler", exact: true });
  const run = runs
    .getByRole("row")
    .filter({ has: page.getByRole("gridcell", { name: "Ayşe Yılmaz, elle", exact: true }) });
  await expect(run).toContainText("Ayşe Yılmaz");
  await expect(run).toContainText("Sürüyor");
  // Takip görevi e-posta göndermez: kabul ve teslim oranı uydurulmaz.
  await expect(run.getByRole("gridcell", { name: "–", exact: true })).toHaveCount(2);
  await activate(run.getByRole("button", { name: /^Ayrıntı, Hak azalınca takip görevi/ }));
  const details = page.getByRole("dialog", { name: "İş ayrıntısı" });
  await expect(details).toBeVisible();
  await expect(details.getByText("Ayşe Yılmaz, elle", { exact: false })).toBeVisible();
  await expect(details.getByRole("listitem")).toHaveCount(2);
  await expect(details.getByText(visiblePerson.display_name, { exact: true })).toBeVisible();
  await expect(details.getByText("Üye 2", { exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: /yeniden dene/i })).toHaveCount(0);
  const detail = state.reads.filter((read) => read.key.discovery === "jobs").at(-1)!;
  expect(detail.key).toMatchObject({ discovery: "jobs", state: "all" });
  expect(detail.key.run_id).toEqual(expect.any(String));
  expect(detail.key.run_id).toBe(
    state.automations.find((record) => record.id === ids.automations.lowFollowup)?.runs?.[0]
      ?.run_id,
  );
  expect(
    state.reads.some((read) => read.key.discovery === "runs" && read.key.state === "all"),
  ).toBe(true);
  expect((await scanAccessibility(page, "automation-runs")).violations).toEqual([]);
  await activate(details.getByRole("button", { name: "Kapat", exact: true }));
  await expect(details).toHaveCount(0);
  await expect(runs).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test("Son işler eski iş araması sürerken çalışmayı gösterir ve bağlı işlerden boş sayfa üretmez", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await activate(
    rowOf(page, "Hak azalınca takip görevi").getByRole("button", {
      name: "Şimdi çalıştır",
    }),
  );
  await activate(
    page.getByRole("alertdialog").getByRole("button", {
      name: "2 üye için çalıştır",
    }),
  );
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const run = state.automations.find((item) => item.id === ids.automations.lowFollowup)?.runs?.[0];
  const nativeJob = state.jobs.find((job) => job.run_id === run?.run_id);
  if (!run || !nativeJob) throw Error("Missing synthetic run");
  run.job_count = 25;
  run.target_count = 25;
  run.in_progress_count = 25;
  state.jobs = Array.from({ length: 25 }, (_, index) => ({
    ...nativeJob,
    id: `019ab7c0-0000-7000-8000-${String(700 + index).padStart(12, "0")}`,
  }));

  let releaseScan!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseScan = resolve;
  });
  const endpoint = "**/functions/v1/backend-v1/management_state_get_v1";
  await page.route(endpoint, async (route) => {
    const request = route.request().postDataJSON();
    if (request.page?.cursor === "jobs-page-10") await pending;
    await route.fallback();
  });
  const scan = page.waitForResponse(
    (response) =>
      response.url().endsWith("/management_state_get_v1") &&
      response.request().postDataJSON().page?.cursor === "jobs-page-10",
  );
  await activate(tabNamed(page, "Son işler"));
  const history = page.getByRole("grid", { name: "Son işler", exact: true });
  try {
    await expect(history).toContainText("Hak azalınca takip görevi");
    await expect(history).toContainText("Sürüyor");
  } finally {
    releaseScan();
  }
  await scan;
  await expect(history.getByRole("row").filter({ has: page.getByRole("gridcell") })).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Son işler", exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
});

test("a historical run keeps its email acceptance and delivery after its definition changes", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { navigate: false });
  const task = state.automations.find(
    (automation) => automation.id === ids.automations.lowFollowup,
  )!;
  const run = {
    run_id: "019ab7c0-0000-7000-8000-000000000910",
    automation_id: task.id,
    automation_name: task.definition.name,
    automation_version: task.version - 1,
    center_id: studioIds.center,
    initiator_kind: "automation" as const,
    initiator_person_id: null,
    initiator_display_name: null,
    created_at: automationNow,
    state: "succeeded" as const,
    job_count: 2,
    target_count: 2,
    succeeded_count: 2,
    failed_count: 0,
    cancelled_count: 0,
    in_progress_count: 0,
    retry_available_count: 0,
    email_accepted_count: 2,
    email_delivered_count: 1,
  };
  task.runs = [run];
  await restoreAuthState(page);
  await openAutomation(page);
  await activate(tabNamed(page, "Son işler"));
  const row = page
    .getByRole("grid", { name: "Son işler", exact: true })
    .getByRole("row")
    .filter({ hasText: task.definition.name })
    .filter({ hasText: "teslim bekleniyor" });
  await expect(row.getByRole("gridcell", { name: "2 / 2", exact: true })).toBeVisible();
  await expect(row.getByRole("gridcell", { name: /1 \/ 2.*teslim bekleniyor/ })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("WF16 unused segment deletion is confirmed and read back; an in-use segment stays guarded", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { listSummary: true });
  await activate(tabNamed(page, "Segmentler"));
  const segments = page.getByRole("grid", { name: "Segmentler", exact: true });
  const segmentRow = (name: string) => segments.getByRole("row").filter({ hasText: name });
  const sheet = page.getByRole("dialog");
  const remove = sheet.getByRole("button", { name: "Segmenti sil", exact: true });
  await activate(segmentRow("Hakkı azalanlar").getByRole("button", { name: "Düzenle" }));
  await expect(remove).toBeDisabled();
  await activate(sheet.getByRole("button", { name: "Vazgeç", exact: true }));
  const unused = state.segments.find((item) => item.id === ids.segments.creditLow)!;
  const before = structuredClone(unused);
  await activate(segmentRow(unused.name).getByRole("button", { name: "Düzenle" }));
  await activate(remove);
  const confirm = page.getByRole("alertdialog", { name: "Segmenti sil" });
  await expect(confirm).toContainText(before.name);
  expect(state.writes).toHaveLength(0);
  await activate(confirm.getByRole("button", { name: "Segmenti sil", exact: true }));
  await expect(sheet).toHaveCount(0);
  await expect(segmentRow(before.name)).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    segment_id: before.id,
    expected_version: before.version,
    name: before.name,
    definition: before.definition,
    delete: true,
  });
  expect(
    state.reads.some(
      ({ operation, key }) => operation === "segment_save_v1" && key.segment_id === before.id,
    ),
  ).toBe(true);
});

test("WF16 email effect shows distinct permissions and the published local cutoff", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { listSummary: true, emailEffects: true });
  await activate(tabNamed(page, "Segmentler"));
  await activate(page.getByRole("button", { name: "Segment ekle", exact: true }));
  const segment = page.getByRole("dialog", { name: "Segment ekle" });
  await expect(segment).toContainText("Sentetik izin kapalı · e-posta izni yok");
  await expect(segment).toContainText("Sentetik izin belirsiz · e-posta izni doğrulanamıyor");
  await activate(segment.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(segment).toHaveCount(0);
  await activate(tabNamed(page, "Otomasyonlar"));
  await activate(page.getByRole("button", { name: "Otomasyon ekle", exact: true }));
  const automation = page.getByRole("dialog", { name: "Otomasyon ekle" });
  await expect(automation).toContainText(
    /Sentetik sessiz saat için sessiz saat bitişi.*15:00.*Europe\/Istanbul/,
  );
  expect(
    state.reads.some(({ key }) => key.discovery === "preview" && key.include_email_effect === true),
  ).toBe(true);
  expect(
    state.reads.some(({ key }) => key.discovery === "matches" && key.include_email_effect === true),
  ).toBe(true);
  await activate(automation.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(automation).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

test("WF16 retries all eligible failed run rows once with the server fingerprint", async ({
  page,
}) => {
  const { state } = await mockAutomation(page);
  await activate(
    rowOf(page, "Hak azalınca takip görevi").getByRole("button", { name: "Şimdi çalıştır" }),
  );
  await activate(
    page.getByRole("alertdialog").getByRole("button", { name: "2 üye için çalıştır" }),
  );
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const automation = state.automations.find((item) => item.id === ids.automations.lowFollowup)!;
  const run = automation.runs![0]!;
  const jobs = state.jobs.filter((job) => job.run_id === run.run_id);
  for (const job of jobs) Object.assign(job, { state: "failed", retry_available: true });
  const completed = Array.from({ length: 10 }, (_, index) => ({
    ...jobs[0]!,
    id: `019ab7c0-0000-7000-8000-${String(903 + index).padStart(12, "0")}`,
    state: "succeeded" as const,
    retry_available: false,
  }));
  state.jobs = [
    jobs[0]!,
    ...completed,
    jobs[1]!,
    ...state.jobs.filter((job) => job.run_id !== run.run_id),
  ];
  Object.assign(run, {
    state: "partial",
    job_count: 12,
    target_count: 12,
    succeeded_count: 10,
    failed_count: 2,
    retry_available_count: 2,
    in_progress_count: 0,
  });
  await activate(tabNamed(page, "Son işler"));
  const currentRun = page.getByRole("row").filter({
    has: page.getByRole("gridcell", { name: "Ayşe Yılmaz, elle", exact: true }),
  });
  await activate(currentRun.getByRole("button", { name: /^Ayrıntı, Hak azalınca takip görevi/ }));
  const details = page.getByRole("dialog", { name: "İş ayrıntısı" });
  await expect(
    details.getByRole("list").filter({ hasText: "Başarılı" }).getByRole("listitem"),
  ).toHaveCount(10);
  await activate(details.getByRole("button", { name: "Başarısız satırları yeniden dene" }));
  const confirm = page.getByRole("alertdialog", { name: "Başarısız satırları yeniden dene" });
  expect(state.writes).toHaveLength(1);
  await expect(confirm).toContainText("yeniden denenebilir 2 başarısız satır");
  await activate(confirm.getByRole("checkbox"), "Space");
  await activate(
    confirm.getByRole("button", { name: "Başarısız satırları yeniden dene", exact: true }),
  );
  await expect(confirm).toContainText("İşlem kaydedildi; güncel kayıt okundu.");
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1]).toMatchObject({
    automation_id: automation.id,
    expected_version: automation.version,
    retry_run: { run_id: run.run_id, preview_fingerprint: "b".repeat(64) },
  });
  expect(state.writes[1]).not.toHaveProperty("retry_job");
  expect(jobs.map((job) => job.state)).toEqual(["pending", "pending"]);
  expect(completed.every((job) => job.state === "succeeded")).toBe(true);
  expect(
    state.jobs.filter((job) => job.run_id !== run.run_id && job.state === "failed"),
  ).not.toHaveLength(0);
  const reads = state.reads.filter(
    ({ key }) => key.run_id === run.run_id && key.include_retry_fingerprint,
  );
  expect(reads.length).toBeGreaterThan(1);
  expect(reads.every(({ key }) => !key.interval)).toBe(true);
  await activate(confirm.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(confirm).toHaveCount(0);
  await activate(details.getByRole("button", { name: "Kapat", exact: true }));
  await expect(details).toHaveCount(0);
});

test("prepared automation keeps its event trigger and requires fresh approval after changing action", async ({
  page,
}) => {
  const { state } = await mockAutomation(page, { listSummary: true });
  await activate(page.getByRole("button", { name: "Otomasyon ekle", exact: true }));
  const drawer = page.getByRole("dialog", { name: "Otomasyon ekle" });
  const action = drawer.getByLabel("Ne yapar", { exact: true });
  const trigger = drawer.getByLabel("Ne zaman", { exact: true });
  const approval = drawer.getByRole("checkbox", {
    name: "Tanımı ve etkilerini inceledim, kaydetmeyi onaylıyorum.",
    exact: true,
  });
  const save = drawer.getByRole("button", { name: "Kaydet", exact: true });

  await drawer.getByLabel("Otomasyon adı", { exact: true }).fill("Hazırlanmış takip");
  await action.selectOption("inbox");
  await drawer
    .getByLabel("Hazırlık şablonu", { exact: true })
    .selectOption("center:package-ending-reminder");
  await expect(trigger).toHaveValue("entitlement_expiring");
  await activate(approval, "Space");
  await expect(approval).toBeChecked();

  await action.selectOption("followup");
  await expect(trigger).toHaveValue("entitlement_expiring");
  await expect(drawer.getByLabel("Gün eşiği", { exact: true })).toHaveValue("7");
  await expect(approval).not.toBeChecked();
  await drawer.getByLabel("Görev metni", { exact: true }).fill("Üyeyle görüş");
  await activate(save);
  await expect(drawer).toContainText("Kaydetmeden önce tanımı ve etkilerini inceleyip onayla.");
  expect(state.writes).toHaveLength(0);

  await activate(approval, "Space");
  await activate(save);
  await expect(drawer).toContainText("İşlem kaydedildi; güncel kayıt okundu.");
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    definition: {
      enabled: false,
      trigger: { kind: "entitlement_expiring", offset_days: 7 },
      action: { kind: "create_followup", channel: "in_app", template_key: "Üyeyle görüş" },
    },
  });
  await activate(drawer.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(drawer).toHaveCount(0);
});
