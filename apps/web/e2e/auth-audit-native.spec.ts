import { activate, closeWithDevice, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import {
  mockCompletion,
  completionUrl,
  nativePage,
  nativeMutation,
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
  await expect(detail.locator("script")).toHaveCount(0);
  await closeWithDevice(detail.getByRole("button", { name: /^(Close|Kapat|Vazgeç)$/ }).first());
  await page.getByRole("combobox", { name: "Modül", exact: true }).selectOption({
    label: "Üyeler",
  });
  await page.getByRole("textbox", { name: "Denetim kaydında ara", exact: true }).fill("Sentetik");
  await expect
    .poll(() => f.requests.filter((row) => row.op === "audit_list_v1").at(-1)?.r.query)
    .toBe("Sentetik");
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(page.getByText("İkinci sentetik kişi", { exact: true })).toBeVisible();
  await expect(page.getByText("Sentetik kişi", { exact: true })).toBeVisible();
  await expect(page.getByText("2 kayıt gösteriliyor.", { exact: true })).toBeVisible();
  const last = f.requests.filter((row) => row.op === "audit_list_v1").at(-1)!.r;
  expect(last).toMatchObject({ module: "M03", query: "Sentetik", page: { cursor: "audit-next" } });
  expect(last).not.toHaveProperty("subject");
  const exportButton = page.getByRole("button", {
    name: "Kaydı dışa aktar",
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
test("tracking preserves native global counters, nullable denominator and read-only paging on mobile", async ({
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
  await activate(page.getByRole("tab", { name: "İşlemler 7", exact: true }));
  await expect(page.getByText("Rapor dosyası", { exact: true })).toBeVisible();
  await expect(page.getByText("3", { exact: true })).toBeVisible();
  await expect(page.getByRole("listitem")).toContainText("Yeniden denenecek");
  await expect(page.getByRole("listitem")).toContainText("3 kayıt işlendi");
  await expect(page.getByRole("listitem")).toContainText("Sonraki deneme");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(page.getByRole("listitem")).toHaveCount(2);
  const running = page.getByRole("listitem").nth(1);
  await expect(running).toContainText("Çalışıyor");
  await expect(running).toContainText("9 kaydın 3 tanesi işlendi");
  await expect(running.getByText("%33", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "9");
  await expect(page.getByRole("listitem").first()).toContainText("Yeniden denenecek");
  await expect(page.getByRole("button", { name: "Daha fazla göster", exact: true })).toHaveCount(0);
  expect(f.requests.filter((row) => !/(_get_v1|_list_v1)$/.test(row.op))).toEqual([]);
  const native = requestsFor(f.requests, "tracking_directory_get_v1").map(({ r }) => r);
  expect(native.some((r) => r.kind === "all" && r.page.cursor === "tracking-next")).toBe(true);
  expect(native.some((r) => r.kind === "job" && r.page.limit === 200)).toBe(true);
  for (const r of native) expect(r).not.toHaveProperty("interval");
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
        ].filter(({ kind }) => r.kind === "all" || kind === r.kind),
        summary,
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
  // Kaynağın 7 önizlemesine kısmi içe aktarma ile yeniden başlatılabilir rapor eklenir.
  await expect(page.getByRole("tab", { name: "İşlemler 9", exact: true })).toBeVisible();
  const expired = page.getByRole("listitem").filter({ hasText: "Belge sürümü yayını" });
  await expect(expired).toContainText("Onay süresi doldu");
  await expect(expired).toContainText("İşlem yapılmadı.");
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
  await expect(page.getByRole("button", { name: "Kişi bilgileri güncellendi" })).toHaveCount(0);
});

test("audit labels an untitled native subject and returns to the first page after a stale cursor", async ({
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
  await expect(recordRow.getByText("Kişi", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(page.getByText("Güncel okuma", { exact: true })).toBeVisible();
  expect(requestsFor(fixture.requests, "audit_list_v1").map(({ r }) => r.page.cursor)).toEqual([
    undefined,
    "stale",
    undefined,
  ]);
});

test("audit opens the exact own operation from a record and keeps the record filters", async ({
  page,
}) => {
  const operationId = uid(70);
  const receipt = {
    ...tracking,
    kind: "operation",
    id: operationId,
    operation: "person_update_v1",
    state: "succeeded",
    progress_count: null,
    safe_error_code: null,
    next_attempt_at: null,
    expires_at: "2026-12-17T12:00:00Z",
  };
  const own = { ...record, operation_id: operationId, operation_state: "succeeded" };
  const foreign = { ...own, id: uid(5), operation_id: uid(71), actor_display: "System" };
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

  // Başka hesabın işlemi kaynakta görünmez; bağlantı sunulmaz.
  const detail = page.getByRole("dialog");
  const open = detail.getByRole("button", { name: "İşlem durumunu aç", exact: true });
  await activate(page.getByRole("row").filter({ hasText: "Sistem" }).getByRole("button"));
  await expect(detail).toBeVisible();
  await expect
    .poll(() => requestsFor(f.requests, "tracking_directory_get_v1").at(-1)?.r.query)
    .toBe(uid(71));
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
  const opened = operations.getByRole("listitem").filter({ hasText: "Kişi bilgisi güncelleme" });
  await expect(opened).toBeFocused();
  await expect(opened).toContainText("Tamamlandı");
  expect((await scanAccessibility(page, "audit-operations")).violations).toEqual([]);
  const exact = requestsFor(f.requests, "tracking_directory_get_v1").find(
    ({ r }) => r.query === operationId,
  )!.r;
  expect(exact).not.toHaveProperty("interval");
  await activate(page.getByRole("tab", { name: "Denetim kaydı", exact: true }));
  await expect(search).toHaveValue("Sentetik");
});

const sessionId = uid(80);
const previewRow = {
  ...tracking,
  kind: "preview",
  id: uid(81),
  operation: "session_change_preview_v1",
  state: "current",
  progress_count: null,
  safe_error_code: null,
  next_attempt_at: null,
  retry_mode: "none",
};
const plannedSession = {
  id: sessionId,
  class_id: uid(82),
  format: "group",
  starts_at: "2026-11-20T15:00:00Z",
  ends_at: "2026-11-20T16:00:00Z",
  state: "planned",
  attendance_state: "open",
  assignments: [],
  version: 4,
  discipline_id: uid(83),
  capacity: { total: 12, held: 0, remaining: 12, categories: null },
  title: "Salsa orta",
  room_labels: [{ room_id: uid(84), name: "Salon A" }],
};
const nextInterval = { starts_at: "2026-11-20T16:00:00Z", ends_at: "2026-11-20T17:00:00Z" };
const previewData = (expires_at: string, blocked = false) => ({
  id: previewRow.id,
  token: "sentetik-onizleme",
  scope_hash: "sentetik",
  dependencies: {
    versions: [{ entity: { type: "sessions", id: sessionId }, version: 4 }],
    policy_hashes: [],
    permission_hash: "sentetik",
  },
  effects: [],
  blockers: blocked ? [{ code: "RESOURCE_CONFLICT", retryable: false, trace_id: uid(990) }] : [],
  expires_at,
  sessions: [
    {
      session_id: sessionId,
      expected_version: 4,
      interval: nextInterval,
      resources: [{ kind: "room", id: uid(84) }],
      assignments: [],
      capacity: { total: 12, categories: null },
    },
  ],
});

test("audit applies the account's own session preview once and rereads the result", async ({
  page,
}) => {
  const expires_at = new Date(Date.now() + 11 * 60_000).toISOString();
  let applied = false;
  const f = await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1")
      await send({
        items:
          r.kind === "job"
            ? []
            : [{ ...previewRow, expires_at, state: applied ? "applied" : "current" }],
        summary: { ...summary, attention: applied ? 0 : 1 },
        as_of: at,
        next_cursor: null,
      });
    if (op === "preview_get_v1") await send(previewData(expires_at));
    if (op === "session_get_v1")
      await send({ ...plannedSession, ...(applied ? { ...nextInterval, version: 5 } : {}) });
    if (op === "session_change_apply_v1") {
      applied = true;
      await send(nativeMutation(sessionId));
    }
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 1", exact: true }));
  const row = page.getByRole("listitem").filter({ hasText: "Seans değişikliği" });
  await expect(row).toContainText(/Önizleme \d{2}:\d{2} sonra geçersiz olur\./);
  await activate(row.getByRole("button", { name: "Önizlemeyi aç", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Salsa orta");
  await expect(sheet).toContainText("20 Kas 18:00 → 19:00, Salon A");
  await expect(sheet).toContainText("Çakışma");
  expect((await scanAccessibility(page, "audit-preview")).violations).toEqual([]);
  expect(requestsFor(f.requests, "session_change_apply_v1")).toHaveLength(0);
  await activate(sheet.getByRole("button", { name: "Uygula", exact: true }));
  await expect(sheet.getByRole("status")).toContainText("İşlem kaydedildi");
  const writes = requestsFor(f.requests, "session_change_apply_v1");
  expect(writes).toHaveLength(1);
  expect(writes[0]!.r.preview).toEqual({ id: previewRow.id, token: "sentetik-onizleme" });
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(row).toContainText("Uygulandı");
  await expect(row.getByRole("button")).toHaveCount(0);
});

test("audit does not apply a blocked or unreadable preview", async ({ page }) => {
  const expires_at = new Date(Date.now() + 11 * 60_000).toISOString();
  let unavailable = false;
  const f = await mockCompletion(page, async ({ op, r, send, fail }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1")
      await send({
        items: r.kind === "job" ? [] : [{ ...previewRow, expires_at }],
        summary,
        as_of: at,
        next_cursor: null,
      });
    if (op === "preview_get_v1") {
      if (unavailable) await fail("NOT_FOUND");
      else await send(previewData(expires_at, true));
    }
    if (op === "session_get_v1") await send(plannedSession);
  });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const open = page.getByRole("button", { name: "Önizlemeyi aç", exact: true });
  await activate(open);
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Engel");
  await expect(sheet.getByRole("button", { name: "Uygula", exact: true })).toBeDisabled();
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(sheet).toHaveCount(0);
  unavailable = true;
  await activate(open);
  await expect(sheet.getByRole("alert")).toContainText("Önizleme okunamadı.");
  await expect(sheet.getByRole("button", { name: "Uygula", exact: true })).toHaveCount(0);
  expect(requestsFor(f.requests, "session_change_apply_v1")).toHaveLength(0);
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
