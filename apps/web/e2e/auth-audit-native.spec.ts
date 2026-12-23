import { activate, closeWithDevice, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import {
  completionUrl,
  nativePage,
  nativeMutation,
  requestsFor,
  uid,
  at,
} from "./pro-completion-fixture.js";
import {
  directoryPage,
  auditTarget,
  importSource,
  mockAudit,
  mockAuditTarget,
} from "./audit-fixture.js";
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
// Kaynak yalnız eskiden yeniye sayfalar; en yeni kayıt sayfanın sonundadır.
const history = Array.from({ length: 14 }, (_, index) => ({
  ...record,
  id: uid(100 + index),
  created_at: new Date(Date.parse(at) + (index - 13) * 60_000).toISOString(),
  subject_title:
    index === 13 ? "Sentetik kişi" : index === 0 ? "İkinci sentetik kişi" : `Üye ${index}`,
}));
test("audit uses native module/search and escaped source detail, with keyboard access", async ({
  page,
}) => {
  let exportDenied = true;
  const f = await mockAudit(page, async ({ op, send, fail }) => {
    if (op === "audit_list_v1") await send(nativePage(history));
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
  const minutes = (value: number) => new Date(Date.parse(at) - value * 60_000).toISOString();
  const rows = [
    ...[30, 29].map((value, index) => ({
      ...tracking,
      kind: "operation",
      id: uid(20 + index),
      created_at: minutes(value),
      operation: "person_update_v1",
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
  const f = await mockAudit(page, async ({ op, r, send }) => {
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
  await mockAudit(page, async ({ op, r, send }) => {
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
  // Kaynak 7 önizlemeye kısmi içe aktarma ile yeniden başlatılabilir raporu ekler.
  await expect(page.getByRole("tab", { name: "İşlemler 9", exact: true })).toBeVisible();
  const expired = page.getByRole("listitem").filter({ hasText: "Belge sürümü yayını" });
  await expect(expired).toContainText("Onay süresi doldu");
  await expect(expired).toContainText("Onay süresi doldu, işlem yapılmadı.");
  await expect(expired.getByRole("button")).toHaveCount(0);
});
test("denied audit source does not become an empty successful table or reveal cached detail", async ({
  page,
}) => {
  await mockAudit(page, async ({ op, fail }) => {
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
  const fixture = await mockAudit(page, async ({ op, send, fail }) => {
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
  const f = await mockAudit(page, async ({ op, r, send }) => {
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
  const open = detail.getByRole("button", { name: "İşlem durumunu aç (OP-0070)", exact: true });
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
  // Bağlantı yalnız İşlemler listesinde bulunan işlem için sunulur.
  expect(exact.kind).toBe("tracked");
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
  assignments: [{ person_id: uid(85), duty: "instructor" }],
  version: 4,
  discipline_id: uid(83),
  capacity: { total: 12, held: 0, remaining: 12, categories: null },
  title: "Salsa orta",
  room_labels: [{ room_id: uid(84), name: "Salon A" }],
  person_labels: [{ person_id: uid(85), name: "Elif Kara" }],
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
  notify_member_count: 1,
  blockers: blocked ? [{ code: "RESOURCE_CONFLICT", retryable: false, trace_id: uid(990) }] : [],
  expires_at,
  sessions: [
    {
      session_id: sessionId,
      expected_version: 4,
      interval: nextInterval,
      resources: [{ kind: "room", id: uid(84) }],
      assignments: [{ person_id: uid(85), duty: "instructor" }],
      capacity: { total: 12, categories: null },
    },
  ],
});

test("audit applies the account's own session preview once and rereads the result", async ({
  page,
}) => {
  const expires_at = new Date(Date.now() + 11 * 60_000).toISOString();
  let applied = false;
  const f = await mockAudit(page, async ({ op, r, send }) => {
    if (op === "audit_list_v1") await send(nativePage([]));
    if (op === "tracking_directory_get_v1")
      await send({
        items:
          r.kind === "job"
            ? []
            : [{ ...previewRow, expires_at, state: applied ? "applied" : "current" }],
        summary: {
          ...summary,
          attention: applied ? 0 : 1,
          needs_attention: { ...summary.needs_attention, total: applied ? 0 : 1 },
          cards: { ...summary.cards, attention: applied ? 0 : 1 },
        },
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
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "Seans taşıma: Salsa orta, 20 Kas 18:00 → 19:00" });
  await expect(row).toContainText(/Önizleme \d{2}:\d{2} sonra geçersiz olur\./);
  await activate(row.getByRole("button", { name: "Önizlemeyi aç", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Salsa orta");
  await expect(sheet).toContainText("20 Kas 18:00 → 19:00, Salon A");
  await expect(sheet).toContainText("Çakışma");
  await expect(sheet).toContainText("1 üye");
  expect((await scanAccessibility(page, "audit-preview")).violations).toEqual([]);
  expect(requestsFor(f.requests, "session_change_apply_v1")).toHaveLength(0);
  await activate(sheet.getByRole("button", { name: "Uygula", exact: true }));
  await expect(sheet.getByRole("status")).toContainText("İşlem kaydedildi");
  const writes = requestsFor(f.requests, "session_change_apply_v1");
  expect(writes).toHaveLength(1);
  expect(writes[0]!.r.preview).toEqual({ id: previewRow.id, token: "sentetik-onizleme" });
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  const result = page.getByRole("listitem").filter({ hasText: "Seans değişikliği" });
  await expect(result).toContainText("Uygulandı");
  await expect(result.getByRole("button")).toHaveCount(0);
});

test("audit does not apply a blocked or unreadable preview", async ({ page }) => {
  const expires_at = new Date(Date.now() + 11 * 60_000).toISOString();
  let unavailable = false;
  const f = await mockAudit(page, async ({ op, r, send, fail }) => {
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
  await expect(sheet).toContainText("Salon veya eğitmen o saatte dolu.");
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
  const f = await mockAudit(page, async ({ op, send }) => {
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
  await expect(row("Seans değiştirildi")).toContainText("Bachata orta · 14 Eki 20:00");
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
    /Seans taşıma: Salsa orta, 6 Kas 18:00 → 19:00OP-2041 · 12 üyeye bildirim gider, çakışma yok\./,
    /Toplu bildirim: Yeni dönem duyurusuOP-2040 · 4 alıcıya iletilemedi \(geçersiz adres\)\./,
    /Hakediş ödemesi düzeltmesi: Ceren Bulut/,
    /Üye içe aktarma: uyeler-ornek\.csvOP-2038 · Dosya okunamadı, zaman aşımı\./,
    /Dışa aktarma: .*%55/,
    /İade: Mert Aydın · ₺450/,
    /Paket sürümü yayını: 12 derslik paket v3/,
  ]);
  const run = items.nth(1);
  await expect(run).toContainText("Kısmen tamamlandı");
  await expect(run.getByText("38 / 42", { exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "audit-target-operations")).violations).toEqual([]);

  await activate(items.first().getByRole("button", { name: "Önizlemeyi aç", exact: true }));
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("6 Kas 18:00 → 19:00, Salon A");
  await expect(sheet).toContainText("12 üye");
  await expect(sheet).toContainText("Tercihi açık üyelere değişiklik e-postası gider.");
  await expect(sheet).toContainText("Salon A ve Elif Kara o saatte uygun.");
  await closeWithDevice(sheet.getByRole("button", { name: "Kapat", exact: true }).first());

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

test("audit names a past operation from its record", async ({ page }) => {
  const f = await mockAuditTarget(page, { past: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(10);
  await expect(items.nth(7)).toContainText("Hak düzeltmesi: Onur Çelik · 8 derslik paket");
  await expect(items.nth(7)).toContainText("Kalan ders: 1 → 2 · Gerekçe: Telafi");
  await expect(items.nth(7)).toContainText("Tamamlandı");
  await expect(items.nth(8)).toContainText(
    "Etkinlik katılım kaydı: Derya Sönmez · Tango Milonga Atölyesi",
  );
  await expect(items.nth(9)).toContainText("Üye aktifleştirme");
  await expect(items.nth(9)).not.toContainText("Merkez ilişkisi");
  // Listenin bütün adları tek denetim okumasından gelir.
  const reads = requestsFor(f.requests, "audit_list_v1").filter(
    ({ r }) => r.interval?.starts_at === "2026-10-08T07:00:00.000Z",
  );
  expect(reads).toHaveLength(1);
});

test("audit leaves one-step writes to the records tab", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 3", exact: true }));
  const panel = page.getByRole("tabpanel", { name: /^İşlemler/ });
  await expect(panel.getByRole("listitem")).toHaveCount(7);
  await expect(panel.getByText("Tek Adım")).toHaveCount(0);
  await page.getByRole("textbox", { name: "İşlemlerde ara", exact: true }).fill("Tek Adım");
  await expect(page.getByText("Aramana uyan işlem yok.", { exact: true })).toBeVisible();
  // Tek tür okuyan kayıt sekmesi dışında bütün okumalar aynı kümeden yapılır.
  const kinds = requestsFor(f.requests, "tracking_directory_get_v1").map(({ r }) => r.kind);
  expect(new Set(kinds)).toEqual(new Set(["automation_run", "tracked"]));
});

test("audit status cards filter the operations they count", async ({ page }) => {
  const f = await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(7);
  const card = (name: string) =>
    page.getByRole("button", { name: `Yalnız ${name} işlemleri göster`, exact: true });
  await activate(card("Dikkat gerektiren"));
  await expect(card("Dikkat gerektiren")).toHaveAttribute("aria-pressed", "true");
  // Kartın üstündeki seçim alanı sayıyı örtmez.
  await page.mouse.move(0, 0);
  await expect(card("Dikkat gerektiren")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(items).toHaveText([/^Seans taşıma/, /^Toplu bildirim/, /^Üye içe aktarma/]);
  expect((await scanAccessibility(page, "audit-operation-filter")).violations).toEqual([]);
  await activate(card("Çalışıyor"));
  await expect(card("Dikkat gerektiren")).toHaveAttribute("aria-pressed", "false");
  await expect(items).toHaveText([/^Dışa aktarma/]);
  await activate(card("Yeniden denenecek"));
  await expect(page.getByText("Bu durumda işlem yok.", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Tümünü göster", exact: true }));
  await expect(items).toHaveCount(7);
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
  await expect(items).toHaveCount(13);
  await expect(items.nth(7)).toContainText(
    "Seans iptali: Salsa orta, 6 Kas 18:00OP-3001 · Mehmet K.",
  );
  await expect(items.nth(7)).toContainText("Onay bekliyor");
  await expect(items.nth(8)).toContainText("Üye pasifleştirme: Derya SönmezOP-3002 · Mehmet K.");
  await expect(items.nth(8)).toContainText("Tamamlandı");
  await expect(items.nth(9)).toContainText("OP-3003 · Elif K.");
  await expect(items.nth(10)).toContainText("Üye içe aktarma: eylul-uyeleri.csvOP-3004 · Elif K.");
  await expect(items.nth(11)).toContainText("Merve Tan · PersonelOP-3005 · Silinmiş kullanıcı");
  await expect(items.nth(11)).not.toContainText("Eski Ad");
  await expect(items.nth(12)).toContainText("Rezervasyon (silindi)OP-3006 · Elif K.");
  for (const index of [7, 8, 9, 10, 11, 12]) {
    await expect(items.nth(index).getByRole("button")).toHaveCount(0);
    await expect(items.nth(index).getByRole("link")).toHaveCount(0);
  }
  // Kendi işi düğmesini korur ve yapanı ayrıca yazmaz.
  await expect(items.first().getByRole("button", { name: "Önizlemeyi aç" })).toBeVisible();
  // Kaynağın verdiği ad ve saat için ayrıca okuma yapılmaz, başkasının önizlemesi istenmez.
  const previews = requestsFor(f.requests, "preview_get_v1").map(({ r }) => r.preview_id);
  expect(previews).toEqual([auditTarget.preview]);
  expect(
    requestsFor(f.requests, "page_reads_get_v1").some(({ r }) =>
      JSON.stringify(r).includes(uid(3101)),
    ),
  ).toBe(false);
});

test("audit explains each operation from its own row without further reads", async ({ page }) => {
  const f = await mockAuditTarget(page, { detailed: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  const item = (code: string) => items.filter({ hasText: code });
  await expect(items).toHaveCount(14);
  const sale = item("OP-3201");
  await expect(sale).toContainText("Satış: Derya Sönmez · ₺1.800");
  await expect(sale).toContainText("Paket: 8 derslik paket · Başlangıç: 1 Eki · Bitiş: 30 Kas");
  await expect(sale).toContainText("Mehmet K.");
  const cancel = item("OP-3202");
  await expect(cancel).toContainText("Seans iptali: Salsa orta, 6 Kas 18:00");
  await expect(cancel).toContainText(
    "Seans iptali: Salsa orta, 6 Kas 18:00OP-3202 · Mehmet K. · Onay süresi doldu, işlem yapılmadı.",
  );
  const move = item("OP-3203");
  await expect(move).toContainText("Seans taşıma: Bachata orta, 7 Kas 18:00 → 19:00");
  await expect(move).toContainText("3 üyeye bildirim gider, çakışma var.");
  const change = item("OP-3204");
  await expect(change).toContainText("Üye 1");
  await expect(change).toContainText("Engel: Çakışma var, Kontenjan dolu");
  await expect(change).toContainText("Uygulayan işlem: OP-3205");
  // Uygulayan işlem listedeyse önizleme ayrıca satır olmaz.
  await expect(item("OP-3208")).toContainText("Üye 3");
  await expect(item("OP-3209")).toHaveCount(0);
  await expect(item("OP-3206")).toContainText("Diğer bilgiler değişti · İletişim bilgisi değişti");
  await expect(item("OP-3207")).toContainText(
    "2 üye için görev oluşturulamadı (bağlı kayıt bulunamadı, gereken yetki bulunamadı).",
  );
  await expect(page.getByText(/future_|_minor|RESOURCE_/)).toHaveCount(0);
  expect((await scanAccessibility(page, "audit-operation-details")).violations).toEqual([]);
  // Satırın taşıdığı bilgi için önizleme, tanım veya kişi satırı ayrıca istenmez.
  const previews = requestsFor(f.requests, "preview_get_v1").map(({ r }) => r.preview_id);
  expect(previews).toEqual([auditTarget.preview]);
  expect(
    requestsFor(f.requests, "management_state_get_v1").some(({ r }) =>
      JSON.stringify(r).includes(uid(3207)),
    ),
  ).toBe(false);
});

test("audit tells every operation as its change and its outcome", async ({ page }) => {
  const f = await mockAuditTarget(page, { outcomes: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(7 + 13);
  const lines: [code: string, title: string, note: string][] = [
    [
      "OP-3501",
      "Ders programı oluşturma: Arjantin tango teknik, Pzt ve Çar 14:30",
      "Ders programı oluşturuldu. 17 Eyl ile 9 Kas arası, 60 dakika",
    ],
    [
      "OP-3502",
      "Ders programı oluşturma: Salsa orta, Cum 19:00",
      "Ders programı oluşturuldu. 8 seans oluşturuldu. 1 Eki ile 30 Kas arası, 90 dakika · Eğitmen: Elif Kara",
    ],
    [
      "OP-3503",
      "Seans taşıma: Bachata orta, 7 Kas 18:00 → 19:00",
      "Seans taşındı, 9 üyeye bildirim gitti.",
    ],
    [
      "OP-3504",
      "Seans taşıma: Salsa orta, 6 Kas 18:00 → 19:00",
      "Onay süresi doldu, işlem yapılmadı.",
    ],
    [
      "OP-3505",
      "Seans iptali: Salsa orta, 6 Kas 18:00",
      "Seans iptal edildi, 12 üyeye bildirim gitti. 12 rezervasyon iptal edildi, 12 ders hakkı iade edildi. Gerekçe: Eğitmen hasta",
    ],
    ["OP-3506", "Seans iptali: Salsa orta, 6 Kas 18:00", "Seans iptal edildi."],
    ["OP-3507", "Satış: Derya Sönmez · ₺1.500", "Satış kaydedildi. Paket: 8 derslik paket"],
    ["OP-3508", "Satış (silindi)", "Satış kaydedildi."],
    ["OP-3509", "Paket taslağı: 4 derslik paket", "Taslak kaydedildi, satışa açılmadı."],
    [
      "OP-3510",
      "Seans iptali: Bachata orta, 7 Kas 18:00",
      "3 rezervasyon iptal edilir, 3 üyeye bildirim gider, çakışma yok.",
    ],
    ["OP-3511", "Üye içe aktarma: students.csv", "7 üye içe aktarıldı."],
    ["OP-3512", "Aday içe aktarma: crm_applications.csv", "4 aday içe aktarıldı."],
    ["OP-3513", "Paket sürümü yayını: Paket sürümü (silindi)", "Paket sürümü yayınlandı."],
  ];
  for (const [code, title, note] of lines) {
    const item = items.filter({ hasText: code });
    await expect(item).toContainText(`${title}${code}`);
    await expect(item.getByText(`${code} · ${note}`, { exact: true })).toBeVisible();
  }
  // Hedefteki gibi hiçbir sonuçlanmış satır yalnız kodla kalmaz.
  for (const text of await items.filter({ hasText: "Tamamlandı" }).allTextContents())
    expect(text).toMatch(/OP-\d{4} · .+\./);
  // Gün ve saati kendi satırında olmayan tek program için dersler bir kez okunur.
  const programs = requestsFor(f.requests, "management_state_get_v1").filter(({ r }) =>
    ["class_save_v1", "program_preview_v1"].includes(r.operation),
  );
  expect(programs).toHaveLength(2);
  expect((await scanAccessibility(page, "audit-operation-outcomes")).violations).toEqual([]);
});

test("audit searches the center's operations without changing the card counts", async ({
  page,
}) => {
  const f = await mockAuditTarget(page, { others: true });
  await page.goto(completionUrl("audit"));
  await activate(page.getByRole("tab", { name: "İşlemler 6", exact: true }));
  const items = page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem");
  await expect(items).toHaveCount(13);
  const search = page.getByRole("textbox", { name: "İşlemlerde ara", exact: true });
  await search.fill("Mehmet");
  await expect(items).toHaveText([/^Seans iptali/, /^Üye pasifleştirme/]);
  await expect(page.getByRole("tab", { name: "İşlemler 6", exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "audit-operation-search")).violations).toEqual([]);
  // Görünen işlem adı, kaynağın bildiği kodlarla aranır.
  await search.fill("pasifleştirme");
  await expect(items).toHaveText([/^Üye pasifleştirme/]);
  expect(requestsFor(f.requests, "tracking_directory_get_v1").at(-1)!.r).toMatchObject({
    query: "pasifleştirme",
    query_actions: ["student_deactivate_v1"],
  });
  await activate(
    page.getByRole("button", { name: "Yalnız Dikkat gerektiren işlemleri göster", exact: true }),
  );
  await expect(page.getByText("Aramana uyan işlem yok.", { exact: true })).toBeVisible();
  await search.fill("");
  await expect(items.first()).toContainText("Seans taşıma");
});

test("audit hides unavailable automation but reports an unread one", async ({ page }) => {
  await mockAuditTarget(page, { runs: "error" });
  await page.goto(completionUrl("audit"));
  // İşlemler listesi çalışmaları kendi dizininden okur; eksik kalan yalnız kayıt listesidir.
  await expect(page.locator('[data-slot="alert-description"]')).toContainText(
    "Toplu bildirim ve otomasyon işleri okunamadı.",
  );
  await expect(page.getByRole("row").filter({ hasText: "Tahsilat kaydedildi" })).toBeVisible();
  await activate(page.getByRole("tab", { name: /^İşlemler/ }));
  await expect(page.getByRole("tabpanel", { name: /^İşlemler/ }).getByRole("listitem")).toHaveCount(
    6,
  );
});

test("audit keeps the read operations when a later refresh is unavailable, but not when access is lost", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(at) });
  let refusal: "TEMPORARY_FAILURE" | "SERVICE_UNAVAILABLE" | "FORBIDDEN" | undefined;
  const f = await mockAudit(page, async ({ op, r, send, fail }) => {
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
  const f = await mockAudit(page, async ({ op, r, send, fail }) => {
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
    6,
  );
  await expect(page.getByText("Toplu bildirim ve otomasyon işleri okunamadı.")).toHaveCount(0);
});

test("audit shows sign-ins and finished runs with the center records", async ({ page }) => {
  await mockAuditTarget(page);
  await page.goto(completionUrl("audit"));
  const rows = page.getByRole("row");
  const phone = rows.filter({ hasText: "4 Kas 12:20" });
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
  await expect(page.getByRole("dialog")).toContainText("Gerekçe: Yanlış işaretlendi");
  await closeWithDevice(
    page.getByRole("dialog").getByRole("button", { name: "Kapat", exact: true }).first(),
  );
  await expect(row("Ayar değişti")).toContainText("Üye hatırlatmaları");
  await expect(row("Yoklama düzeltildi")).toContainText("Salsa orta, 3 Kas · Derya Sönmez");
  await expect(row("Hak düzeltildi")).toContainText("Onur Çelik · 8 derslik paket");
  await expect(row("Dondurma uygulandı")).toContainText("Nehir Gür · 5 gün");
  await read("Yoklama düzeltildi", [
    "Gelmedi → Geldi · Gerekçe: Yanlış işaretlendi",
    "Chrome, Windows · İstanbul (yaklaşık)",
    "Bu kayıt değiştirilemez ve silinemez. Organizasyon silinene dek saklanır.",
  ]);
  await read("Hak düzeltildi", ["Kalan ders: 1 → 2 · Gerekçe: Telafi"]);
  await read("Dondurma uygulandı", ["Başlangıç 5 Kas, bitiş 10 Kas"]);
  await read("Hakediş ödemesi kaydı denendi", [
    "Bu işlem için yetkisi yok",
    "İşlem zamanı: 4 Kas 11:10",
    "90 gün saklanır.",
  ]);
  await activate(page.getByRole("button", { name: "Daha fazla göster", exact: true }));
  await expect(row("Seans taşındı")).toContainText("Bachata orta · 14 Eki 19:00 → 20:00");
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
  const f = await mockAudit(page, async ({ op, r, send }) => {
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
