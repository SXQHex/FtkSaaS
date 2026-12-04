import { activate, closeWithDevice, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import {
  mockCompletion,
  completionUrl,
  nativePage,
  requestsFor,
  uid,
  at,
} from "./pro-completion-fixture.js";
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
};
test("audit uses native module/search/cursor and escaped source detail, with keyboard access", async ({
  page,
}) => {
  let exportDenied = true;
  const f = await mockCompletion(page, async ({ op, r, send, fail }) => {
    if (op === "audit_list_v1")
      await send(
        nativePage(
          [
            {
              ...record,
              id: r.page.cursor ? uid(3) : record.id,
              subject_title: r.page.cursor ? "İkinci sentetik kişi" : record.subject_title,
            },
          ],
          r.page.cursor ? null : "audit-next",
        ),
      );
    if (op === "audit_center_export_v1") {
      if (exportDenied) return fail("FORBIDDEN");
      await send({
        filename: `audit-${I.center}.csv`,
        mime: "text/csv",
        csv: "id,action\r\nsynthetic,person_update_v1\r\n",
        row_count: 1,
        as_of: at,
      });
    }
  });
  await page.goto(completionUrl("audit"));
  const row = page.getByRole("row").filter({ hasText: "Sentetik kişi" });
  await expect(row).toBeVisible();
  const openDetail = row.getByRole("button", { name: "person_update_v1", exact: true });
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
  await expect(detail).toContainText("Kişiler ve üyelik ilişkileri");
  await expect(detail.locator("script")).toHaveCount(0);
  await closeWithDevice(detail.getByRole("button", { name: /^(Close|Kapat|Vazgeç)$/ }).first());
  await page.getByRole("combobox", { name: "Modül", exact: true }).selectOption({
    label: "Kişiler ve üyelik ilişkileri",
  });
  await page.getByRole("textbox", { name: "Denetim kaydında ara", exact: true }).fill("Sentetik");
  await expect
    .poll(() => f.requests.filter((row) => row.op === "audit_list_v1").at(-1)?.r.query)
    .toBe("Sentetik");
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(page.getByText("İkinci sentetik kişi", { exact: true })).toBeVisible();
  const last = f.requests.filter((row) => row.op === "audit_list_v1").at(-1)!.r;
  expect(last).toMatchObject({ module: "M03", query: "Sentetik", page: { cursor: "audit-next" } });
  expect(last).not.toHaveProperty("subject");
  const exportButton = page.getByRole("button", {
    name: "Denetim kayıtlarını indir (CSV)",
    exact: true,
  });
  await activate(exportButton);
  await expect(
    page.getByText("Bu kapsamdaki denetim kayıtları indirilemedi.", { exact: true }),
  ).toBeVisible();
  exportDenied = false;
  const download = page.waitForEvent("download");
  await activate(exportButton);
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
test("tracking preserves native global counters, nullable denominator, filters and read-only refresh on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const f = await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1")
      await send({
        items: r.page.cursor
          ? [
              {
                ...tracking,
                id: uid(4),
                state: "running",
                progress_count: 3,
                total_count: 9,
                safe_error_code: null,
                next_attempt_at: null,
              },
            ]
          : [tracking],
        summary,
        as_of: at,
        next_cursor: r.page.cursor ? null : "tracking-next",
      });
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("radio", { name: "Tümü", exact: true }));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  await expect(page.getByText("report_build_v1", { exact: true })).toBeVisible();
  await expect(page.getByText("3", { exact: true })).toBeVisible();
  await expect(page.getByRole("listitem")).toContainText("Yeniden deneme bekliyor");
  await expect(page.getByRole("listitem")).toContainText("3 kayıt işlendi");
  await expect(page.getByRole("listitem")).toContainText("Sonraki deneme");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(page.getByRole("listitem")).toContainText("Çalışıyor");
  await expect(page.getByRole("listitem")).toContainText("9 kaydın 3 tanesi işlendi");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "9");
  await activate(page.getByRole("button", { name: "Önceki sayfa", exact: true }));
  await page.getByRole("combobox", { name: "Kayıt türü", exact: true }).selectOption("job");
  await page
    .getByRole("textbox", { name: "Durum kodu (isteğe bağlı)", exact: true })
    .fill("retry_wait");
  await expect
    .poll(() => f.requests.filter((row) => row.op === "tracking_directory_get_v1").at(-1)?.r.state)
    .toBe("retry_wait");
  await activate(page.getByRole("button", { name: "Durumu güncelle", exact: true }));
  await expect(page.getByRole("listitem")).toContainText("Yeniden deneme bekliyor");
  expect(f.requests.filter((row) => !/(_get_v1|_list_v1)$/.test(row.op))).toEqual([]);
  const native = f.requests.filter((row) => row.op === "tracking_directory_get_v1").at(-1)!.r;
  expect(native).toMatchObject({ kind: "job", state: "retry_wait" });
  expect(native).not.toHaveProperty("interval");
});
test("tracking distinguishes definitive partial import counts from worker progress", async ({
  page,
}) => {
  await mockCompletion(page, async ({ op, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1") {
      await send({
        items: [
          {
            ...tracking,
            operation: "import_rows_process_v1",
            state: "failed",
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
          {
            ...tracking,
            kind: "preview",
            id: uid(9),
            operation: "document_publication_preview_v1",
            state: "expired",
            expires_at: at,
            progress_count: null,
            total_count: null,
            next_attempt_at: null,
            safe_error_code: null,
            retry_mode: "none",
          },
        ],
        summary,
        as_of: at,
        next_cursor: null,
      });
    }
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const job = page.getByRole("listitem").filter({ hasText: "import_rows_process_v1" });
  await expect(job).toContainText("Kısmen uygulandı · 9 satır · 2 uygulandı");
  await expect(job).toContainText("4 işlenmedi");
  await expect(job).toContainText("9 kaydın 3 tanesi işlendi");
  await expect(page.getByRole("listitem").filter({ hasText: "report_build_v1" })).toContainText(
    "Dışa aktarma Raporlar ekranından yeniden başlatılabilir.",
  );
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "report_build_v1" })
      .getByRole("link", { name: "Raporlar", exact: true }),
  ).toHaveAttribute("href", new URL(completionUrl("reports")).pathname);
  const expired = page.getByRole("listitem").filter({ hasText: "document_publication_preview_v1" });
  await expect(expired).toContainText("Önizleme süresi doldu");
  await expect(expired).toContainText("Son geçerlilik: 17.11.2026 15:00 Europe/Istanbul");
  await expect(expired.getByRole("button")).toHaveCount(0);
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
  await expect(page.getByRole("button", { name: "person_update_v1" })).toHaveCount(0);
});

test("audit renders the native subject type and returns to the first page after a stale cursor", async ({
  page,
}) => {
  let firstPages = 0;
  const { subject_title: _subjectTitle, ...unlabelled } = record;
  const fixture = await mockCompletion(page, async ({ op, r, send, fail }) => {
    if (op !== "audit_list_v1") return;
    if (r.page.cursor) return fail("VERSION_CONFLICT");
    firstPages += 1;
    await send(
      nativePage(
        [{ ...unlabelled, actor_display: firstPages === 1 ? "İlk okuma" : "Güncel okuma" }],
        firstPages === 1 ? "stale" : null,
      ),
    );
  });
  await page.goto(completionUrl("audit"));
  const recordRow = page.getByRole("row").filter({ hasText: "İlk okuma" });
  await expect(recordRow.getByText("people", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(page.getByText("Güncel okuma", { exact: true })).toBeVisible();
  expect(requestsFor(fixture.requests, "audit_list_v1").map(({ r }) => r.page.cursor)).toEqual([
    undefined,
    "stale",
    undefined,
  ]);
});
