import type { Page } from "@playwright/test";
import { activate } from "./device-input.js";
import { digitalDocument, mockDocumentsTarget } from "./documents-fixture.js";
import { requestsFor } from "./pro-completion-fixture.js";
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
