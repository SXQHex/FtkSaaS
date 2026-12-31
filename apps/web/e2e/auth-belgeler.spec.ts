import type { Page } from "@playwright/test";
import { clickWorkspaceLink } from "./auth-fixture.js";
import { activate, closeWithDevice } from "./device-input.js";
import { digitalDocument, draftFile, mockDocumentsTarget } from "./documents-fixture.js";
import { lockShots } from "./lock-shot.js";
import { requestsFor, uid } from "./pro-completion-fixture.js";
import { returnToStalePage } from "./stale-return.js";
import { expect, test } from "./test.js";

const row = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });

test("belge, kabul ve taslak yayını hedefteki bilgilerle tek ekranda izlenir", async ({ page }) => {
  const fixture = await mockDocumentsTarget(page);
  await expect(row(page, "Kayıt ve katılım şartları")).toContainText(
    /Satış.*Rezervasyon.*v3.*12 Eki.*8 \/ 10.*Yayında/,
  );
  await expect(row(page, "Atölye katılım şartları")).toContainText("Taslak");
  await expect(page.getByText("3 belge yayında, 1 taslak", { exact: true })).toBeVisible();

  await activate(page.getByRole("tab", { name: /Kabul durumu/ }));
  await expect(page.getByText("5 kayıt gösteriliyor", { exact: true })).toBeVisible();
  // Kabul edilen eski sürümün numarası belgenin sürüm listesinden gelir.
  await expect(row(page, "Onur Çelik")).toContainText("Eski sürümü kabul etti (v2)");
  await expect(row(page, "Ece Mutlu")).toContainText("Eski sürümü kabul etti (v1)");
  await expect(row(page, "Kerem Zorlu")).toContainText("Bekliyor");
  await activate(page.getByRole("radio", { name: "Tümü", exact: true }));
  await expect(page.getByText("30 kayıt gösteriliyor", { exact: true })).toBeVisible();

  await activate(page.getByRole("tab", { name: "Belgeler", exact: true }));
  await activate(row(page, "Atölye katılım şartları"));
  const sheet = page.getByRole("dialog");
  await activate(sheet.getByRole("checkbox", { name: "Rezervasyon", exact: true }), "Space");
  await activate(sheet.getByRole("button", { name: "Etkiyi göster", exact: true }));
  const impact = sheet.getByRole("list", { name: "Yayın etkisi" }).getByRole("listitem");
  // Basılan düğme kapanınca odak panelde kalır; klavyeyle devam edilir ve Escape çalışır.
  await expect(sheet.getByRole("heading", { name: "Yayın etkisi", exact: true })).toBeFocused();
  await expect(impact.nth(0)).toContainText("10 / 10");
  await expect(impact.nth(1)).toContainText("22");
  await expect(impact.nth(2)).toContainText("14:35");
  await activate(sheet.getByRole("checkbox", { name: "Etkiyi okudum", exact: true }), "Space");
  await activate(sheet.getByRole("button", { name: "Yayınla", exact: true }));
  await expect(page.getByText("Atölye katılım şartları yayınlandı", { exact: true })).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("4 belge yayında, 0 taslak", { exact: true })).toBeVisible();
  await expect(row(page, "Atölye katılım şartları")).toContainText("0 / 10");
  expect(requestsFor(fixture.requests, "document_version_publish_v1")).toHaveLength(1);
});

test("dijital metin katalogdan yeni sürüme taşınır, değişen ya da süresi dolan etki yeniden istenir", async ({
  page,
}) => {
  const fixture = await mockDocumentsTarget(page, { digital: true });
  await activate(page.getByRole("tab", { name: "İçerik kataloğu", exact: true }));
  await expect(row(page, "Gizlilik bildirimi")).toContainText(/Uygulama.*r2.*Yayında/);
  await activate(row(page, "Gizlilik bildirimi"));
  const dialog = page.getByRole("dialog");
  const text = dialog.getByLabel("Metin", { exact: true });
  await expect(text).toHaveValue(digitalDocument.text!);
  const revised = `${digitalDocument.text} Sentetik ek madde.`;
  await text.fill(revised);
  await activate(dialog.getByRole("button", { name: "Yeni sürüm hazırla", exact: true }));

  await expect(dialog.getByRole("list", { name: "Sürüm geçmişi" })).toContainText(
    /v2.*1 Eki 2026.*v1.*2 Haz 2026/,
  );
  await expect(dialog.getByRole("radio", { name: "Dijital metin", exact: true })).toBeDisabled();
  await expect(text).toHaveValue(revised);
  const preview = dialog.getByRole("button", { name: "Etkiyi göster", exact: true });
  const impact = dialog.getByRole("list", { name: "Yayın etkisi" });
  await activate(preview);
  await expect(impact).toBeVisible();
  await text.fill(`${revised} Bir madde daha.`);
  await expect(dialog.getByText("Bilgiler değişti. Etkiyi yeniden göster.")).toBeVisible();
  await expect(impact).toHaveCount(0);
  await activate(preview);
  await expect(impact).toBeVisible();
  await page.clock.setFixedTime("2026-11-04T11:34:36Z");
  await expect(dialog.getByText("Önizlemenin süresi doldu. Etkiyi yeniden göster.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Yayınla", exact: true })).toHaveCount(0);
  await expect(dialog.locator(":focus")).toHaveCount(1);
  const requests = requestsFor(fixture.requests, "document_publication_preview_v1");
  expect(requests).toHaveLength(2);
  expect(requests[0]!.r).toMatchObject({
    document_id: digitalDocument.id,
    version_label: "v3",
    digital_content: { name: "Gizlilik bildirimi", language: "tr", text: revised },
  });
  expect(requestsFor(fixture.requests, "document_version_publish_v1")).toHaveLength(0);
});

test("yayındaki belgenin yeni sürümü yayınlanınca çekmece kapanır, bildirim ve satır yenilenir", async ({
  page,
}) => {
  const fixture = await mockDocumentsTarget(page, { digital: true });
  await expect(row(page, "Gizlilik bildirimi")).toContainText(/v2.*1 Eki.*10 \/ 10/);
  await activate(row(page, "Gizlilik bildirimi"));
  const sheet = page.getByRole("dialog");
  await activate(sheet.getByRole("button", { name: "Yeni sürüm hazırla", exact: true }));
  const revised = `${digitalDocument.text} Sentetik ek madde.`;
  await sheet.getByLabel("Metin", { exact: true }).fill(revised);
  await activate(sheet.getByRole("button", { name: "Etkiyi göster", exact: true }));
  const publish = sheet.getByRole("button", { name: "Yayınla", exact: true });
  await expect(publish).toBeDisabled();
  await activate(sheet.getByRole("checkbox", { name: "Etkiyi okudum", exact: true }), "Space");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/document_version_publish_v1/, async (route) => {
    await held;
    await route.fallback();
  });
  await activate(publish);
  // Sunucu doğrulayana kadar panel açık kalır, düğme bekleme işareti gösterir ve odağı korur.
  const waiting = sheet.getByRole("button", { name: "Yayınla İşlem sürüyor", exact: true });
  await expect(waiting).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  const notice = page.getByText("Gizlilik bildirimi v3 yayınlandı", { exact: true });
  await expect(notice).toHaveCount(0);
  release();
  await expect(notice).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(row(page, "Gizlilik bildirimi")).toContainText(/v3.*4 Kas.*0 \/ 10.*Yayında/);
  await expect(notice).toHaveCount(0);
  await activate(row(page, "Gizlilik bildirimi"));
  await activate(sheet.getByRole("button", { name: "Yeni sürüm hazırla", exact: true }));
  await expect(sheet.getByLabel("Metin", { exact: true })).toHaveValue(revised);
  await activate(sheet.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(sheet).toHaveCount(0);
  const requests = requestsFor(fixture.requests, "document_version_publish_v1");
  expect(requests).toHaveLength(1);
  expect(requests[0]!.r).toMatchObject({
    document_id: digitalDocument.id,
    version_label: "v3",
    digital_content: { text: revised },
  });
});

test("yayındaki belge önce okunur, dosyanın güncel ve eski sürümü içeriğiyle açılır", async ({
  page,
}) => {
  const fixture = await mockDocumentsTarget(page, { digital: true });
  const sheet = page.getByRole("dialog");
  const content = sheet.getByRole("region", { name: "Belge içeriği", exact: true });
  await activate(row(page, "Gizlilik bildirimi"));
  await expect(content).toContainText(digitalDocument.text!);
  await expect(sheet.getByRole("textbox")).toHaveCount(0);
  await expect(sheet.getByRole("list", { name: "Sürüm geçmişi" })).toContainText(/v2.*v1/);
  // Eski sürümün metni kendi satırında açılır, güncel metin yinelenmez.
  const older = sheet.getByRole("button", { name: "Bu sürümün metni", exact: true });
  await expect(older).toHaveCount(1);
  await activate(older);
  await expect(sheet.getByText("Sentetik eski metin v1", { exact: true })).toBeVisible();
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).last());
  await expect(sheet).toHaveCount(0);

  await activate(row(page, "Kayıt ve katılım şartları"));
  await expect(content).toContainText("Sentetik dosya metni Kayıt ve katılım şartları");
  await expect(sheet).toContainText(/Satış.*Rezervasyon/);
  // Eski sürüm yalnız satırı açılınca okunur; güncel sürüm listede yinelenmez.
  const contentReads = () =>
    requestsFor(fixture.requests, "document_directory_get_v1").filter(({ r }) => r.content_selector)
      .length;
  const olderFile = sheet.getByRole("button", { name: "Bu sürümün içeriği", exact: true });
  await expect(olderFile).toHaveCount(2);
  expect(contentReads()).toBe(1);
  await activate(olderFile.first());
  await expect(
    sheet.getByRole("button", { name: "PDF belgesini aç (yeni sekme)", exact: true }),
  ).toBeVisible();
  expect(contentReads()).toBe(2);
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).last());
  await expect(sheet).toHaveCount(0);
});

test("belgeye erişim kalkınca açık içerik gizlenir, geçici hatada kalır", async ({ page }) => {
  await mockDocumentsTarget(page);
  const text = "Sentetik dosya metni Kayıt ve katılım şartları";
  let code = "TEMPORARY_FAILURE";
  const content = page.getByRole("region", { name: "Belge içeriği", exact: true });
  await activate(row(page, "Kayıt ve katılım şartları"));
  await expect(content).toContainText(text);
  await page.route("**/backend-v1/document_directory_get_v1", (route) =>
    route.request().postDataJSON().content_selector
      ? route.fulfill({
          status: 403,
          json: { ok: false, error: { code, retryable: false, trace_id: uid(990) } },
        })
      : route.fallback(),
  );
  await returnToStalePage(page);
  await expect(content.getByRole("alert")).toBeVisible();
  await expect(content).toContainText(text);
  code = "FORBIDDEN";
  await activate(content.getByRole("button", { name: "Yeniden dene" }));
  await expect(content).not.toContainText(text);
  await expect(content.getByRole("alert")).toBeVisible();
});

test("ortak belge merkezde salt okunur görünür, yeni sürümü yalnız Ortak belgeler sayfasından yayınlanır", async ({
  page,
}) => {
  const fixture = await mockDocumentsTarget(page, { digital: true, shared: true });
  const sheet = page.getByRole("dialog");
  const newVersion = sheet.getByRole("button", { name: "Yeni sürüm hazırla", exact: true });
  await expect(row(page, "Gizlilik bildirimi")).toContainText("Organizasyon");
  await expect(row(page, "Kayıt ve katılım şartları")).not.toContainText("Organizasyon");
  await activate(row(page, "Gizlilik bildirimi"));
  await expect(sheet.getByRole("region", { name: "Belge içeriği", exact: true })).toContainText(
    digitalDocument.text!,
  );
  await expect(sheet).toContainText("Yeni sürümü organizasyon yöneticisi yayınlar.");
  await expect(newVersion).toHaveCount(0);
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).last());
  await expect(sheet).toHaveCount(0);
  await activate(page.getByRole("tab", { name: "İçerik kataloğu", exact: true }));
  await expect(row(page, "Gizlilik bildirimi")).toHaveCount(0);

  await clickWorkspaceLink(page, "Ortak belgeler");
  await expect(page.getByRole("heading", { name: "Ortak belgeler", level: 1 })).toBeVisible();
  await expect(row(page, "Gizlilik bildirimi")).toContainText("Yayında");
  await expect(row(page, "Kayıt ve katılım şartları")).toHaveCount(0);
  await activate(row(page, "Gizlilik bildirimi"));
  await activate(newVersion);
  await activate(sheet.getByRole("button", { name: "Etkiyi göster", exact: true }));
  await expect(sheet.getByRole("heading", { name: "Yayın etkisi", exact: true })).toBeVisible();
  // Ortak belge merkez kimliği olmadan önizlenir ve bütün merkezlerde geçerli olur.
  const preview = requestsFor(fixture.requests, "document_publication_preview_v1").at(-1)!.r;
  expect(preview.scope).toEqual({ kind: "organization" });
  expect(preview.requirements).toEqual([{ gate: "sale", scope: {}, renewed_acceptance: true }]);
  await expect(sheet.getByRole("list", { name: "Yayın etkisi" })).toContainText("34 / 40");
});

test("merkez yöneticisi ortak belgeyi okur, sürüm geçmişini ve yeni sürümü görmez", async ({
  page,
}) => {
  const fixture = await mockDocumentsTarget(page, { digital: true, shared: true, readOnly: true });
  const sheet = page.getByRole("dialog");
  await activate(row(page, "Gizlilik bildirimi"));
  await expect(sheet.getByRole("region", { name: "Belge içeriği", exact: true })).toContainText(
    digitalDocument.text!,
  );
  await expect(sheet).toContainText("Yeni sürümü organizasyon yöneticisi yayınlar.");
  await expect(sheet.getByRole("button", { name: "Yeni sürüm hazırla", exact: true })).toHaveCount(
    0,
  );
  const reads = requestsFor(fixture.requests, "document_directory_get_v1").map(({ r }) => r);
  expect(reads.filter((r) => r.view === "versions")).toHaveLength(0);
  expect(reads.find((r) => r.content_selector)?.scope).toBe("center");
});

test("ortak belgenin türü açıkça seçilir, yayındaki tür ikinci kez seçilemez", async ({ page }) => {
  const fixture = await mockDocumentsTarget(page, { digital: true, shared: true });
  await activate(page.getByRole("button", { name: "Belge yükle", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Yalnız bu merkeze özel belge yükle.");
  await expect(sheet.getByLabel("Belge türü", { exact: true })).toHaveCount(0);
  await closePanel(page);

  await clickWorkspaceLink(page, "Ortak belgeler");
  await expect(page.getByRole("heading", { name: "Ortak belgeler", level: 1 })).toBeVisible();
  await activate(page.getByRole("button", { name: "Belge yükle", exact: true }));
  await sheet.getByLabel("Belge adı", { exact: true }).fill("Sentetik üyelik sözleşmesi");
  await activate(sheet.getByRole("radio", { name: "Dijital metin", exact: true }));
  await sheet.getByLabel("Metin", { exact: true }).fill("Sentetik sözleşme metni, en az yirmi.");
  await activate(sheet.getByRole("checkbox", { name: "Satış", exact: true }), "Space");
  const preview = sheet.getByRole("button", { name: "Etkiyi göster", exact: true });
  await expect(preview).toBeDisabled();
  const type = sheet.getByLabel("Belge türü", { exact: true });
  await expect(type.getByRole("option", { name: "KVKK aydınlatma metni" })).toBeDisabled();
  await type.selectOption("membership_agreement");
  await activate(preview);
  await expect(sheet.getByRole("heading", { name: "Yayın etkisi", exact: true })).toBeVisible();
  const request = requestsFor(fixture.requests, "document_publication_preview_v1").at(-1)!.r;
  expect(request.document_type).toBe("membership_agreement");
});

test("yükleyen kişi taslağının içeriğini yayından önce açar", async ({ page }) => {
  const fixture = await mockDocumentsTarget(page);
  await activate(row(page, "Atölye katılım şartları"));
  const sheet = page.getByRole("dialog");
  await activate(sheet.getByRole("button", { name: "Yüklenen dosyanın içeriği", exact: true }));
  await expect(sheet.getByText("Sentetik dosya metni taslak", { exact: true })).toBeVisible();
  const read = requestsFor(fixture.requests, "document_directory_get_v1").at(-1)!.r;
  expect(read.content_selector).toEqual({ draft_file_id: draftFile.id });
});

async function openList(page: Page) {
  await mockDocumentsTarget(page, { digital: true });
  await expect(row(page, "Gizlilik bildirimi")).toContainText(/v2.*1 Eki.*10 \/ 10/);
  await expect(row(page, "Kayıt ve katılım şartları")).toContainText("8 / 10");
}

async function openCatalog(page: Page) {
  await openList(page);
  await activate(page.getByRole("tab", { name: "İçerik kataloğu", exact: true }));
  await expect(row(page, "Gizlilik bildirimi")).toContainText(/Uygulama.*r2.*Yayında/);
}

async function openDraft(page: Page) {
  await openList(page);
  await activate(row(page, "Atölye katılım şartları"));
  await activate(
    page.getByRole("dialog").getByRole("checkbox", { name: "Rezervasyon", exact: true }),
    "Space",
  );
}

async function closePanel(page: Page) {
  const panel = page.getByRole("dialog");
  await closeWithDevice(panel.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(panel).toHaveCount(0);
}

lockShots("belgeler-liste", { dark: true, open: openList });
lockShots("belgeler-kabul-durumu", {
  dark: true,
  open: async (page) => {
    await openList(page);
    await activate(page.getByRole("tab", { name: /Kabul durumu/ }));
    await expect(row(page, "Onur Çelik")).toContainText("Eski sürümü kabul etti (v2)");
    await expect(row(page, "Ece Mutlu")).toContainText("Eski sürümü kabul etti (v1)");
  },
});
lockShots("belgeler-katalog", { dark: true, open: openCatalog });
lockShots("belgeler-icerik-penceresi", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openCatalog(page);
    await activate(row(page, "Gizlilik bildirimi"));
    await expect(page.getByRole("dialog").getByLabel("Metin", { exact: true })).toHaveValue(
      digitalDocument.text!,
    );
  },
  close: closePanel,
});
lockShots("belgeler-surum-cekmecesi", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openList(page);
    await activate(row(page, "Kayıt ve katılım şartları"));
    await activate(
      page.getByRole("dialog").getByRole("button", { name: "Yeni sürüm hazırla", exact: true }),
    );
    await expect(
      page.getByRole("dialog").getByRole("list", { name: "Sürüm geçmişi" }),
    ).toContainText(/v3.*v2.*v1/);
  },
  close: closePanel,
});
lockShots("belgeler-yayin-etkisi", {
  dark: true,
  fullPage: false,
  open: async (page) => {
    await openDraft(page);
    const sheet = page.getByRole("dialog");
    await activate(sheet.getByRole("button", { name: "Etkiyi göster", exact: true }));
    const impact = sheet.getByRole("list", { name: "Yayın etkisi" });
    await expect(impact.getByRole("listitem").nth(2)).toContainText("14:35");
    await impact.scrollIntoViewIfNeeded();
  },
  close: closePanel,
});
