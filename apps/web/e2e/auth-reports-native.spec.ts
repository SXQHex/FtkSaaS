import { activate, closeWithDevice } from "./device-input.js";
import {
  clickWorkspaceLink,
  closeWorkspaceNavigation,
  openWorkspaceNavigation,
  openWorkspaceSearch,
} from "./auth-fixture.js";
import { test, expect } from "./test.js";
import { mockReports } from "./reports-native-fixture.js";
import { requestsFor } from "./pro-completion-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
async function exportForm(page: import("@playwright/test").Page) {
  await activate(page.getByRole("button", { name: "Dışa aktar", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Rapor", exact: true }).selectOption("summary");
  await activate(
    dialog.getByRole("checkbox", {
      name: "Kapsamı ve dışa aktarılacak bilgileri inceledim.",
      exact: true,
    }),
    "Space",
  );
  return dialog;
}
async function importForm(page: import("@playwright/test").Page) {
  await activate(page.getByRole("tab", { name: "Dosyalar", exact: true }));
  await activate(page.getByRole("button", { name: "Üyeler'e git", exact: true }));
  await activate(page.getByRole("button", { name: "İçe aktar", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Aktarım türü", exact: true })
    .selectOption("crm_applications");
  await dialog
    .getByRole("textbox", { name: "Kaynak kayıt kümesi", exact: true })
    .fill("e2e-source");
  await dialog.getByLabel("CSV dosyası", { exact: true }).setInputFiles({
    name: "synthetic.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "source_key,display_name,phone,email\r\nsynthetic-1,Birinci sentetik,+905550000001,\r\nsynthetic-2,İkinci sentetik,+905550000002,\r\nsynthetic-3,Hatalı sentetik,bad,\r\n",
    ),
  });
  await activate(dialog.getByRole("button", { name: "Önizle", exact: true }));
  return dialog;
}
test("command palette reuses the report and import review forms without starting jobs", async ({
  page,
}) => {
  const f = await mockReports(page);
  const input = page.getByPlaceholder("Sayfa adı ara…");
  await openWorkspaceSearch(page);
  await input.fill("Raporu dışa aktar");
  await activate(page.getByRole("menuitem", { name: "Raporu dışa aktar", exact: true }));
  const report = page.getByRole("dialog");
  await expect(report.getByRole("combobox", { name: "Rapor", exact: true })).toBeVisible();
  await activate(report.getByRole("button", { name: "Vazgeç", exact: true }));
  await openWorkspaceSearch(page);
  await input.fill("Üyeleri içe aktar");
  await activate(page.getByRole("menuitem", { name: "Üyeleri içe aktar", exact: true }));
  await expect(
    page.getByRole("dialog").getByRole("combobox", { name: "Aktarım türü" }),
  ).toBeVisible();
  await closeWithDevice(
    page.getByRole("dialog").getByRole("button", { name: "Vazgeç", exact: true }),
  );
  await expect(page.getByRole("tab", { name: "Dosyalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // WebKit rounds timeOrigin with reduced precision. A marker belonging to
  // this document survives SPA navigation but not a full document reload.
  const initialDocument = await page.evaluate(() => {
    const marker = crypto.randomUUID();
    Reflect.set(globalThis, "__ftkReportsDocumentMarker", marker);
    return marker;
  });
  await clickWorkspaceLink(page, "Üyeler");
  const memberImport = page.getByRole("button", { name: "İçe aktar", exact: true });
  await expect(memberImport).toBeEnabled();
  await activate(memberImport, "Enter");
  await expect(page).toHaveURL((url) => url.pathname === "/reports" && !url.search);
  await expect(
    page.getByRole("dialog").getByRole("combobox", { name: "Aktarım türü" }),
  ).toHaveValue("students");
  expect(await page.evaluate(() => Reflect.get(globalThis, "__ftkReportsDocumentMarker"))).toBe(
    initialDocument,
  );
  expect(f.writes).toEqual([]);
  await closeWithDevice(
    page.getByRole("dialog").getByRole("button", { name: "Vazgeç", exact: true }),
  );
  await page.reload();
  expect(
    await page.evaluate(() => Reflect.get(globalThis, "__ftkReportsDocumentMarker")),
  ).toBeUndefined();
  await expect(page).toHaveURL((url) => url.pathname === "/reports" && !url.search);
  await expect(page.getByRole("tab", { name: "Özet", exact: true })).toBeVisible();
  const navigation = await openWorkspaceNavigation(page);
  const reportsLink = navigation.getByRole("link", { name: "Raporlar", exact: true });
  await expect(reportsLink).toHaveAttribute("aria-current", "page");
  await closeWorkspaceNavigation(page);
  await page.goto("/reports");
  await expect(page).toHaveURL((url) => url.pathname === "/reports");
  await expect(page.getByRole("tab", { name: "Özet", exact: true })).toBeVisible();
});

test("reports bind all real sections, immutable product names, exact currencies and explicit custom dates", async ({
  page,
}) => {
  const f = await mockReports(page);
  await expect(page.getByText(/90\.071\.992\.547\.409,93/).first()).toBeVisible();
  await expect(page.getByText("Değişmez paket adı · TRY", { exact: true })).toBeVisible();
  await expect(page.getByText("Native ders", { exact: true }).first()).toBeVisible();
  await activate(page.getByRole("radio", { name: "Özel aralık", exact: true }));
  await page.getByLabel("Başlangıç", { exact: true }).fill("2026-11-01");
  await page.getByLabel("Bitiş", { exact: true }).fill("2026-11-16");
  await expect
    .poll(() => f.requests.filter((row) => row.op === "report_get_v1").at(-1)?.r.filters.interval)
    .toEqual({ starts_at: "2026-10-31T21:00:00Z", ends_at: "2026-11-16T21:00:00Z" });
  await activate(page.getByRole("tab", { name: "Tahsilat ve borç", exact: true }));
  await expect(page.getByText("Sentetik tahsilat kişisi", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "Sentetik tahsilat kişisi" }).getByRole("gridcell"),
  ).toHaveText(["3 hak · 1 süreli paket", "13 Kas 2026", "₺30"]);
  await expect(page.getByText("₺30", { exact: true })).toHaveCount(2);
  await expect(page.getByText("₺20", { exact: true })).toBeVisible();
  await activate(page.getByRole("tab", { name: "Eğitmen ve adaylar", exact: true }));
  const instructor = page.getByRole("row").filter({ hasText: "Native eğitmen" });
  await expect(instructor.getByRole("rowheader")).toHaveText("Native eğitmen");
  await expect(instructor.getByRole("gridcell")).toHaveText(["1", "₺100", "₺40", "₺60"]);
  await expect(
    page.getByRole("progressbar", { name: "Üye oldu 2 kişi", exact: true }),
  ).toHaveAttribute("aria-valuenow", "40");
  await expect(
    page.getByRole("progressbar", { name: "Yeni aday 5 kişi", exact: true }),
  ).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByText(/Dönüşüm %40/)).toBeVisible();
  await expect(
    page.getByRole("progressbar", { name: "İncelemede 3 kişi", exact: true }),
  ).toHaveAttribute("aria-valuenow", "60");
  const sources = page.getByRole("region", { name: "Aday kaynakları", exact: true });
  await expect(sources.getByText("Referans 3", { exact: true })).toHaveAttribute(
    "title",
    "2 kişi üyeliğe dönüştü",
  );
  await page.setViewportSize({ width: 320, height: 840 });
  await sources.focus();
  await expect(sources).toBeFocused();
  expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth")).toBe(false);
  expect(f.requests.find((row) => row.r.report === "crm_conversion")?.r).toMatchObject({
    include_crm_funnel: true,
    filters: { interval: { starts_at: "2026-10-31T21:00:00Z", ends_at: "2026-11-16T21:00:00Z" } },
  });
  expect(
    f.requests
      .filter((row) => row.op === "report_get_v1")
      .every((row) => row.r.center_id === I.center && row.r.filters.center_ids.length === 1),
  ).toBe(true);
  expect(f.requests.some((row) => row.op === "finance_directory_get_v1")).toBe(true);
  expect(requestsFor(f.requests, "finance_directory_get_v1")[0]?.r.view).toBe("debts");
  expect(requestsFor(f.requests, "finance_directory_get_v1")).toEqual([
    expect.objectContaining({
      r: expect.objectContaining({ page: { limit: 1, sort: "created_at_asc" } }),
    }),
  ]);
});
test("export unknown result replays the frozen key, survives summary refresh and uses a private CSV download", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-17T12:00:00Z"));
  const f = await mockReports(page, { unknownExport: true });
  await expect(page.getByText(/90\.071\.992\.547\.409,93/).first()).toBeVisible();
  const dialog = await exportForm(page);
  await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
  await activate(dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }));
  await expect
    .poll(() => f.writes.filter((row) => row.op === "report_export_start_v1").length)
    .toBe(2);
  const writes = requestsFor(f.writes, "report_export_start_v1");
  const exportFilters = writes[0]?.r.filters;
  if (!exportFilters) throw Error("EXPORT_FILTERS_UNAVAILABLE");
  expect(writes[0]!.r.operation_key).toBe(writes[1]!.r.operation_key);
  expect(writes[0]!.r.filters).toEqual(writes[1]!.r.filters);
  await expect(dialog).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Dosyalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const files = page.getByRole("tabpanel", { name: "Dosyalar", exact: true });
  await expect(files.getByText("Satış ve doluluk özeti", { exact: true })).toBeVisible();
  await expect(files.getByText(/4 aktarıldı · 0 atlandı/)).toContainText("24.11.2026");
  const lines = await downloadedLines(page);
  expect(writes[0]!.r).toMatchObject({ report: "sales", filters: { detail: "sales_occupancy" } });
  expect(lines).toEqual([
    "group_key,center_id,period_start,currency,count,amount_minor,basis_count,ratio_bps",
    `"event_registrations","${I.center}","2026-11-09","TRY","9","405000","",""`,
    `"occupancy","${I.center}","2026-11-09","","12","","20","6000"`,
    `"package_sales","${I.center}","2026-11-09","EUR","1","1200","",""`,
    `"package_sales","${I.center}","2026-11-09","TRY","2","9007199254740993","",""`,
  ]);
  expect(
    f.requests.some(
      (row) =>
        row.op === "report_get_v1" &&
        row.r.report === "sales" &&
        JSON.stringify(row.r.filters.interval) === JSON.stringify(exportFilters.interval) &&
        JSON.stringify(row.r.filters.center_ids) === JSON.stringify(exportFilters.center_ids),
    ),
  ).toBe(true);
  expect(
    f.requests
      .filter((row) => row.op === "report_file_get_v1")
      .every((row) => typeof row.r.operation_key === "string"),
  ).toBe(true);
});
test("export ACK with failed readback never redispatches the accepted writer", async ({ page }) => {
  const f = await mockReports(page, { ackUnread: true });
  const dialog = await exportForm(page);
  await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Dosyalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(f.writes.filter((row) => row.op === "report_export_start_v1")).toHaveLength(1);
});
test("file list rereads the same CSV job while its server retry is pending", async ({ page }) => {
  const f = await mockReports(page);
  f.setExportState("retry_wait");
  const dialog = await exportForm(page);
  await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("status").filter({ hasText: "Dışa aktarma başlatıldı" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Dosyalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const files = page.getByRole("tabpanel", { name: "Dosyalar", exact: true });
  await expect(files.getByText("Yeniden denemeyi bekliyor", { exact: true })).toBeVisible();
  await expect(files.getByText(/Sonraki sunucu denemesi/)).toBeVisible();
  await expect(files.getByRole("button", { name: "İndir", exact: true })).toHaveCount(0);
  await expect(files.getByRole("button", { name: "Yeniden başlat", exact: true })).toHaveCount(0);
  const readCount = f.requests.filter((row) => row.op === "job_status_get_v1").length;
  f.setExportState("succeeded");
  await activate(files.getByRole("button", { name: "İş durumunu oku", exact: true }));
  await expect(files.getByRole("button", { name: "İndir", exact: true })).toBeEnabled();
  await expect(
    page.getByRole("status").filter({ hasText: "Dışa aktarma durumu: Tamamlandı" }),
  ).toBeVisible();
  const jobReads = f.requests.filter((row) => row.op === "job_status_get_v1");
  expect(jobReads).toHaveLength(readCount + 1);
  expect(jobReads.at(-1)!.r).toMatchObject({
    job_id: f.exportId,
    org_id: I.org,
    center_id: I.center,
  });
  expect(f.writes.filter((row) => row.op === "report_export_start_v1")).toHaveLength(1);
});
test("XREQ-086 shows the CSV size threshold for the authorized job and clears it on success", async ({
  page,
}) => {
  const f = await mockReports(page, {
    exportLimit: { key: "max_export_bytes", unit: "bytes", threshold: 10_000 },
  });
  f.setExportState("retry_wait");
  const dialog = await exportForm(page);
  await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("status").filter({ hasText: "Dışa aktarma başlatıldı" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Dosyalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const files = page.getByRole("tabpanel", { name: "Dosyalar", exact: true });
  const read = files.getByRole("button", { name: "İş durumunu oku", exact: true });
  await activate(read);
  const limit = page.getByRole("status").filter({ hasText: "Dışa aktarma boyutu sınırı aşıldı" });
  await expect(limit).toContainText("Sınır 10.000 bayt.");
  await expect(limit).not.toContainText("Kullanım");
  f.setExportState("succeeded");
  await activate(read);
  await expect(files.getByRole("button", { name: "İndir", exact: true })).toBeEnabled();
  await expect(limit).toHaveCount(0);
  expect(f.requests.filter((row) => row.op === "job_status_get_v1").at(-1)?.r).toMatchObject({
    job_id: f.exportId,
    org_id: I.org,
    center_id: I.center,
  });
  expect(f.writes.filter((row) => row.op === "report_export_start_v1")).toHaveLength(1);
});

test("failed CSV requires confirmation and starts one new job with the original scope", async ({
  page,
}) => {
  const f = await mockReports(page);
  f.setExportState("failed");
  const original = await exportForm(page);
  await activate(original.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
  await expect(original).toBeHidden();
  await expect(
    page.getByRole("status").filter({ hasText: "Dışa aktarma başlatıldı" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Dosyalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const files = page.getByRole("tabpanel", { name: "Dosyalar", exact: true });
  await activate(files.getByRole("button", { name: "Yeniden başlat", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Başarısız dışa aktarımı yeniden başlat" });
  const confirm = dialog.getByRole("button", { name: "Yeniden başlat", exact: true });
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(confirm);
  await expect(dialog).toBeHidden();
  await expect(confirm).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "Dışa aktarma başlatıldı" }),
  ).toBeVisible();
  const writes = f.writes.filter((row) => row.op === "report_export_start_v1");
  expect(writes).toHaveLength(2);
  expect(writes[1]!.r).toEqual({
    client_api_version: 1,
    request_id: expect.any(String),
    operation_key: expect.any(String),
    org_id: I.org,
    center_id: I.center,
    retry_job_id: f.exportId,
  });
  expect(
    f.requests.some((row) => row.op === "job_status_get_v1" && row.r.job_id === f.retryId),
  ).toBe(true);
});
test("CRM import explicitly selects an off-page row and keeps same-job apply pending until native worker completion on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const f = await mockReports(page);
  const dialog = await importForm(page);
  await expect(dialog.getByText("Birinci sentetik", { exact: true })).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(dialog.getByText("İkinci sentetik", { exact: true })).toBeVisible();
  await activate(dialog.getByRole("checkbox", { name: "Satır 2", exact: true }), "Space");
  await activate(
    dialog.getByRole("checkbox", {
      name: "Seçili satırları ve uyarıları inceledim, içe aktarmayı onaylıyorum.",
      exact: true,
    }),
    "Space",
  );
  await activate(dialog.getByRole("button", { name: "Seçilen satırları içe aktar", exact: true }));
  await expect(dialog.getByText(/İş: pending/)).toBeVisible();
  const applied = f.writes.find((row) => row.op === "import_apply_v1")!;
  expect(applied.r.selected_row_numbers).toEqual([2]);
  expect(f.writes.find((row) => row.op === "import_preview_v1")?.r.mapping.kind).toBe(
    "crm_applications",
  );
  const applyRequest = f.requests.findIndex((row) => row.op === "import_apply_v1");
  expect(applyRequest).toBeGreaterThan(-1);
  const applyRows = () =>
    f.requests
      .slice(applyRequest + 1)
      .filter((row) => row.op === "import_rows_list_v1" && row.r.job_id === f.jobId);
  expect(applyRows()).toHaveLength(0);
  f.releaseApply();
  await activate(dialog.getByRole("button", { name: "İş durumunu oku", exact: true }));
  await expect(dialog.getByText(/İş: succeeded/)).toBeVisible();
  await expect(
    dialog.getByRole("status").filter({ hasText: "3 satır · 1 aktarıldı · 2 atlandı" }),
  ).toBeVisible();
  expect(applyRows()).toHaveLength(1);
  expect(applyRows()[0]!.r).toMatchObject({ include_apply_summary: true });
  await activate(dialog.getByRole("button", { name: "Satırları gör", exact: true }));
  await activate(dialog.getByRole("radio", { name: "Uygulandı", exact: true }));
  await expect(dialog.getByText("İkinci sentetik", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("status").filter({ hasText: "3 satır · 1 aktarıldı · 2 atlandı" }),
  ).toBeVisible();
  await page.route(
    "**/functions/v1/backend-v1/import_rows_list_v1?download=skipped_csv",
    (route) => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toMatchObject({
        org_id: I.org,
        center_id: I.center,
        job_id: f.jobId,
      });
      expect(route.request().postDataJSON()).not.toHaveProperty("state");
      return route.fulfill({
        contentType: "text/csv",
        body: "row_number,outcome,error_code\r\n1,skipped,\r\n3,skipped,VALIDATION_FAILED\r\n",
      });
    },
  );
  const download = page.waitForEvent("download");
  await activate(dialog.getByRole("button", { name: "Aktarılmayan satırları indir (CSV)" }));
  expect((await download).suggestedFilename()).toBe(`import-skipped-${f.jobId}.csv`);
  expect(f.writes.filter((row) => row.op === "import_apply_v1")).toHaveLength(1);
  expect(f.requests.some((row) => row.op === "import_rows_process_v1")).toBe(false);
  expect(
    f.requests.some((row) => row.op === "import_rows_list_v1" && row.r.state === "applied"),
  ).toBe(true);
});
test("file list names who requested another person's export and offers no file action", async ({
  page,
}) => {
  const f = await mockReports(page, { othersExport: true });
  await activate(page.getByRole("tab", { name: "Dosyalar", exact: true }));
  const files = page.getByRole("listitem").filter({ hasText: "Elif K." });
  await expect(files).toHaveCount(2);
  await expect(files.getByRole("button")).toHaveCount(0);
  expect(f.requests.filter(({ op }) => op === "job_status_get_v1")).toHaveLength(0);
});
test("missing native limits disable upload rather than inventing a client allowance", async ({
  page,
}) => {
  const f = await mockReports(page, { noLimits: true });
  await activate(page.getByRole("tab", { name: "Dosyalar", exact: true }));
  await activate(page.getByRole("button", { name: "Üyeler'e git", exact: true }));
  await activate(page.getByRole("button", { name: "İçe aktar", exact: true }));
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Aktarım sınırları tanımlı olmadığı için dosya yüklenemiyor." }),
  ).toBeVisible();
  await expect(page.getByLabel("CSV dosyası", { exact: true })).toHaveCount(0);
  expect(f.writes).toEqual([]);
});
test("expired native preview cannot dispatch CRM apply even after row selection and review", async ({
  page,
}) => {
  const f = await mockReports(page, { expiredPreview: true });
  const dialog = await importForm(page);
  await expect(dialog.getByText("Birinci sentetik", { exact: true })).toBeVisible();
  await activate(dialog.getByRole("checkbox", { name: "Satır 1", exact: true }), "Space");
  await activate(
    dialog.getByRole("checkbox", {
      name: "Seçili satırları ve uyarıları inceledim, içe aktarmayı onaylıyorum.",
      exact: true,
    }),
    "Space",
  );
  await expect(
    dialog.getByRole("button", { name: "Seçilen satırları içe aktar", exact: true }),
  ).toBeDisabled();
  expect(f.writes.some((row) => row.op === "import_apply_v1")).toBe(false);
});

test("student CSV maps opening rights and currency debts explicitly, previews invalid rows and applies through one native job", async ({
  page,
}) => {
  const f = await mockReports(page);
  await page.clock.setFixedTime(new Date());
  const directory = page.getByRole("grid", { name: "Üyeler", exact: true });
  const firstStudent = directory.getByRole("row").filter({ hasText: "Birinci sentetik" });
  await clickWorkspaceLink(page, "Üyeler");
  await expect(directory.getByRole("row").filter({ hasText: "Örnek Eğitmen" })).toBeVisible();
  await expect(firstStudent).toHaveCount(0);
  await clickWorkspaceLink(page, "Raporlar");
  await activate(page.getByRole("tab", { name: "Dosyalar", exact: true }));
  await activate(page.getByRole("button", { name: "Üyeler'e git", exact: true }));
  await activate(page.getByRole("button", { name: "İçe aktar", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Aktarım türü", exact: true })
    .selectOption("students");
  await dialog
    .getByRole("textbox", { name: "Kaynak kayıt kümesi", exact: true })
    .fill("e2e-students");
  await activate(dialog.getByText("CSV sütunlarını eşleştir", { exact: true }));
  for (const [label, column] of [
    ["Açılış hakkı", "opening_credits"],
    ["Açılış borcu (alt para birimi)", "opening_debt_minor"],
    ["Para birimi", "currency"],
    ["Paket sürümü referansı", "product_version_ref"],
    ["Asıl paket net değeri (alt para birimi)", "opening_credit_value_minor"],
  ]) {
    await dialog.getByRole("textbox", { name: label, exact: true }).fill(column);
  }
  await dialog.getByLabel("CSV dosyası", { exact: true }).setInputFiles({
    name: "students.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "source_key,display_name,phone,email,opening_credits,opening_debt_minor,currency,product_version_ref,opening_credit_value_minor\r\nstudent-1,Birinci sentetik,+905550000001,,5,12500,TRY," +
        "019ab7b0-0000-7000-8000-000000000060" +
        ",25000\r\nstudent-2,İkinci sentetik,+905550000002,,0,0,TRY,,0\r\nstudent-3,Hatalı sentetik,bad,,0,0,TRY,,0\r\n",
    ),
  });
  await activate(dialog.getByRole("button", { name: "Önizle", exact: true }));
  await expect(dialog.getByText("Birinci sentetik", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Açılış borçları: ₺125,00", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Asıl paket net değerleri: ₺250,00", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText(/Yeni kişi: 2.*Açılış hakkı: 5/)).toBeVisible();
  const preview = f.writes.find((row) => row.op === "import_preview_v1")!.r;
  expect(preview.mapping).toMatchObject({
    kind: "students",
    columns: expect.arrayContaining([
      { source_column: "opening_credits", target: "opening_credits" },
      { source_column: "opening_debt_minor", target: "opening_debt_minor" },
      { source_column: "currency", target: "currency" },
    ]),
  });
  expect(preview.source_namespace).toBe("e2e-students");
  expect(f.writes.some((row) => row.op === "import_apply_v1")).toBe(false);
  await activate(dialog.getByRole("radio", { name: "Hatalı", exact: true }));
  await expect(dialog.getByText("Hatalı sentetik", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("row").filter({ hasText: "Hatalı sentetik" })).toContainText(
    "VALIDATION_FAILED",
  );
  await activate(
    dialog.getByRole("checkbox", {
      name: "Seçili satırları ve uyarıları inceledim, içe aktarmayı onaylıyorum.",
      exact: true,
    }),
    "Space",
  );
  await activate(dialog.getByRole("button", { name: "Seçilen satırları içe aktar", exact: true }));
  await expect(dialog.getByText(/İş: pending/)).toBeVisible();
  await expect(dialog.getByText("İşlem kaydedildi; güncel kayıt okundu.")).toHaveCount(0);
  expect(f.writes.find((row) => row.op === "import_apply_v1")!.r).not.toHaveProperty(
    "selected_row_numbers",
  );
  f.releaseApply();
  await activate(dialog.getByRole("button", { name: "İş durumunu oku", exact: true }));
  await expect(dialog.getByText("İş: succeeded · 2 / 2", { exact: true })).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Satırları gör", exact: true }));
  await activate(dialog.getByRole("radio", { name: "Uygulandı", exact: true }));
  await expect(dialog.getByText("Birinci sentetik", { exact: true })).toBeVisible();
  await expect(dialog.getByText("İkinci sentetik", { exact: true })).toBeVisible();
  expect(f.writes.filter((row) => row.op === "import_apply_v1")).toHaveLength(1);
  expect(
    f.requests.some((row) =>
      [
        "person_create_v1",
        "finance_entry_create_v1",
        "sale_commit_v1",
        "import_rows_process_v1",
      ].includes(row.op),
    ),
  ).toBe(false);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  await clickWorkspaceLink(page, "Üyeler");
  await expect(firstStudent).toBeVisible();
});

test("report periods, grouped lessons and all three breakdowns keep the center scope and mobile layout", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-17T12:00:00Z"));
  const fixture = await mockReports(page);
  const main = page.getByRole("main");
  await expect(main.getByText("Etkinlikler · TRY", { exact: true })).toBeVisible();
  await expect(main.getByText("9 kayıt · ₺4.050", { exact: true })).toBeVisible();
  await expect(main.getByText(/90\.071\.992\.551\.459,93/).first()).toBeVisible();
  const lessons = main.getByRole("row").filter({ hasText: "Native ders" });
  await expect(lessons.getByRole("gridcell")).toHaveText(["1", "%60", "%75"]);
  await expect(main.getByRole("region", { name: "Haftalık ciro · EUR" })).toBeVisible();
  await activate(main.getByRole("radio", { name: "Son 90 gün" }));
  await expect(main.getByText("Son 90 gün için satış, doluluk ve yoklama özeti.")).toBeVisible();
  await expect
    .poll(
      () =>
        fixture.requests.filter((row) => row.op === "report_get_v1").at(-1)?.r.filters.interval
          .starts_at,
    )
    .toBe("2026-08-19T21:00:00Z");
  await activate(main.getByRole("radio", { name: "Özel aralık" }));
  await expect(main.getByText("48 gün", { exact: true })).toBeVisible();
  const end = main.getByLabel("Bitiş", { exact: true });
  await end.fill("2026-11-18");
  await expect(main.getByText("Bitiş bugünden sonra olamaz.")).toBeVisible();
  await expect(main.getByRole("button", { name: "Dışa aktar", exact: true })).toBeDisabled();
  await end.fill("2026-09-30");
  await expect(main.getByText("Bitiş başlangıçtan önce olamaz.")).toBeVisible();
  await end.fill("2026-10-01");
  await expect(main.getByText("1 gün", { exact: true })).toBeVisible();
  await activate(main.getByRole("tab", { name: "Tahsilat ve borç" }));
  await expect(main.getByText("%83", { exact: true })).toBeVisible();
  await activate(main.getByRole("radio", { name: "Eğitmen", exact: true }));
  await expect(
    main.getByRole("row").filter({ hasText: "Native eğitmen" }).getByRole("gridcell"),
  ).toHaveText(["1", "9", "₺2.250"]);
  await expect(
    main.getByRole("row").filter({ hasText: "Dağıtılmamış ciro" }).getByRole("gridcell"),
  ).toHaveText(["1", "2", "₺300"]);
  await expect(
    main.getByRole("row").filter({ hasText: "Bedeli belirsiz katılım" }).getByRole("gridcell"),
  ).toHaveText(["1", "1", "–"]);
  await activate(main.getByRole("radio", { name: "Paket", exact: true }));
  await expect(
    main.getByRole("row").filter({ hasText: "Değişmez paket adı · TRY" }).getByRole("gridcell"),
  ).toHaveText(["2", "₺90.071.992.547.409,93"]);
  await expect(
    main.getByRole("row").filter({ hasText: "Değişmez paket adı · EUR" }).getByRole("gridcell"),
  ).toHaveText(["1", "EUR €12,00"]);
  await activate(main.getByRole("button", { name: "Dışa aktar", exact: true }));
  await expect(page.getByRole("dialog").getByRole("combobox")).toHaveValue("collections");
  await expect(
    page.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }),
  ).toBeDisabled();
  await closeWithDevice(page.getByRole("dialog").getByRole("button", { name: "Vazgeç" }));
  await activate(main.getByRole("tab", { name: "Dosyalar", exact: true }));
  await expect(main.getByRole("button", { name: "Dışa aktar", exact: true })).toHaveCount(0);
  await expect(main.getByText("Henüz içe aktarma yok.")).toBeVisible();
  await expect(main.getByRole("button", { name: "Üyeler'e git", exact: true })).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 930 });
    expect(
      await main
        .getByRole("tablist")
        .evaluate(
          (el, viewport) =>
            [...el.querySelectorAll('[role="tab"]')].every(
              (tab) =>
                tab.getBoundingClientRect().x >= 0 && tab.getBoundingClientRect().right <= viewport,
            ),
          width,
        ),
    ).toBe(true);
  }
  expect(fixture.writes).toHaveLength(0);
});

test("manager exports debtors with the reviewed center and real report period", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-17T12:00:00Z"));
  const f = await mockReports(page);
  await activate(page.getByRole("tab", { name: "Tahsilat ve borç" }));
  await expect(page.getByText("Sentetik tahsilat kişisi", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Dışa aktar", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("debtors");
  await expect(dialog.getByText(/Ad, abone numarası/)).toBeVisible();
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat" }));
  await expect(dialog).toBeHidden();
  const read = requestsFor(f.requests, "report_get_v1").find(
    (row) => row.r.filters.detail === "debtors",
  );
  expect(read?.r.filters.center_ids).toEqual([I.center]);
  expect(requestsFor(f.writes, "report_export_start_v1")[0]?.r).toMatchObject({
    report: "collections_debts",
    filters: read?.r.filters,
    format: "csv",
  });
  await expect(
    page
      .getByRole("tabpanel", { name: "Dosyalar" })
      .getByText("Borçlu üye listesi", { exact: true }),
  ).toBeVisible();
});

async function downloadedLines(page: import("@playwright/test").Page) {
  const waiting = page.waitForEvent("download");
  await activate(page.getByRole("button", { name: "İndir", exact: true }));
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/^report-.*\.csv$/);
  expect(await download.failure()).toBeNull();
  const stream = await download.createReadStream();
  let csv = "";
  for await (const chunk of stream) csv += chunk.toString("utf8");
  const lines = csv.trimEnd().split("\r\n");
  return lines;
}
test("a reader without F29 can still download the original package sales CSV", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-17T12:00:00Z"));
  const f = await mockReports(page, { basicSales: true });
  await expect(page.getByRole("region", { name: "Haftalık ciro · EUR" })).toBeVisible();
  const dialog = await exportForm(page);
  await expect(dialog.getByRole("option", { name: "Paket satışları", exact: true })).toHaveCount(1);
  await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
  await expect(dialog).toBeHidden();
  const request = requestsFor(f.writes, "report_export_start_v1")[0]?.r;
  expect(request?.report).toBe("sales");
  expect(request?.filters?.detail).toBeUndefined();
  expect(request?.columns).toEqual([
    "group_key",
    "display_name",
    "product_name",
    "period_start",
    "currency",
    "count",
    "amount_minor",
  ]);
  const lines = await downloadedLines(page);
  expect(lines).toHaveLength(3);
  expect(lines[0]).toBe(
    "group_key,display_name,product_name,period_start,currency,count,amount_minor",
  );
  expect(lines[1]).toBe('"gross_sales:2026-11-09","","","2026-11-09","TRY","2","9007199254740993"');
  expect(lines[2]).toBe('"gross_sales:2026-11-09","","","2026-11-09","EUR","1","1200"');
});

for (const retention of ["expired", "deleted"] as const) {
  test(`a ${retention} CSV cannot be downloaded`, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-11-26T12:00:00Z"));
    const f = await mockReports(page, { retention });
    const dialog = await exportForm(page);
    await activate(dialog.getByRole("button", { name: "Dışa aktarmayı başlat", exact: true }));
    const files = page.getByRole("tabpanel", { name: "Dosyalar", exact: true });
    await expect(
      files.getByText(retention === "deleted" ? "Silindi" : "Süresi doldu", { exact: true }),
    ).toBeVisible();
    await expect(files.getByRole("button", { name: "İndir", exact: true })).toHaveCount(0);
    expect(requestsFor(f.requests, "report_file_get_v1")).toHaveLength(0);
  });
}
