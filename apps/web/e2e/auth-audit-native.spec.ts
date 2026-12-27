import { activate, closeWithDevice, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import {
  mockCompletion,
  completionUrl,
  nativePage,
  requestsFor,
  uid,
  at,
} from "./pro-completion-fixture.js";
import { directoryPage, auditTarget, importSource, mockAuditTarget } from "./audit-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
const record = {
  id: uid(1),
  action: "person_update_v1",
  subject: { type: "people", id: I.instructor },
  actor_display: "Sentetik yönetici",
  created_at: at,
  reason: "Sentetik gerekçe",
  diff: {
    changes: [
      {
        field: "display_name",
        old_value: "Eski sentetik ad",
        new_value: "<script>sentetik</script>",
      },
    ],
  },
  module: "M03",
  result: "recorded",
  operation_id: null,
  subject_title: "Sentetik kişi",
  operation_state: null,
};
const tracking = {
  kind: "job",
  id: uid(2),
  created_at: at,
  operation: "report_build_v1",
  state: "retry_wait",
  expires_at: null,
  progress_count: 3,
  total_count: null,
  safe_error_code: "TEMPORARY_FAILURE",
  next_attempt_at: "2026-11-18T12:00:00Z",
  result_reference: null,
};
const summary = {
  total: 19,
  previews: 6,
  operations: 8,
  jobs: 5,
  attention: 7,
  running: 2,
  retry: 3,
  completed: 8,
  automation_runs: 0,
  needs_attention: {
    total: 7,
    previews: 7,
    partial_imports: 0,
    report_retries: 0,
    automation_runs: 0,
  },
  cards: { attention: 7, running: 2, retry: 3, completed: 8 },
};
/** Kaynak, istendiği gibi en yeni kayıttan başlar. */
const history = Array.from({ length: 14 }, (_, index) => ({
  ...record,
  id: uid(100 + index),
  created_at: new Date(Date.parse(at) + (index - 13) * 60_000).toISOString(),
  subject_title:
    index === 13 ? "Sentetik kişi" : index === 0 ? "İkinci sentetik kişi" : `Üye ${index}`,
})).toReversed();
test("audit uses native module/search and escaped source detail, with keyboard access", async ({
  page,
}) => {
  let exportDenied = true;
  const exportJob = {
    ...tracking,
    kind: "audit_export",
    id: uid(54),
    operation: "audit_center_export_v1",
    state: "succeeded",
    progress_count: null,
    safe_error_code: null,
    next_attempt_at: null,
    report_file: {
      report_kind: "audit_log",
      detail: null,
      interval: null,
      currency: null,
      ready_at: at,
      expires_at: "2099-01-01T00:00:00Z",
      deleted_at: null,
      filename: `audit-${I.center}.csv`,
      exported_rows: null,
      skipped_rows: null,
    },
  };
  const f = await mockCompletion(page, async ({ op, send, fail }) => {
    if (op === "audit_list_v1") await send(nativePage(history));
    if (op === "audit_center_export_v1") {
      if (exportDenied) return fail("FORBIDDEN");
      await send({ job_id: exportJob.id });
    }
    if (op === "tracking_directory_get_v1")
      await send({ items: exportDenied ? [] : [exportJob], summary, as_of: at, next_cursor: null });
    if (op === "report_file_get_v1")
      await send({
        file_id: uid(55),
        download_path: "/functions/v1/backend-v1/report_file_get_v1?download=csv",
        expires_at: "2099-01-01T00:00:00Z",
      });
  });
  await page.route("**/functions/v1/backend-v1/report_file_get_v1?download=csv", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/csv; charset=utf-8",
      body: "id,action\r\nsynthetic,person_update_v1\r\n",
    }),
  );
  await page.goto(completionUrl("audit"));
  await expect(page.getByRole("row").nth(1)).toContainText("Sentetik kişi");
  const row = page.getByRole("row").filter({ hasText: "Sentetik kişi" });
  await expect(row).toBeVisible();
  const openDetail = row.getByRole("button", { name: "Kişi bilgileri güncellendi", exact: true });
  if (hasTouchInput(page)) {
    await activate(openDetail);
  } else {
    await row.focus();
    await expect(row).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(openDetail).toBeFocused();
    await page.keyboard.press("Enter");
  }
  const detail = page.getByRole("dialog");
  await expect(detail).toContainText("<script>sentetik</script>");
  await expect(detail).toContainText("Üyeler");
  await expect(detail).toContainText("AU-0113");
  await expect(detail.locator("script")).toHaveCount(0);
  await closeWithDevice(detail.getByRole("button", { name: /^(Close|Kapat|Vazgeç)$/ }).first());
  await page.getByRole("combobox", { name: "Modül", exact: true }).selectOption({
    label: "Üyeler",
  });
  await page.getByRole("textbox", { name: "Denetim kaydında ara", exact: true }).fill("Sentetik");
  await expect
    .poll(() => f.requests.filter((row) => row.op === "audit_list_v1").at(-1)?.r.query)
    .toBe("Sentetik");
  await expect(
    page.getByText("14 kayıttan 12 tanesi gösteriliyor.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("İkinci sentetik kişi", { exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(page.getByText("İkinci sentetik kişi", { exact: true })).toBeVisible();
  await expect(page.getByText("Sentetik kişi", { exact: true })).toBeVisible();
  await expect(
    page.getByText("14 kayıttan 14 tanesi gösteriliyor.", { exact: true }),
  ).toBeVisible();
  const last = f.requests.filter((row) => row.op === "audit_list_v1").at(-1)!.r;
  expect(last).toMatchObject({ module: "M03", query: "Sentetik", page: { limit: 200 } });
  expect(last).not.toHaveProperty("subject");
  const exportButton = page.getByRole("button", {
    name: "Kaydı dışa aktar",
    exact: true,
  });
  await activate(exportButton);
  await expect(page.getByText("Dışa aktarma başlatılamadı.", { exact: true })).toBeVisible();
  exportDenied = false;
  await activate(exportButton);
  // Dosya arka planda hazırlanır; başlayan iş İşlemler'de açılır ve oradan indirilir.
  await expect(
    page.getByRole("status").filter({ hasText: "Dışa aktarma başlatıldı." }),
  ).toBeVisible();
  const file = page.getByRole("listitem").filter({ hasText: "Dışa aktarma: Denetim kaydı (tümü)" });
  await expect(file).toBeFocused();
  await expect(file).toContainText("Dosya hazır.");
  const download = page.waitForEvent("download");
  await activate(file.getByRole("button", { name: "İndir", exact: true }));
  expect((await download).suggestedFilename()).toBe(`audit-${I.center}.csv`);
  const exported = f.requests.filter((row) => row.op === "audit_center_export_v1").at(-1)!.r;
  expect(exported).toMatchObject({
    center_id: I.center,
    org_id: I.org,
    module: "M03",
    query: "Sentetik",
    interval: last.interval,
  });
  expect(exported).not.toHaveProperty("page");
});
test("tracking preserves native global counters, nullable denominator and read-only paging on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const minutes = (value: number) => new Date(Date.parse(at) - value * 60_000).toISOString();
  const rows = [
    ...[30, 29].map((value, index) => ({
      ...tracking,
      id: uid(20 + index),
      created_at: minutes(value),
      state: "succeeded",
      progress_count: null,
      safe_error_code: null,
      next_attempt_at: null,
    })),
    {
      ...tracking,
      id: uid(4),
      created_at: minutes(2),
      state: "running",
      progress_count: 3,
      total_count: 9,
      safe_error_code: null,
      next_attempt_at: null,
    },
    { ...tracking, created_at: minutes(1) },
  ];
  const f = await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1")
      await send({
        ...directoryPage(
          rows.filter(
            ({ kind, state }) =>
              (r.kind === "tracked" || kind === r.kind) && (!r.state || state === r.state),
          ),
          r,
          3,
        ),
        summary,
        as_of: "2026-11-17T12:00:00Z",
      });
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 7", exact: true }));
  await expect(page.getByText("Rapor dosyası", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("3", { exact: true }).first()).toBeVisible();
  // En yeni iki satır önce okunur; eskiler istenince gelir.
  await expect(page.getByRole("listitem")).toHaveCount(2);
  const waiting = page.getByRole("listitem").first();
  await expect(waiting).toContainText("Yeniden denenecek");
  await expect(waiting).toContainText("3 kayıt işlendi");
  await expect(waiting).toContainText("Sonraki deneme");
  await expect(waiting).toContainText("Sistem kendisi yeniden deneyecek");
  await expect(waiting.getByRole("progressbar")).toHaveCount(0);
  const running = page.getByRole("listitem").nth(1);
  await expect(running).toContainText("Çalışıyor");
  await expect(running).toContainText("9 kaydın 3 tanesi işlendi");
  await expect(running.getByText("%33", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "9");
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(page.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByRole("listitem").first()).toContainText("Yeniden denenecek");
  await expect(page.getByRole("button", { name: "Daha fazla göster", exact: true })).toHaveCount(0);
  expect(f.requests.filter((row) => !/(_get_v1|_list_v1)$/.test(row.op))).toEqual([]);
  // Açılan denetim kaydı çalışmaları önce ister; İşlemler listesinin okumaları başa alınır.
  const native = requestsFor(f.requests, "tracking_directory_get_v1")
    .map(({ r }) => r)
    .sort((left, right) => Number(right.kind === "tracked") - Number(left.kind === "tracked"));
  expect(native.some((r) => r.kind === "tracked" && r.interval !== undefined)).toBe(true);
  // Kart sayıları listenin özetinden gelir; saymak için işler ayrıca istenmez.
  expect(native.some((r) => r.kind === "job")).toBe(false);
  // Yalnız listenin tamamını okuyan istek bütün dizinin özetini ister.
  expect(native.every((r) => (r.kind === "tracked") === (r.summary_scope === undefined))).toBe(
    true,
  );
  // Genel sayılar aralıksız ilk okumadan gelir.
  expect(native[0]).not.toHaveProperty("interval");
});
test("tracking distinguishes definitive partial import counts from worker progress", async ({
  page,
}) => {
  await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1") {
      await send({
        items: [
          {
            ...tracking,
            operation: "import_rows_process_v1",
            state: "failed",
            progress_count: 5,
            total_count: 9,
            next_attempt_at: null,
            import_result: {
              outcome: "partial",
              total_rows: 9,
              applied_rows: 2,
              replayed_rows: 1,
              skipped_rows: 1,
              failed_rows: 1,
              unprocessed_rows: 4,
            },
          },
          {
            ...tracking,
            id: uid(8),
            state: "failed",
            next_attempt_at: null,
            retry_mode: "report_export",
          },
        ].filter(
          ({ kind, state }) =>
            (r.kind === "tracked" || kind === r.kind) && (!r.state || state === r.state),
        ),
        summary: {
          ...summary,
          needs_attention: {
            ...summary.needs_attention,
            total: 9,
            partial_imports: 1,
            report_retries: 1,
          },
          cards: { ...summary.cards, attention: 9 },
        },
        as_of: at,
        next_cursor: null,
      });
    }
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const job = page.getByRole("listitem").filter({ hasText: "Üye içe aktarma" });
  await expect(job).toContainText("Kısmen tamamlandı");
  await expect(job).toContainText("3 satır aktarıldı, 6 satır aktarılamadı.");
  await expect(job).toContainText("9 kaydın 3 tanesi işlendi");
  await expect(job.getByText("3 / 9", { exact: true })).toBeVisible();
  await expect(job.getByRole("button")).toHaveCount(0);
  await expect(job.getByRole("link", { name: "Yeniden dene", exact: true })).toBeVisible();
  // Sekmedeki sayı kaynağın dikkat gerektiren kartıdır.
  await expect(page.getByRole("tab", { name: "İşlemler 9", exact: true })).toBeVisible();
});
test("denied audit source does not become an empty successful table or reveal cached detail", async ({
  page,
}) => {
  await mockCompletion(page, async ({ op, fail }) => {
    if (op === "audit_list_v1") await fail("FORBIDDEN");
  });
  await page.goto(completionUrl("audit"));
  await expect(
    page
      .locator('[data-slot="alert-description"]')
      .filter({ hasText: "Bu kapsamın kayıtları henüz okunamadı." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Kişi bilgileri güncellendi" })).toHaveCount(0);
});

test("audit labels an untitled native subject and rereads once when the source rejects a stale read", async ({
  page,
}) => {
  let reads = 0;
  const { subject_title: _subjectTitle, ...unlabelled } = record;
  const fixture = await mockCompletion(page, async ({ op, send, fail }) => {
    if (op !== "audit_list_v1") return;
    reads += 1;
    if (reads === 1) return fail("VERSION_CONFLICT");
    await send(nativePage([{ ...unlabelled, actor_display: "Güncel okuma" }]));
  });
  await page.goto(completionUrl("audit"));
  const recordRow = page.getByRole("row").filter({ hasText: "Güncel okuma" });
  await expect(recordRow.getByText("Kişi", { exact: true })).toBeVisible();
  // Nesnenin adı tek satırlık ayrı bir okumayla aranır; liste yalnız bir kez yeniden okunur.
  expect(
    requestsFor(fixture.requests, "audit_list_v1").filter(({ r }) => r.query === undefined),
  ).toHaveLength(2);
});

test("audit opens the exact own operation from a record and keeps the record filters", async ({
  page,
}) => {
  const operationId = uid(70);
  const receipt = {
    ...tracking,
    id: operationId,
    operation: "import_rows_process_v1",
    state: "succeeded",
    progress_count: null,
    safe_error_code: null,
    next_attempt_at: null,
    expires_at: "2026-12-17T12:00:00Z",
  };
  const own = {
    ...record,
    operation_state: "succeeded",
    tracking_items: [{ kind: "job", id: operationId }],
  };
  // Kaynak, okuyanın İşlemler'de görmediği işi kayda bağlamaz.
  const foreign = { ...own, id: uid(5), tracking_items: [], actor_display: "System" };
  const f = await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([own, foreign]));
    if (op === "tracking_directory_get_v1")
      await send({
        items: r.query === undefined ? [tracking] : r.query === operationId ? [receipt] : [],
        summary,
        as_of: at,
        next_cursor: null,
      });
  });
  await page.goto(completionUrl("audit"));
  await expect(page.getByRole("tab", { name: "İşlemler 7", exact: true })).toBeVisible();
  const search = page.getByRole("textbox", { name: "Denetim kaydında ara", exact: true });
  await search.fill("Sentetik");
  await expect
    .poll(() => requestsFor(f.requests, "audit_list_v1").at(-1)?.r.query)
    .toBe("Sentetik");

  const detail = page.getByRole("dialog");
  const open = detail.getByRole("button", { name: "İşlem durumunu aç (OP-0070)", exact: true });
  await activate(page.getByRole("row").filter({ hasText: "Sistem" }).getByRole("button"));
  await expect(detail).toBeVisible();
  await expect(open).toHaveCount(0);
  await closeWithDevice(detail.getByRole("button", { name: "Kapat", exact: true }).first());

  await activate(
    page.getByRole("row").filter({ hasText: "Sentetik yönetici" }).getByRole("button"),
  );
  await expect(open).toBeVisible();
  expect((await scanAccessibility(page, "audit-record-detail")).violations).toEqual([]);
  await activate(open);
  const operations = page.getByRole("tabpanel", { name: /^İşlemler/ });
  await expect(operations.getByRole("listitem")).toHaveCount(2);
  const opened = operations.getByRole("listitem").filter({ hasText: "Üye içe aktarma" });
  await expect(opened).toBeFocused();
  await expect(opened).toContainText("Tamamlandı");
  expect((await scanAccessibility(page, "audit-operations")).violations).toEqual([]);
  const exact = requestsFor(f.requests, "tracking_directory_get_v1").find(
    ({ r }) => r.query === operationId,
  )!.r;
  expect(exact).not.toHaveProperty("interval");
  expect(exact.kind).toBe("job");
  await activate(page.getByRole("tab", { name: "Denetim kaydı", exact: true }));
  await expect(search).toHaveValue("Sentetik");
});

test("audit restarts a failed export with its original scope after review", async ({ page }) => {
  const failed = {
    ...tracking,
    state: "failed",
    next_attempt_at: null,
    retry_mode: "report_export",
  };
  const restarted = uid(90);
  const f = await mockCompletion(page, async ({ op, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1")
      await send({ items: [failed], summary, as_of: at, next_cursor: null });
    if (op === "report_export_start_v1") await send({ job_id: restarted });
    if (op === "job_status_get_v1")
      await send({
        id: restarted,
        state: "pending",
        progress_count: 0,
        total_count: null,
        safe_error_code: null,
        result_reference: null,
      });
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  await activate(page.getByRole("button", { name: "Yeniden dene", exact: true }));
  const sheet = page.getByRole("dialog");
  await activate(
    sheet.getByText("İşin özgün kapsamıyla yeniden çalışmasını onaylıyorum.", { exact: true }),
  );
  await activate(sheet.getByRole("button", { name: /başlat/i, exact: true }));
  await expect(sheet).toHaveCount(0);
  const writes = requestsFor(f.requests, "report_export_start_v1");
  expect(writes).toHaveLength(1);
  expect(writes[0]!.r).toMatchObject({ retry_job_id: failed.id });
});

test("audit names every subject from its own authorized source", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  const row = (text: string) => page.getByRole("row").filter({ hasText: text });
  await expect(row("Tahsilat kaydedildi")).toContainText("Burak Kaya · ₺1.800");
  await expect(row("Yoklama düzeltildi")).toContainText("Salsa orta, 3 Kas");
  await expect(row("Rol atandı")).toContainText("Merve Tan · Personel");
  await expect(row("İade yapıldı")).toContainText("Mert Aydın · ₺450");
  await expect(row("Hakediş ödemesi düzeltmesi")).toContainText("Ceren Bulut · ₺1.350");
  await expect(
    page.getByText("21 kayıttan 12 tanesi gösteriliyor.", { exact: true }),
  ).toBeVisible();
  await activate(row("Tahsilat kaydedildi").getByRole("button"));
  const detail = page.getByRole("dialog");
  await expect(detail).toContainText("AU-4135");
  await expect(detail).toContainText("Yöntem: kart");
  // Satır sürümü kullanıcıya bir şey anlatmaz.
  await expect(detail).not.toContainText("Sürüm");
  await closeWithDevice(detail.getByRole("button", { name: "Kapat", exact: true }).first());
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(row("Seans değiştirildi")).toContainText("Bachata orta · 14 Eki 2026 20:00");
  // Satır adları tek tek değil, aynı istekte toplanarak okunur.
  const gathered = requestsFor(f.requests, "page_reads_get_v1").map(({ r }) =>
    r.reads.map(({ operation }) => operation),
  );
  expect(gathered.some((operations) => operations.length > 1)).toBe(true);
  expect(gathered.flat()).toContain("session_get_v1");
});

test("audit lists runs with operations and retries only the failed recipients", async ({
  page,
}) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 3", exact: true }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveText([
    /Seans değişikliği bildirimi: Salsa orta, 6 Kas 2026 19:00OP-2041 · 2 üyeye e-posta ulaşmadı: Ada Örnek \(geçici ret\), Can Örnek \(geçersiz adres\)\. E-posta: 9 üyeye ulaştı, 1 üye kapatmış\./,
    /Toplu bildirim: Yeni dönem duyurusuOP-2040 · 4 alıcıya iletilemedi \(geçersiz adres\)\./,
    /Üye içe aktarma: uyeler-ornek\.csvOP-2038 · Dosya okunamadı, zaman aşımı\./,
    /Dışa aktarma: .*%55/,
    /Dışa aktarma: Denetim kaydı \(son 30 gün\)OP-2036 · Dosya hazır\. Son indirme: 9 Kas 2026 12:01\./,
  ]);
  const run = items.nth(1);
  await expect(run).toContainText("Kısmen tamamlandı");
  await expect(run.getByText("38 / 42", { exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "audit-target-operations")).violations).toEqual([]);

  await activate(run.getByRole("button", { name: "Başarısızları yeniden dene", exact: true }));
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(dialog).toContainText("4 başarısız satır");
  expect(f.retries).toEqual([]);
  await activate(
    dialog
      .locator("label")
      .filter({ has: page.getByRole("checkbox") })
      .last(),
  );
  await activate(dialog.getByRole("button", { name: "Başarısız satırları yeniden dene" }));
  await expect.poll(() => f.retries.length).toBe(1);
  expect(f.retries[0]).toMatchObject({
    automation_id: auditTarget.automation,
    expected_version: 3,
    retry_run: { run_id: auditTarget.run, preview_fingerprint: "b".repeat(64) },
  });
});

test("audit reads only the background work and links its records to it", async ({ page }) => {
  const f = await mockAuditTarget(page, { moved: true });
  await page.goto(completionUrl("audit"));
  const record = page.getByRole("row").filter({ hasText: "Seans taşındı" });
  await expect(record).toContainText("Salsa orta · 6 Kas 2026 18:00 → 19:00");
  await activate(record.getByRole("button"));
  const detail = page.getByRole("dialog");
  // Gerekçe kendi satırındadır; bildirimin sonucu ve ulaşmayan üyeler ayrıntıda yazar.
  await expect(detail.getByRole("term").filter({ hasText: "Gerekçe" })).toBeVisible();
  await expect(detail.getByRole("definition").filter({ hasText: "Salon bakımda" })).toBeVisible();
  await expect(detail.getByRole("listitem")).toHaveText([
    "12 üyeye bildirim gitti",
    "E-posta: 9 üyeye ulaştı, 1 üye kapatmış",
    "2 üyeye e-posta ulaşmadı: Ada Örnek (geçici ret), Can Örnek (geçersiz adres)",
  ]);
  expect((await scanAccessibility(page, "audit-dispatch-record")).violations).toEqual([]);
  await activate(detail.getByRole("button", { name: "İşlem durumunu aç (OP-2041)", exact: true }));
  const panel = page.getByRole("tabpanel", { name: /^İşlemler/ });
  await expect(panel.getByRole("listitem")).toHaveCount(5);
  await expect(panel.getByRole("listitem").first()).toBeFocused();
  // Bağlantı satırın kendi türünü okur; liste yalnız kendi başına süren işleri ister.
  const kinds = requestsFor(f.requests, "tracking_directory_get_v1").map(({ r }) => r.kind);
  expect(new Set(kinds)).toEqual(new Set(["tracked", "notification_dispatch"]));
});

test("audit sends an undelivered notification again and follows it in its row", async ({
  page,
}) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 3", exact: true }));
  const row = page.getByRole("listitem").filter({ hasText: "Seans değişikliği bildirimi" });
  await expect(row).toContainText("Kısmen tamamlandı");
  await expect(row.getByText("10 / 12", { exact: true })).toBeVisible();
  await activate(row.getByRole("button", { name: "Başarısızları yeniden dene", exact: true }));
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Yeniden deneme başladı, 1 e-posta sıraya alındı." }),
  ).toBeVisible();
  await expect(row).toContainText("Çalışıyor");
  await expect(row).toContainText("1 yanıt bekliyor");
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "İşlemler 2", exact: true })).toBeVisible();
  const writes = requestsFor(f.requests, "notification_dispatch_retry_v1");
  expect(writes).toHaveLength(1);
  expect(writes[0]!.r).toMatchObject({ center_id: I.center, dispatch_id: auditTarget.dispatch });
});

test("audit exports the filtered records as background work", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  const button = page.getByRole("button", { name: "Kaydı dışa aktar", exact: true });
  await expect(button).toHaveAccessibleDescription("Son 30 gün, 21 kayıt");
  await page
    .getByRole("combobox", { name: "Modül", exact: true })
    .selectOption({ label: "Güvenlik" });
  await expect(button).toHaveAccessibleDescription("Son 30 gün, 2 kayıt");
  await activate(button);
  const started = page.getByRole("listitem").filter({ hasText: "Sırada" });
  await expect(started).toContainText("Dışa aktarma: Denetim kaydı (son 30 gün)");
  await expect(started).toBeFocused();
  await expect(started.getByRole("button")).toHaveCount(0);
  const listed = requestsFor(f.requests, "audit_list_v1").at(-1)!.r;
  const exported = requestsFor(f.requests, "audit_center_export_v1");
  expect(exported).toHaveLength(1);
  // Dosya ekrandaki süzgeçlerle, reddedilen denemeler dahil bütün sonuçları içerir.
  expect(exported[0]!.r).toMatchObject({
    module: "SECURITY",
    interval: listed.interval,
    outcome: "all",
  });
});

test("audit explains a refused export and keeps the page on the records", async ({ page }) => {
  await mockAuditTarget(page, { exportRefusal: "FORBIDDEN" });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("radio", { name: "Tümü", exact: true }));
  await activate(page.getByRole("button", { name: "Kaydı dışa aktar", exact: true }));
  await expect(page.locator('[data-slot="alert-description"]')).toHaveText(
    "Dışa aktarma başlatılamadı. Daha kısa bir dönem seçip yeniden dene.",
  );
  await expect(page.getByRole("tab", { name: "Denetim kaydı", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("audit status cards filter the operations they count", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(5);
  const card = (name: string) =>
    page.getByRole("button", { name: `Yalnız ${name} işlemleri göster`, exact: true });
  await activate(card("Dikkat gerektiren"));
  await expect(card("Dikkat gerektiren")).toHaveAttribute("aria-pressed", "true");
  // Kartın üstündeki seçim alanı sayıyı örtmez.
  await page.mouse.move(0, 0);
  await expect(card("Dikkat gerektiren")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(items).toHaveText([
    /^Seans değişikliği bildirimi/,
    /^Toplu bildirim/,
    /^Üye içe aktarma/,
  ]);
  expect((await scanAccessibility(page, "audit-operation-filter")).violations).toEqual([]);
  await activate(card("Çalışıyor"));
  await expect(card("Dikkat gerektiren")).toHaveAttribute("aria-pressed", "false");
  await expect(items).toHaveText([/^Dışa aktarma/]);
  await activate(card("Yeniden denenecek"));
  await expect(page.getByText("Bu durumda işlem yok.", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Tümünü göster", exact: true }));
  await expect(items).toHaveCount(5);
  await expect(card("Yeniden denenecek")).toHaveAttribute("aria-pressed", "false");
  const narrowed = requestsFor(f.requests, "tracking_directory_get_v1").filter(
    ({ r }) => r.card !== undefined,
  );
  expect(narrowed.length).toBeGreaterThan(0);
  // Kart ile listesi aynı adı ister; her kart tek okumadır.
  expect(narrowed.map(({ r }) => r.card)).toEqual(["attention", "running", "retry"]);
  expect(narrowed.every(({ r }) => r.kind === "tracked" && r.state === undefined)).toBe(true);
});

test("audit shows other people's work without offering to run it", async ({ page }) => {
  const f = await mockAuditTarget(page, { others: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(11);
  await expect(items.nth(5)).toContainText(
    "Etkinlik iptali bildirimi: Tango Milonga Atölyesi, 12 Eki 2026 20:00OP-3001 · Mehmet K. · 9 üyeye bildirim gitti. E-posta: 7 üyeye ulaştı, 2 üye kapatmış.",
  );
  await expect(items.nth(6)).toContainText(
    "OP-3002 · Mehmet K. · Dosya hazır, başlatan kişi indirebilir.",
  );
  await expect(items.nth(7)).toContainText("OP-3003 · Elif K.");
  await expect(items.nth(8)).toContainText("Üye içe aktarma: eylul-uyeleri.csvOP-3004 · Elif K.");
  await expect(items.nth(9)).toContainText("OP-3005 · Silinmiş kullanıcı");
  await expect(items.nth(9)).not.toContainText("Eski Ad");
  // Üyenin silme işini yönetici izler; adı ikinci kez yazılmaz.
  await expect(items.nth(10)).toContainText(
    "Hesap silme: Derya SönmezOP-3006 · Üye 6 Kas 2026 10:00 zamanına kadar vazgeçebilir.",
  );
  for (const index of [5, 6, 7, 8, 9, 10]) {
    await expect(items.nth(index).getByRole("button")).toHaveCount(0);
    await expect(items.nth(index).getByRole("link")).toHaveCount(0);
  }
  // Kendi dosyasını indirebilir.
  await expect(items.nth(4).getByRole("button", { name: "İndir", exact: true })).toBeVisible();
  // Kaynağın verdiği ad ve saat için ayrıca okuma yapılmaz.
  expect(
    requestsFor(f.requests, "page_reads_get_v1").some(({ r }) =>
      JSON.stringify(r).includes(uid(3101)),
    ),
  ).toBe(false);
});

test("audit explains every kind of background work from its own row", async ({ page }) => {
  const f = await mockAuditTarget(page, { every: true, imports: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(5 + 11 + 2);
  const lines: [code: string, title: string, state: string, note: string][] = [
    ["OP-3201", "Hesap silme: Üye 1", "Çalışıyor", "Hesap verileri siliniyor."],
    [
      "OP-3202",
      "Hesap silme: Üye 2",
      "Yeniden denenecek",
      "Sistem kendisi yeniden deneyecek, senin yapacağın bir şey yok.",
    ],
    [
      "OP-3203",
      "Hesap silme: Üye 3",
      "Takıldı",
      "Otomatik denemeler sonuç vermedi. Platform desteğine 00AA00BB00CC kodunu ilet.",
    ],
    ["OP-3204", "Hesap silme: Üye 4", "Tamamlandı", "Silme tamamlandı: 20 Eki 2026 13:00."],
    ["OP-3205", "Hesap silme: Üye 5", "İptal edildi", "Üye vazgeçti, hesap silinmedi."],
    [
      "OP-3206",
      "Organizasyon silme: Ritim Stüdyo",
      "Takıldı",
      "Saklanması gereken kayıtlar silmeyi durdurdu. Platform desteğine 00DD00EE00FF kodunu ilet. Kalan: dışa aktarma dosyaları, yedekler.",
    ],
    [
      "OP-3207",
      "Toplu takip görevi: Pasif üye takibi",
      "Kısmen tamamlandı",
      "2 üye için görev oluşturulamadı (bağlı kayıt bulunamadı, gereken yetki bulunamadı).",
    ],
    [
      "OP-3208",
      "Dışa aktarma: Organizasyon verisi",
      "Tamamlandı",
      "Dosya hazır. Son indirme: 9 Kas 2026 12:01.",
    ],
    [
      "OP-3209",
      "Dışa aktarma: Denetim kaydı (tümü)",
      "Başarısız",
      "Plan sınırına ulaşıldı. Daha kısa bir dönem seçip yeniden dışa aktar.",
    ],
    [
      "OP-3210",
      "Seans iptali bildirimi: Salsa orta, 6 Kas 2026 19:00",
      "Başarısız",
      "2 üyeye e-posta ulaşmadı: Ada Örnek (sağlayıcı yanıt vermedi), Can Örnek (sağlayıcı yanıt vermedi). Gerekçe: Eğitmen hasta",
    ],
    [
      "OP-3211",
      "Seans değişikliği bildirimi: Salsa orta, 6 Kas 2026 19:00",
      "Çalışıyor",
      "8 üyeye bildirim gitti. E-posta: 5 üyeye ulaştı, 3 yanıt bekliyor.",
    ],
    ["OP-3511", "Üye içe aktarma: students.csv", "Tamamlandı", "7 üye içe aktarıldı."],
    ["OP-3512", "Aday içe aktarma: crm_applications.csv", "Tamamlandı", "4 aday içe aktarıldı."],
  ];
  for (const [code, title, state, note] of lines) {
    const item = items.filter({ hasText: code });
    await expect(item).toContainText(`${title}${code}`);
    await expect(item).toContainText(state);
    await expect(item.getByText(`${code} · ${note}`, { exact: true })).toBeVisible();
  }
  // Hedefteki gibi hiçbir sonuçlanmış satır yalnız kodla kalmaz.
  for (const text of await items.filter({ hasText: "Tamamlandı" }).allTextContents())
    expect(text).toMatch(/OP-\d{4} · .+\./);
  await expect(page.getByText(/future_|_minor|RESOURCE_/)).toHaveCount(0);
  await expect(
    items.filter({ hasText: "OP-3210" }).getByRole("button", { name: "Yeniden dene", exact: true }),
  ).toBeVisible();
  expect((await scanAccessibility(page, "audit-operation-details")).violations).toEqual([]);
  // Organizasyon verisi bir merkeze bağlı değildir; dosyası merkezsiz istenir.
  const download = page.waitForEvent("download");
  await activate(
    items.filter({ hasText: "OP-3208" }).getByRole("button", { name: "İndir", exact: true }),
  );
  expect((await download).suggestedFilename()).toBe("organization.zip");
  expect(requestsFor(f.requests, "report_file_get_v1").at(-1)!.r).toMatchObject({
    center_id: null,
    job_id: uid(3208),
  });
});

test("audit searches the center's operations without changing the card counts", async ({
  page,
}) => {
  const f = await mockAuditTarget(page, { others: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 5", exact: true }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(11);
  const search = page.getByRole("textbox", { name: "İşlemlerde ara", exact: true });
  await search.fill("Mehmet");
  await expect(items).toHaveText([/^Etkinlik iptali bildirimi/, /^Dışa aktarma/]);
  await expect(page.getByRole("tab", { name: "İşlemler 5", exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "audit-operation-search")).violations).toEqual([]);
  // Görünen işlem adı, kaynağın bildiği kodlarla aranır.
  await search.fill("hesap silme");
  await expect(items).toHaveText([/^Hesap silme/]);
  expect(requestsFor(f.requests, "tracking_directory_get_v1").at(-1)!.r).toMatchObject({
    query: "hesap silme",
    query_actions: expect.arrayContaining(["account_delete_apply_v1"]),
  });
  await activate(
    page.getByRole("button", { name: "Yalnız Dikkat gerektiren işlemleri göster", exact: true }),
  );
  await expect(page.getByText("Aramana uyan işlem yok.", { exact: true })).toBeVisible();
  await search.fill("");
  await expect(items.first()).toContainText("Seans değişikliği bildirimi");
});

test("audit keeps the read operations when a later refresh is unavailable, but not when access is lost", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(at) });
  let refusal: "TEMPORARY_FAILURE" | "SERVICE_UNAVAILABLE" | "FORBIDDEN" | undefined;
  const f = await mockCompletion(page, async ({ op, r, send, fail }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1") {
      if (refusal && r.kind === "tracked") return fail(refusal);
      await send({
        ...directoryPage(r.kind === "tracked" ? [tracking] : [], r),
        summary: {
          total: 1,
          previews: 0,
          operations: 0,
          jobs: 1,
          attention: 0,
          running: 0,
          retry: 1,
          completed: 0,
          cards: { attention: 0, running: 0, retry: 1, completed: 0 },
        },
        as_of: at,
      });
    }
  });
  const lists = () =>
    requestsFor(f.requests, "tracking_directory_get_v1").filter(({ r }) => r.kind === "tracked")
      .length;
  const open = async (name: RegExp) => activate(page.getByRole("tab", { name }));
  await page.goto(completionUrl("audit"));
  await open(/^İşlemler/);
  const rows = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  const alert = page.locator('[data-slot="alert-description"]');
  await expect(rows).toHaveCount(1);
  // Az önce okunan liste sekme değişince yeniden istenmez.
  await open(/^Denetim kaydı/);
  await open(/^İşlemler/);
  await expect(rows).toHaveCount(1);
  expect(lists()).toBe(1);
  refusal = "SERVICE_UNAVAILABLE";
  await page.clock.fastForward(60_000);
  await open(/^Denetim kaydı/);
  await page.clock.fastForward(60_000);
  await open(/^İşlemler/);
  await expect(alert).toHaveText("Liste yenilenemedi. Son okunan kayıtlar gösteriliyor.");
  await expect(rows).toHaveCount(1);
  // Sunucunun süre aşımında döndürdüğü kod da listeyi kaldırmaz.
  refusal = "TEMPORARY_FAILURE";
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect.poll(lists).toBe(4);
  await expect(alert).toHaveText("Liste yenilenemedi. Son okunan kayıtlar gösteriliyor.");
  await expect(rows).toHaveCount(1);
  refusal = "FORBIDDEN";
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect(alert).toHaveText("Bu kapsamın kayıtları henüz okunamadı.");
  await expect(rows).toHaveCount(0);
  refusal = undefined;
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect(rows).toHaveCount(1);
  await expect(alert).toHaveCount(0);
});

test("audit recovers by itself from one slow moment at the source and reads the open list first", async ({
  page,
}) => {
  const failed = new Set<string>();
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await mockCompletion(page, async ({ op, r, send, fail }) => {
    if (op === "audit_list_v1") {
      if (!failed.has(op)) {
        failed.add(op);
        return fail("TEMPORARY_FAILURE");
      }
      await released;
      await send(nativePage([record]));
    }
    if (op === "tracking_directory_get_v1")
      await send({ ...directoryPage([], r), summary, as_of: at });
  });
  const tracked = () =>
    requestsFor(f.requests, "tracking_directory_get_v1").filter(({ r }) => r.kind === "tracked");
  await page.goto(completionUrl("audit"));
  await expect.poll(() => requestsFor(f.requests, "audit_list_v1").length).toBe(2);
  expect(tracked()).toHaveLength(0);
  release();
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.locator('[data-slot="alert-description"]')).toHaveCount(0);
  await expect.poll(() => tracked().length).toBe(1);
});

test("audit without the automation feature shows only its own operations", async ({ page }) => {
  await mockAuditTarget(page, { runs: "forbidden" });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 2", exact: true }));
  await expect(page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem")).toHaveCount(
    4,
  );
  await expect(page.getByText("Toplu bildirim ve otomasyon işleri okunamadı.")).toHaveCount(0);
});

test("audit shows sign-ins and finished runs with the center records", async ({ page }) => {
  await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  const rows = page.getByRole("row");
  const phone = rows.filter({ hasText: "4 Kas 2026 12:20" });
  await expect(phone).toContainText("Ayşe Y.");
  await expect(phone).toContainText("Hesap");
  const run = rows.filter({ hasText: "Toplu bildirim gönderildi" });
  await expect(run).toContainText("Yeni dönem duyurusu · 42 alıcı");
  await expect(run).toContainText("Sistem");
  await expect(run).toContainText("Başarısız");
  await expect(rows.filter({ hasText: "Belge sürümü yayınlandı" })).toContainText(
    "Sağlık ve sorumluluk beyanı v2",
  );
  await activate(phone.getByRole("button", { name: "Giriş", exact: true }));
  const detail = page.getByRole("dialog");
  await expect(detail).toContainText("Güvenlik");
  await expect(detail).toContainText("Safari, iPhone");
  await closeWithDevice(detail.getByRole("button", { name: "Kapat", exact: true }).first());

  const result = page.getByRole("combobox", { name: "Sonuç", exact: true });
  await result.selectOption({ label: "Başarısız" });
  // Başlık satırı ve başarısız çalışma.
  await expect(rows).toHaveCount(2);
  await expect(run).toBeVisible();
  await result.selectOption({ label: "Reddedildi" });
  await expect(page.getByText("Bu filtreye uyan kayıt yok.", { exact: true })).toBeVisible();
  await result.selectOption({ label: "Tüm sonuçlar" });
  await page.getByRole("combobox", { name: "Modül", exact: true }).selectOption({
    label: "Güvenlik",
  });
  await expect(rows).toHaveCount(3);
});

test("audit shows a manager the sign-ins and security events of other people", async ({ page }) => {
  const f = await mockAuditTarget(page, { staffSecurity: true });
  await page.goto(completionUrl("audit"));
  const rows = page.getByRole("row");
  const detail = page.getByRole("dialog");
  const module = page.getByRole("combobox", { name: "Modül", exact: true });
  await module.selectOption({ label: "Güvenlik" });
  // Başlık, okuyanın iki girişi ve çalışanın üç olayı; aynı olay ikinci kez eklenmez.
  await expect(rows).toHaveCount(6);
  expect(requestsFor(f.requests, "audit_list_v1").at(-1)!.r).toMatchObject({ module: "SECURITY" });
  await expect(rows.filter({ hasText: "Elif K." })).toHaveCount(3);
  await expect(rows.filter({ hasText: "Doğrulama uygulaması kaldırıldı" })).toContainText("Hesap");
  const closed = rows.filter({ hasText: "Diğer oturumlar kapatıldı" });
  await activate(closed.getByRole("button"));
  await expect(detail).toContainText("3 oturum kapatıldı");
  await expect(detail).toContainText("Chrome, Windows · İstanbul (yaklaşık)");
  await expect(detail).toContainText("Güvenlik");
  await closeWithDevice(detail.getByRole("button", { name: "Kapat", exact: true }).first());
  await module.selectOption({ label: "Tüm modüller" });
  await page
    .getByRole("textbox", { name: "Denetim kaydında ara", exact: true })
    .fill("Diğer oturumlar");
  await expect(rows).toHaveCount(2);
  await expect(closed).toBeVisible();
  expect(requestsFor(f.requests, "audit_list_v1").at(-1)!.r.query_actions).toEqual([
    "other_sessions_revoked",
  ]);
  // Olaylar tek kaynaktan gelir; okuyanın kendi hesabı ayrıca okunmaz.
  expect(requestsFor(f.requests, "account_sessions_list_v1")).toHaveLength(0);
  expect(requestsFor(f.requests, "account_security_history_get_v1")).toHaveLength(0);
});

test("audit lets a manager run another person's failed import again", async ({ page }) => {
  const f = await mockAuditTarget(page, { others: true, rerunOthers: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const job = page.getByRole("listitem").filter({ hasText: "eylul-uyeleri.csv" });
  await expect(job).toContainText("Elif K.");
  await activate(job.getByRole("button", { name: "Yeniden dene", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("eylul-uyeleri.csv");
  await activate(sheet.getByRole("button", { name: /önizle/i }));
  await expect.poll(() => requestsFor(f.requests, "import_preview_v1").length).toBe(1);
  expect(requestsFor(f.requests, "import_preview_v1")[0]!.r).toMatchObject({
    file_id: importSource.file_id,
    mapping: importSource.mapping,
  });
});

test("audit sends a failed import back to the import screen", async ({ page }) => {
  // Saklanan dosyası artık okunamayan içe aktarma yeniden başlatılamaz.
  await mockAuditTarget(page, { importFile: "removed" });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 3", exact: true }));
  const job = page.getByRole("listitem").filter({ hasText: "Üye içe aktarma" });
  await expect(job.getByRole("link", { name: "Yeniden dene", exact: true })).toHaveAttribute(
    "href",
    /\/reports\?action=import$/,
  );
});

test("audit reruns a failed import from its stored file", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 3", exact: true }));
  const job = page.getByRole("listitem").filter({ hasText: "Üye içe aktarma" });
  await activate(job.getByRole("button", { name: "Yeniden dene", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("uyeler-ornek.csv");
  await expect(sheet.locator('input[type="file"]')).toHaveCount(0);
  expect(requestsFor(f.requests, "import_preview_v1")).toHaveLength(0);
  await activate(sheet.getByRole("button", { name: /önizle/i }));
  await expect.poll(() => requestsFor(f.requests, "import_preview_v1").length).toBe(1);
  // Kaynağın sakladığı dosya, eşleme ve kaynak adı değişmeden gider; dosya yeniden yüklenmez.
  expect(requestsFor(f.requests, "import_preview_v1")[0]!.r).toMatchObject({
    file_id: importSource.file_id,
    mapping: importSource.mapping,
    source_namespace: importSource.source_namespace,
  });
  expect(requestsFor(f.requests, "import_upload_prepare_v1")).toHaveLength(0);
});

test("audit shows attempts, old and new values, device and retention from the source", async ({
  page,
}) => {
  const f = await mockAuditTarget(page, { supplied: true });
  await page.goto(completionUrl("audit"));
  const row = (text: string) => page.getByRole("row").filter({ hasText: text });
  const detail = page.getByRole("dialog");
  const read = async (text: string, lines: string[]) => {
    await activate(row(text).getByRole("button"));
    for (const line of lines) await expect(detail).toContainText(line);
    await closeWithDevice(detail.getByRole("button", { name: "Kapat", exact: true }).first());
    await expect(detail).toHaveCount(0);
  };
  await expect(row("Hakediş ödemesi kaydı denendi")).toContainText("Reddedildi");
  await expect(row("Hakediş ödemesi kaydı denendi")).toContainText("Elif Kara · ₺1.800");
  await expect(row("İade yapıldı")).toContainText("Başarısız");
  await activate(row("Yoklama düzeltildi").getByRole("button"));
  await expect(
    page.getByRole("dialog").getByRole("definition").filter({ hasText: "Yanlış işaretlendi" }),
  ).toBeVisible();
  await closeWithDevice(
    page.getByRole("dialog").getByRole("button", { name: "Kapat", exact: true }).first(),
  );
  await expect(row("Ayar değişti")).toContainText("Üye hatırlatmaları");
  await expect(row("Yoklama düzeltildi")).toContainText("Salsa orta, 3 Kas 2026 · Derya Sönmez");
  await expect(row("Hak düzeltildi")).toContainText("Onur Çelik · 8 derslik paket");
  await expect(row("Dondurma uygulandı")).toContainText("Nehir Gür · 5 gün");
  await read("Yoklama düzeltildi", [
    "Gelmedi → Geldi",
    "Chrome, Windows · İstanbul (yaklaşık)",
    "Bu kayıt değiştirilemez ve silinemez. Organizasyon silinene dek saklanır.",
  ]);
  await read("Hak düzeltildi", ["Kalan ders: 1 → 2", "GerekçeTelafi"]);
  await read("Dondurma uygulandı", ["Başlangıç 5 Kas 2026, bitiş 10 Kas 2026"]);
  await read("Hakediş ödemesi kaydı denendi", [
    "Bu işlem için yetkisi yok",
    "İşlem zamanı: 4 Kas 2026 11:10",
    "90 gün saklanır.",
  ]);
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(row("Seans taşındı")).toContainText("Bachata orta · 14 Eki 2026 19:00 → 20:00");
  await read("Paket sürümü yayınlandı", ["Fiyat ₺1.700 → ₺1.800 (yeni satışlar)"]);
  expect((await scanAccessibility(page, "audit-target-records")).violations).toEqual([]);

  await page
    .getByRole("combobox", { name: "Sonuç", exact: true })
    .selectOption({ label: "Reddedildi" });
  // Başlık satırı ve reddedilen deneme.
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("1 kayıttan 1 tanesi gösteriliyor.", { exact: true })).toBeVisible();
  expect(requestsFor(f.requests, "audit_list_v1").at(-1)!.r.outcome).toBe("rejected");
});

test("audit opens an import's job from its single record", async ({ page }) => {
  const jobId = uid(72);
  const imported = {
    ...record,
    id: uid(6),
    action: "import_apply_v1",
    subject: { type: "import_jobs", id: jobId },
    operation_id: uid(73),
    operation_state: "succeeded",
    tracking_items: [{ kind: "job", id: jobId }],
    job_result: "partial",
    contains_personal_data: null,
    effects: { rows_applied: 38, rows_skipped: 4, rows_failed: 0 },
  };
  const job = {
    kind: "job",
    id: jobId,
    created_at: at,
    operation: "import_rows_process_v1",
    state: "succeeded",
    progress_count: 42,
    total_count: 42,
    safe_error_code: null,
    next_attempt_at: null,
    result_reference: null,
    expires_at: null,
    retry_mode: "none",
    audit_event_id: null,
  };
  const f = await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([imported]));
    if (op === "tracking_directory_get_v1")
      await send({
        items: r.query === undefined || r.query === jobId ? [job] : [],
        summary,
        as_of: at,
        next_cursor: null,
      });
  });
  await page.goto(completionUrl("audit"));
  const row = page.getByRole("row").filter({ hasText: "Üyeler içe aktarıldı" });
  await expect(row).toContainText("Başarılı");
  await activate(row.getByRole("button"));
  const detail = page.getByRole("dialog");
  await expect(detail).toContainText("38 aktarıldı, 4 atlandı");
  await activate(detail.getByRole("button", { name: "İşlem durumunu aç (OP-0072)", exact: true }));
  const operations = page.getByRole("tabpanel", { name: /^İşlemler/ });
  await expect(operations.getByRole("listitem")).toBeFocused();
  expect(
    requestsFor(f.requests, "tracking_directory_get_v1").some(({ r }) => r.query === uid(73)),
  ).toBe(false);
});

test("audit searches by the Turkish action name and by the short record code", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  const search = page.getByRole("textbox", { name: "Denetim kaydında ara", exact: true });
  const rows = page.getByRole("row");
  await search.fill("dondurma uygulandı");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("Nehir Gür");
  expect(requestsFor(f.requests, "audit_list_v1").at(-1)!.r.query_actions).toEqual([
    "freeze_preview_v1",
    "freeze_apply_v1",
  ]);
  await search.fill("AU-4135");
  await expect(rows.nth(1)).toContainText("Tahsilat kaydedildi");
  await expect(rows).toHaveCount(2);
});
