import { expectCompletion } from "./completion.js";
import { activate, attemptOutsideDismissal, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { clickWorkspaceLink } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { mockLeads, openLead, closeLead, leadIds } from "./leads-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { backendReads } from "./opening-reads.js";
import { returnToStalePage } from "./stale-return.js";
const footer = (page: import("@playwright/test").Page) =>
  page.locator('[data-slot="sheet-footer"]');
async function chooseStageInSheet(page: import("@playwright/test").Page, stage: string) {
  const dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "Aşamayı değiştir", exact: true }));
  await dialog.getByLabel("Aşama", { exact: true }).selectOption(stage);
}
test("candidate pagination uses icon controls and the native cursor", async ({ page }) => {
  const state = await mockLeads(page, { paged: true });
  await activate(page.getByRole("tab", { name: "Liste", exact: true }));
  const list = page.getByRole("tabpanel", { name: "Liste", exact: true });
  const pagination = list.getByRole("navigation", { name: "Aday sayfaları", exact: true });
  const next = pagination.getByRole("button", { name: "Sonraki", exact: true });
  await expect(next).toHaveText("");
  await activate(next);
  await expect(list.getByRole("button", { name: "İkinci aday", exact: true })).toBeVisible();
  expect(
    state.reads.filter(({ operation }) => operation === "leads_list_v1").at(-1)?.request,
  ).toMatchObject({ page: { cursor: "fixture-leads-page-2" } });
  const previous = pagination.getByRole("button", { name: "Önceki", exact: true });
  await expect(previous).toHaveText("");
  await activate(previous);
  await expect(list.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();
});

test("an unchanged search never sends an early page change back to the first page", async ({
  page,
}) => {
  // Hold the search debounce so that it can only run after the page change.
  await page.addInitScript(() => {
    const native = window.setTimeout.bind(window);
    const held: TimerHandler[] = [];
    const hold = (run: TimerHandler, ms?: number, ...args: unknown[]) =>
      ms === 300 ? held.push(run) : native(run, ms, ...args);
    Object.defineProperty(window, "setTimeout", { get: () => hold, set: () => {} });
    Object.assign(window, {
      runHeldTimers: () => held.splice(0).forEach((run) => typeof run === "function" && run()),
    });
  });
  await mockLeads(page, { paged: true });
  await activate(page.getByRole("tab", { name: "Liste", exact: true }));
  const list = page.getByRole("tabpanel", { name: "Liste", exact: true });
  await activate(list.getByRole("button", { name: "Sonraki", exact: true }));
  const second = list.getByRole("button", { name: "İkinci aday", exact: true });
  await expect(second).toBeVisible();
  await page.evaluate(async () => {
    (window as unknown as { runHeldTimers: () => void }).runHeldTimers();
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
  });
  await expect(second).toBeVisible();
});

test("a declined application consent is shown as no recorded permission", async ({ page }) => {
  const state = await mockLeads(page);
  const receivedAt = "2026-11-16T11:00:00Z";
  state.app.intake.consents.push({
    purpose: "contact",
    accepted: false,
    version: "2",
    occurred_at: receivedAt,
    received_at: receivedAt,
    source: {
      channel: "web_form",
      form_key: "fixture",
      form_id: leadIds.application,
      source_url: "https://fixture.example.invalid/application",
    },
  });
  await activate(page.getByRole("tab", { name: "Başvurular", exact: true }));
  const row = page.getByRole("row").filter({ hasText: "Başvuran Örnek" });
  await expect(row.getByText("Kayıtlı iletişim izni yok", { exact: true })).toBeVisible();
  await activate(row.getByRole("button", { name: "Başvuran Örnek", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Başvuran Örnek", exact: true });
  await expect(dialog.getByText("İzin verilmedi", { exact: true })).toBeVisible();
  await expect(dialog.getByText("İzin verildi", { exact: true })).toHaveCount(0);
  expect((await scanAccessibility(page, "application-declined-consent")).violations).toEqual([]);
  expect(state.writes).toHaveLength(0);
});

test("CRM stage filters and board counters use the native summary across a stage change", async ({
  page,
}) => {
  const state = await mockLeads(page, {
    summary: { total: 40, converted_last_30_days: 4, overdue_followups: 2 },
  });
  const all = page.getByRole("radio", { name: "Tümü", exact: true });
  const board = page.getByRole("region", { name: "Aday panosu", exact: true });
  await expect(all.getByText("24", { exact: true })).toBeVisible();
  await expect(board.getByText("24", { exact: true })).toBeVisible();
  await expect(page.getByText("4 / 40", { exact: true })).toBeVisible();
  await expect(page.getByText("%10 dönüşüm", { exact: true })).toBeVisible();
  await activate(page.getByRole("radio", { name: "Görüşülüyor", exact: true }));
  await expect
    .poll(() => state.reads.filter((read) => read.operation === "leads_list_v1").at(-1)?.request)
    .toMatchObject({ stage_key: "talk", include_pipeline_summary: true });
  await expect(all.getByText("24", { exact: true })).toBeVisible();
  await expect(board.getByText("24", { exact: true })).toBeVisible();
  await expect(board.getByRole("button", { name: "Aday A", exact: true })).toHaveCount(0);
});
test("an Alt and arrow shortcut opens the native stage review without writing", async ({
  page,
}) => {
  const state = await mockLeads(page);
  await page.getByRole("button", { name: "Aday A", exact: true }).press("Alt+ArrowRight");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Aşamayı değiştir", exact: true }),
  ).toBeVisible();
  expect(state.leads[0]!.pipeline?.stage.key).toBe("new");
  expect(state.writes).toHaveLength(0);
});
test("Starter plan allows the basic candidate list after pipeline denial", async ({ page }) => {
  const state = await mockLeads(page, { starter: true });
  await expect(page.getByRole("button", { name: "Aday ekle", exact: true })).toBeEnabled();
  await expect(page.getByRole("tab", { name: "Pano", exact: true })).toBeDisabled();
  const dialog = await openLead(page);
  await expect(
    dialog.getByRole("button", { name: "Takip veya not ekle", exact: true }),
  ).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /deneme|üyeliğe çevir/i })).toHaveCount(0);
  expect(
    state.reads
      .filter((read) => read.operation === "leads_list_v1")
      .map((read) => read.request.include_pipeline),
  ).toEqual([true, undefined]);
  expect(state.writes).toHaveLength(0);
});
test("phone lead creation keeps person and candidate writes separate without an invitation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 750 });
  const state = await mockLeads(page);
  const source = { scope: "organization", key: "phone", version: 2 };
  const defaults = { source: "phone", interest: "Akşam Tango" };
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
            crm: [{ source, template: { key: "phone", name: "Telefon başvurusu", defaults } }],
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
      kind: "crm",
    });
    return route.fulfill({
      json: { ok: true, trace_id: I.role, data: { source, kind: "crm", defaults } },
    });
  });
  await activate(page.getByRole("button", { name: "Aday ekle", exact: true }));
  let dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Hazırlık şablonu" })
    .selectOption({ label: "Telefon başvurusu · Organizasyon" });
  await activate(dialog.getByRole("button", { name: "Taslağa uygula", exact: true }));
  expect(state.writes).toHaveLength(0);
  await dialog.getByLabel("Ad soyad", { exact: false }).fill("Telefon adayı");
  await dialog.getByLabel("Telefon", { exact: false }).fill("+905550000001");
  await activate(
    footer(page).getByRole("button", { name: "Kişiyi oluştur ve devam et", exact: true }),
  );
  await expectCompletion(page, "Kişi kaydedildi, aday bilgilerini tamamla");
  expect(state.effects).toEqual(["person_create_v1"]);
  expect(state.leads).toHaveLength(1);
  await expect(dialog.getByLabel("İlgilendiği ders", { exact: true })).toHaveValue(
    defaults.interest,
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "{{name}} aday olarak eklendi", dialog);
  expect(state.effects).toEqual(["person_create_v1", "lead_save_v1"]);
  expect(state.writes[0]!.request.contacts).toEqual([{ kind: "phone", value: "+905550000001" }]);
  expect(state.writes[1]!.request).toMatchObject(defaults);
  await expect(page.getByRole("button", { name: "Telefon adayı", exact: true })).toBeVisible();
});
test("stage selection requires a loss reason and never converts a candidate", async ({ page }) => {
  const state = await mockLeads(page);
  await chooseStageInSheet(page, "lost");
  const dialog = page.getByRole("dialog");
  const lossReason = dialog.getByLabel("Kayıp nedeni", { exact: true });
  await expect(lossReason).not.toHaveAttribute("aria-describedby", /lead-loss-error/);
  await expect(footer(page).getByRole("button", { name: "Kaydet", exact: true })).toBeDisabled();
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(lossReason).toHaveAttribute("aria-invalid", "true");
  await expect(lossReason).toHaveAccessibleDescription(/.+/);
  expect(state.effects).toHaveLength(0);
  expect((await scanAccessibility(page, "lead-invalid-loss-reason")).violations).toEqual([]);
  await dialog.getByLabel("Kayıp nedeni", { exact: true }).selectOption("price");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Aday güncellendi", dialog);
  expect(state.leads[0]!.pipeline?.loss_reason).toBe("price");
  expect(state.leads[0]!.state).toBe("open");
  expect(state.effects).toEqual(["lead_save_v1"]);
});
test("unknown lead save freezes editing and recovers its receipt with one writer", async ({
  page,
}) => {
  const state = await mockLeads(page, { unknown: "lead_save_v1" });
  const dialog = await openLead(page);
  await dialog.getByLabel("İlgilendiği ders", { exact: true }).fill("Vals");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/Sonuç bilinmiyor/)).toBeVisible();
  await expect(dialog.getByLabel("İlgilendiği ders", { exact: true })).toBeDisabled();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expectCompletion(page, "Aday güncellendi", dialog);
  expect(state.writes).toHaveLength(1);
});
test("acknowledged lead save repeats only reads", async ({ page }) => {
  const state = await mockLeads(page, { ackUnread: true });
  const dialog = await openLead(page);
  await dialog.getByLabel("İlgilendiği ders", { exact: true }).fill("Vals");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/İşlem kaydedildi; güncel kayıt okunamadı/)).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expectCompletion(page, "Aday güncellendi", dialog);
  expect(state.writes).toHaveLength(1);
});
test("stale lead review reloads the actual version before saving", async ({ page }) => {
  const state = await mockLeads(page);
  const dialog = await openLead(page);
  state.leads[0]!.version++;
  await dialog.getByLabel("İlgilendiği ders", { exact: true }).fill("Vals");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/Kayıt değişti. Güncel bilgileri yükleyip/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(dialog.getByRole("button", { name: "Güncel kaydı yükle", exact: true }));
  await expect(dialog.getByLabel("İlgilendiği ders", { exact: true })).toHaveValue("Tango");
  await dialog.getByLabel("İlgilendiği ders", { exact: true }).fill("Vals");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Aday güncellendi", dialog);
  expect(state.writes[0]!.request.expected_version).toBe(3);
});
test("a known followup is completed with its exact activity version", async ({ page }) => {
  const state = await mockLeads(page);
  const tasks = page.getByRole("tab", { name: "Takipler", exact: true });
  const applications = page.getByRole("tab", { name: "Başvurular", exact: true });
  await expect(tasks).toHaveAccessibleDescription("Bekleyen iş sayısı 1");
  await expect(applications).toHaveAccessibleDescription("Bekleyen iş sayısı 1");
  const dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "İlk görüşmeyi yap", exact: true }));
  await dialog.getByLabel("Faaliyet türü", { exact: true }).selectOption("outcome");
  await dialog.getByLabel("Sonuç", { exact: true }).fill("Görüşme tamamlandı");
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Görüşme kaydedildi", dialog);
  expect(state.writes[0]!.request).toMatchObject({
    activity_id: leadIds.activity,
    expected_version: 2,
    kind: "outcome",
  });
  expect(state.activities[0]!.state).toBe("completed");
  await expect(tasks).toHaveAccessibleDescription("Bekleyen iş sayısı 0");
  await expect(applications).toHaveAccessibleDescription("Bekleyen iş sayısı 1");
});
test("conversion keeps the same person, refreshes Members and creates no sale or invitation", async ({
  page,
}) => {
  const state = await mockLeads(page);
  const memberGrid = page.getByRole("grid", { name: "Üyeler", exact: true });
  const candidate = memberGrid.getByRole("row").filter({ hasText: "Aday A" });
  await clickWorkspaceLink(page, "Üyeler");
  await expect(candidate.getByText("Öğrencilik yok", { exact: true })).toBeVisible();
  await clickWorkspaceLink(page, "Adaylar");
  const dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "Üyeliğe çevir", exact: true }));
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Aday Üye oldu olarak işaretlendi", dialog);
  expect(state.effects).toEqual(["lead_convert_v1"]);
  expect(state.leads[0]!.person_id).toBe(leadIds.person);
  expect(state.leads[0]!.state).toBe("converted");
  await openLead(page);
  await expect(
    page.getByRole("dialog").getByLabel("İlgilendiği ders", { exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Üyeliğe çevir", exact: true }),
  ).toBeDisabled();
  await closeLead(page);
  await clickWorkspaceLink(page, "Üyeler");
  await expect(candidate.getByText("Aktif", { exact: true })).toBeVisible();
  const directoryReads = state.reads.filter(
    ({ operation, request }) => operation === "people_list_v1" && request.include_member_summary,
  );
  expect(directoryReads).toHaveLength(2);
});
test("native staff conversion denial preserves the candidate", async ({ page }) => {
  const state = await mockLeads(page, { staff: true });
  const dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "Üyeliğe çevir", exact: true }));
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/İşlem reddedildi/)).toBeVisible();
  expect(state.effects).toHaveLength(0);
  expect(state.leads[0]!.state).toBe("open");
  await closeLead(page);
});
test("application phone suggestion stays a proposal until explicit person match and review", async ({
  page,
}) => {
  const state = await mockLeads(page);
  await activate(page.getByRole("tab", { name: "Başvurular", exact: true }));
  await activate(page.getByRole("button", { name: "Başvuran Örnek", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Telefon eşleşmesi önerileri", exact: true }),
  ).toBeVisible();
  expect(state.effects).toHaveLength(0);
  await activate(dialog.getByRole("button", { name: "Seç", exact: true }));
  await expect(dialog.getByLabel("Kişi", { exact: true })).toHaveValue(leadIds.person);
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Başvuru mevcut kişiyle eşleştirildi", dialog);
  expect(state.app.person_id).toBe(leadIds.person);
  expect(state.effects).toEqual(["public_application_review_v1"]);
});
test("application close preserves its intake without creating a lead", async ({ page }) => {
  const state = await mockLeads(page);
  const applications = page.getByRole("tab", { name: "Başvurular", exact: true });
  await expect(applications).toHaveAccessibleDescription("Bekleyen iş sayısı 1");
  await activate(applications);
  await activate(page.getByRole("button", { name: "Başvuran Örnek", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Başvuru işlemi", { exact: true }).selectOption("close");
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Başvuru kapatıldı", dialog);
  expect(state.app.state).toBe("closed");
  expect(state.app.intake.phone).toBe("+905550000000");
  expect(state.leads).toHaveLength(1);
  await expect(applications).toHaveAccessibleDescription("Bekleyen iş sayısı 0");
  const tab = page.getByRole("tabpanel", { name: "Başvurular", exact: true });
  await expect(tab.getByRole("button", { name: "Başvuran Örnek", exact: true })).toHaveCount(0);
  await activate(tab.getByRole("radio", { name: "Tamamlanan", exact: true }));
  await expect(tab.getByRole("button", { name: "Başvuran Örnek", exact: true })).toBeVisible();
  expect(
    state.reads.filter((read) => read.request.operation === "public_application_review_v1").at(-1)
      ?.request,
  ).toMatchObject({
    selector: { key: { states: ["reviewed", "closed"] } },
    page: { limit: 20 },
  });
});
test("denied lead listing has read recovery and no invented totals", async ({ page }) => {
  const state = await mockLeads(page, { denied: true });
  await expect(page.getByText("Adaylar okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aday ekle", exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);
  state.setDenied(false);
  await activate(page.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();
});
test("the page opens with one joint request and its tabs reread nothing fresh", async ({
  page,
}) => {
  await mockLeads(page);
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const requests: string[][] = [];
  page.on("request", (request) => {
    const reads = backendReads(request);
    if (reads.length)
      requests.push(
        reads.map(({ operation, request: read }) => {
          const { selector } = read as { selector?: { key: { directory?: string } } };
          return selector?.key.directory ?? operation;
        }),
      );
  });
  await activate(page.getByRole("tab", { name: "Takipler", exact: true }));
  await expect(page.getByRole("heading", { name: /^Bu hafta/ })).toBeVisible();
  await expect
    .poll(() => requests.flat().sort())
    .toEqual(["crm_followup_list_v1", "crm_followup_list_v1", "management_work_list_v1"]);
  requests.length = 0;
  await page.reload();
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();
  await expect
    .poll(() =>
      requests.some((reads) => reads.includes("assignees") && reads.includes("followups")),
    )
    .toBe(true);
  expect(requests.flat().filter((read) => read === "leads_list_v1")).toHaveLength(1);
});
test("a temporary failure keeps the candidates and rereads only them", async ({ page }) => {
  await mockLeads(page);
  const candidate = page.getByRole("button", { name: "Aday A", exact: true });
  await expect(candidate).toBeVisible();
  let failing = true;
  const reads: string[] = [];
  page.on("request", (request) => {
    reads.push(...backendReads(request).map(({ operation }) => operation));
  });
  await page.route("**/functions/v1/backend-v1/leads_list_v1", (route) =>
    failing
      ? route.fulfill({
          status: 503,
          json: {
            ok: false,
            error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.role },
          },
        })
      : route.fallback(),
  );
  await returnToStalePage(page);
  const retry = page.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  expect(reads.filter((read) => read === "leads_list_v1")).toHaveLength(2);
  await expect(candidate).toBeVisible();
  await expect(page.getByRole("button", { name: "Aday ekle", exact: true })).toBeDisabled();
  failing = false;
  reads.length = 0;
  await activate(retry);
  await expect(retry).toHaveCount(0);
  await expect(candidate).toBeVisible();
  expect(reads).toEqual(["leads_list_v1"]);
});
test("a refusal on return hides the candidates that were on screen", async ({ page }) => {
  const state = await mockLeads(page);
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();
  state.setDenied(true);
  await returnToStalePage(page);
  await expect(page.getByText("Adaylar okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toHaveCount(0);
});
test("followup groups follow the account's calendar day", async ({ page }) => {
  // 16 Nov 01:00 in the center, still 15 Nov in the account's time zone.
  const state = await mockLeads(page, { accountTimezone: "America/New_York" });
  state.activities[0]!.due_at = "2026-11-15T22:00:00Z";
  await page.reload();
  await activate(page.getByRole("tab", { name: "Takipler", exact: true }));
  await expect(page.getByRole("heading", { name: /^Gecikmiş/ })).toBeVisible();
  await expect(page.getByText(/^Gecikti, .*15 Kas/)).toBeVisible();
});
test("keyboard kanban movement opens review before any native writer", async ({ page }) => {
  const state = await mockLeads(page);
  const handle = page.getByRole("button", { name: "Aday A", exact: true });
  if (hasTouchInput(page)) {
    await chooseStageInSheet(page, "talk");
  } else {
    await handle.focus();
    await activate(handle, "Space");
    await expect(handle).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("status")).toContainText("hedef: Yeni");
    expect((await scanAccessibility(page, "lead-keyboard-grabbed")).violations).toEqual([]);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("status")).toContainText("hedef: Görüşülüyor");
    await page.keyboard.press("Space");
  }
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Aşamayı değiştir", exact: true }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Aday güncellendi", dialog);
  expect(state.leads[0]!.pipeline?.stage.key).toBe("talk");
});
test("native kanban stage selection opens review without committing a writer", async ({
  page,
  browserName,
}) => {
  const state = await mockLeads(page);
  const touch = hasTouchInput(page);
  if (touch && browserName === "webkit") {
    // Playwright WebKit cannot send a trusted drag. Exercise the equivalent
    // tap path through the candidate sheet.
    await chooseStageInSheet(page, "talk");
  } else {
    const handle = page.getByRole("button", { name: "Aday A", exact: true });
    await handle.scrollIntoViewIfNeeded();
    const from = await handle.boundingBox();
    const to = await page.locator('[data-slot="kanban-column"]').nth(1).boundingBox();
    expect(from).not.toBeNull();
    expect(to).not.toBeNull();
    const viewport = page.viewportSize();
    if (!from || !to || !viewport) throw new Error("Kanban drag points are unavailable");
    const left = Math.max(0, to.x);
    const right = Math.min(viewport.width, to.x + to.width);
    const top = Math.max(0, to.y);
    const bottom = Math.min(viewport.height, to.y + to.height);
    if (left >= right || top >= bottom)
      throw new Error("The next stage must intersect the active device viewport");

    const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const target = { x: (left + right) / 2, y: Math.min(bottom - 1, top + 70) };
    const cdp = touch ? await page.context().newCDPSession(page) : undefined;
    try {
      if (cdp) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      } else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x + 6, start.y);
      }
      await expect(handle).toHaveAttribute("aria-pressed", "true");
      if (cdp) {
        for (let step = 1; step <= 5; step++)
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              {
                x: start.x + ((target.x - start.x) * step) / 5,
                y: start.y + ((target.y - start.y) * step) / 5,
              },
            ],
          });
      } else {
        await page.mouse.move(target.x, target.y, { steps: 5 });
      }
      await expect(page.getByRole("status")).toContainText("hedef: Görüşülüyor");
      if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      else await page.mouse.up();
    } finally {
      await cdp?.detach();
    }
  }
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "Aşamayı değiştir", exact: true }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await closeLead(page);
  expect(state.leads[0]!.pipeline?.stage.key).toBe("new");
});
test("an existing person becomes a candidate without a second person writer", async ({ page }) => {
  const state = await mockLeads(page);
  await activate(page.getByRole("button", { name: "Aday ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("radio", { name: "Mevcut kişi", exact: true }));
  await dialog
    .getByRole("combobox", { name: "Kişi", exact: true })
    .selectOption("019a7b00-0000-7000-8000-000000000005");
  await dialog.getByLabel("İlgilendiği ders", { exact: true }).fill("Tango");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "{{name}} aday olarak eklendi", dialog);
  expect(state.effects).toEqual(["lead_save_v1"]);
  expect(state.people.size).toBe(2);
});
test("a duplicate open candidate is rejected without creating another person", async ({ page }) => {
  const state = await mockLeads(page);
  await activate(page.getByRole("button", { name: "Aday ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("radio", { name: "Mevcut kişi", exact: true }));
  await dialog.getByRole("combobox", { name: "Kişi", exact: true }).selectOption(leadIds.person);
  await dialog.getByLabel("İlgilendiği ders", { exact: true }).fill("Tango");
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/İşlem reddedildi/)).toBeVisible();
  expect(state.effects).toHaveLength(0);
  expect(state.people.size).toBe(2);
  expect(state.leads).toHaveLength(1);
  await closeLead(page);
});
test("a new future followup rereads its native activity and due instant", async ({ page }) => {
  const state = await mockLeads(page, { accountTimezone: "America/New_York" });
  const dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "Takip veya not ekle", exact: true }));
  await dialog.getByLabel("Faaliyet türü", { exact: true }).selectOption("followup");
  const due = dialog.getByLabel("Ne zaman", { exact: true });
  await expect(due).toHaveAttribute("type", "datetime-local");
  await expect(due).toHaveAttribute("aria-describedby", "lead-due-hint");
  await expect(due).toHaveAccessibleDescription(/saat diliminde/i);
  await due.fill("2026-11-21T08:00");
  await dialog.getByLabel("Not", { exact: true }).fill("Programı paylaş");
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Takip eklendi", dialog);
  expect(state.effects).toEqual(["crm_activity_save_v1"]);
  expect(state.writes[0]!.request).toMatchObject({
    due_at: "2026-11-21T13:00:00Z",
    kind: "followup",
    note: "Programı paylaş",
  });
});

for (const tab of ["Pano", "Liste"] as const) {
  test(`${tab} refreshes the next action after editing a followup note`, async ({ page }) => {
    const state = await mockLeads(page);
    const originalNote = "İlk görüşmeyi yap";
    const updatedNote = "Görüşme saatini paylaş";
    const originalDue = state.activities[0]!.due_at;
    await activate(page.getByRole("tab", { name: tab, exact: true }));
    const panel = page.getByRole("tabpanel", { name: tab, exact: true });
    await expect(panel.getByText(originalNote)).toBeVisible();

    const dialog = await openLead(page);
    await activate(dialog.getByRole("button", { name: originalNote, exact: true }));
    await dialog.getByLabel("Not", { exact: true }).fill(updatedNote);
    await activate(
      dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
      "Space",
    );
    await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
    await expectCompletion(page, "Görüşme kaydedildi", dialog);

    await expect(panel.getByText(updatedNote)).toBeVisible();
    await expect(panel.getByText(originalNote)).toHaveCount(0);
    expect(state.effects).toEqual(["crm_activity_save_v1"]);
    expect(state.writes[0]?.request).toMatchObject({
      activity_id: leadIds.activity,
      expected_version: 2,
      kind: "followup",
      due_at: originalDue,
      note: updatedNote,
    });
  });
}

test("stale activity reloads its own version before the reviewed update", async ({ page }) => {
  const state = await mockLeads(page);
  const dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "İlk görüşmeyi yap", exact: true }));
  state.activities[0]!.version++;
  await dialog.getByLabel("Faaliyet türü", { exact: true }).selectOption("outcome");
  await dialog.getByLabel("Sonuç", { exact: true }).fill("Tamamlandı");
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/Kayıt değişti. Güncel bilgileri yükleyip/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(dialog.getByRole("button", { name: "Güncel kaydı yükle", exact: true }));
  await expect(dialog.getByLabel("Faaliyet türü", { exact: true })).toHaveValue("followup");
  await dialog.getByLabel("Faaliyet türü", { exact: true }).selectOption("outcome");
  await dialog.getByLabel("Sonuç", { exact: true }).fill("Tamamlandı");
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Görüşme kaydedildi", dialog);
  expect(state.writes[0]!.request.expected_version).toBe(3);
});
test("explicit application candidate creation rereads the same native person without client identity writers", async ({
  page,
}) => {
  const state = await mockLeads(page);
  state.app.phone_matches = [];
  state.people.get(leadIds.person)!.contacts = [];
  const directory = page.getByRole("grid", { name: "Üyeler", exact: true });
  const candidate = directory.getByRole("row").filter({ hasText: "Başvuran Örnek" });
  await clickWorkspaceLink(page, "Üyeler");
  await expect(directory.getByRole("row").filter({ hasText: "Aday A" })).toBeVisible();
  await expect(candidate).toHaveCount(0);
  await clickWorkspaceLink(page, "Adaylar");
  await activate(page.getByRole("tab", { name: "Başvurular", exact: true }));
  await activate(page.getByRole("button", { name: "Başvuran Örnek", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Başvuru işlemi", { exact: true }).selectOption("create_candidate");
  await activate(
    dialog.getByRole("checkbox", { name: "İşlemi ve etkilerini inceledim.", exact: true }),
    "Space",
  );
  await activate(footer(page).getByRole("button", { name: "Kaydet", exact: true }));
  await expectCompletion(page, "Aday olarak alındı", dialog);
  expect(state.effects).toEqual(["public_application_review_v1"]);
  expect(state.people.get(state.app.person_id!)?.display_name).toBe("Başvuran Örnek");
  expect(state.leads.some((lead) => lead.person_id === state.app.person_id)).toBe(true);
  await clickWorkspaceLink(page, "Üyeler");
  await expect(candidate).toBeVisible();
});
test("an explicitly unbound manager role does not enable application review", async ({ page }) => {
  const state = await mockLeads(page, { unboundManager: true });
  await activate(page.getByRole("tab", { name: "Başvurular", exact: true }));
  await activate(page.getByRole("button", { name: "Başvuran Örnek", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Bu işlemi yapma yetkisi bulunamadı.", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Başvuru işlemi", { exact: true })).toBeDisabled();
  await expect(footer(page).getByRole("button", { name: "Kaydet", exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  await closeLead(page);
});

test("followup date groups open direct completion and postponement without mutating before review", async ({
  page,
}) => {
  const native = await mockLeads(page);
  const activity = native.activities[0]!;
  activity.due_at = "2026-11-15T21:00:00Z";
  for (const [index, due, note] of [
    [1, "2026-11-15T20:55:00Z", "Gecikmiş arama"],
    [2, "2026-11-20T13:00:00Z", "Bu haftaki arama"],
    [3, "2026-11-25T13:00:00Z", "Sonraki arama"],
  ] as const) {
    native.activities.push({
      ...activity,
      id: `019a7b00-0000-7000-8000-${String(831 + index).padStart(12, "0")}`,
      due_at: due,
      note,
    });
  }
  await page.reload();
  await activate(page.getByRole("tab", { name: "Takipler", exact: true }));
  const panel = page.getByRole("tabpanel", { name: "Takipler", exact: true });
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText([
    "Gecikmiş1",
    "Bugün1",
    "Bu hafta1",
    "Daha sonra1",
    "Yenileme yaklaşan üyeler",
    "Hareketsiz üyeler",
  ]);
  const today = panel.getByRole("grid", { name: "Bugün", exact: true });
  await expect(today.getByText("İlk görüşmeyi yap", { exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "lead-followup-date-groups")).violations).toEqual([]);
  const overdue = panel.getByRole("grid", { name: "Gecikmiş", exact: true });
  await activate(overdue.getByRole("button", { name: "Ertele", exact: true }));
  const overdueSheet = page.getByRole("dialog", { name: "Takibi ertele", exact: true });
  await expect(overdueSheet.getByText("Gecikme kapanır.", { exact: true })).toBeVisible();
  expect(native.writes).toHaveLength(0);
  await closeLead(page);
  await activate(today.getByRole("button", { name: "Ertele", exact: true }));
  const postpone = page.getByRole("dialog", { name: "Takibi ertele", exact: true });
  const newDate = postpone.getByLabel("Yeni tarih", { exact: true });
  await expect(newDate).toHaveValue("2026-11-17");
  expect(native.writes).toHaveLength(0);
  await newDate.fill("2026-11-16");
  await activate(postpone.getByRole("checkbox"), "Space");
  await activate(footer(page).getByRole("button", { name: "Ertele", exact: true }));
  await expect(newDate).toHaveAccessibleDescription(/Farklı bir tarih seç/);
  expect(native.writes).toHaveLength(0);
  await newDate.fill("2026-11-25");
  await expect(
    postpone.getByText("Pzt 16 Kas 2026 → Çar 25 Kas 2026", { exact: true }),
  ).toBeVisible();
  await activate(postpone.getByRole("checkbox"), "Space");
  await activate(footer(page).getByRole("button", { name: "Ertele", exact: true }));
  await expectCompletion(page, "Takip ertelendi", postpone);
  expect(native.writes[0]?.request).toMatchObject({
    activity_id: leadIds.activity,
    expected_version: 2,
    kind: "followup",
    due_at: "2026-11-24T21:00:00Z",
  });
  const later = panel.getByRole("grid", { name: "Daha sonra", exact: true });
  const task = later.getByRole("row").filter({ hasText: "İlk görüşmeyi yap" });
  await activate(task.getByRole("button", { name: "Tamamla", exact: true }));
  const complete = page.getByRole("dialog", { name: "Takibi tamamla", exact: true });
  await expect(complete.getByText("Sonraki takip", { exact: true })).toBeVisible();
  await expect(complete.getByText("Planlanmadı", { exact: true })).toBeVisible();
  const outcome = complete.getByLabel("Sonuç", { exact: true });
  const reviewed = complete.getByRole("checkbox", {
    name: "İşlemi ve etkilerini inceledim.",
    exact: true,
  });
  await outcome.fill("Sonuç taslağı");
  await activate(reviewed, "Space");
  await outcome.fill("Görüşüldü");
  await expect(reviewed).not.toBeChecked();
  expect(native.writes).toHaveLength(1);
  await activate(reviewed, "Space");
  await activate(footer(page).getByRole("button", { name: "Tamamla", exact: true }));
  await expectCompletion(page, "Takip tamamlandı", complete);
  expect(native.writes[1]?.request).toMatchObject({
    activity_id: leadIds.activity,
    expected_version: 3,
    kind: "outcome",
    due_at: "2026-11-24T21:00:00Z",
    outcome: "Görüşüldü",
  });
  await expect(
    panel.getByRole("heading", { name: "Son tamamlananlar", exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("Görüşüldü", { exact: true })).toBeVisible();
});

test("recent completion shows the stored activity outcome on first read without writing", async ({
  page,
}) => {
  const native = await mockLeads(page);
  Object.assign(native.activities[0]!, {
    kind: "outcome",
    state: "completed",
    outcome: "Paket seçenekleri konuşuldu",
  });
  await page.reload();
  await activate(page.getByRole("tab", { name: "Takipler", exact: true }));
  const panel = page.getByRole("tabpanel", { name: "Takipler", exact: true });
  await expect(
    panel.getByRole("heading", { name: "Son tamamlananlar", exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("Paket seçenekleri konuşuldu", { exact: true })).toBeVisible();
  expect(native.reads).toContainEqual({
    operation: "management_state_get_v1",
    request: expect.objectContaining({
      operation: "crm_activity_save_v1",
      selector: expect.objectContaining({
        key: { lead_id: leadIds.first, activity_id: leadIds.activity },
      }),
    }),
  });
  expect(native.writes).toHaveLength(0);
});

test("Takip ekle selects an authorized candidate and writes one future followup", async ({
  page,
}) => {
  const native = await mockLeads(page);
  native.people.get(I.self)!.relationships = [
    { center_id: I.center, kind: "student", state: "active" },
  ];
  const tab = page.getByRole("tab", { name: "Takipler", exact: true });
  await activate(tab);
  await activate(
    page
      .getByRole("tabpanel", { name: "Takipler", exact: true })
      .getByRole("button", { name: "Takip ekle", exact: true })
      .first(),
  );
  const add = page.getByRole("dialog", { name: "Takip ekle", exact: true });
  const original = await add.elementHandle();
  const person = add.getByLabel("Kişi", { exact: true });
  const draftDate = add.getByLabel("Ne zaman", { exact: true });
  const draftNote = add.getByLabel("Yapılacak", { exact: true });
  const review = add.getByRole("checkbox");
  const submit = footer(page).getByRole("button", { name: "Takibi kaydet", exact: true });
  await expect(submit).toBeDisabled();
  await expect(person).toHaveValue(leadIds.first);
  await draftDate.fill("2026-11-25T15:00");
  await draftNote.fill("Haftalık dersleri konuş");
  await person.selectOption(`member:${I.self}`);
  await activate(review, "Space");
  await expect(submit).toBeEnabled();
  await person.selectOption(leadIds.first);
  expect(await add.evaluate((sheet, initial) => sheet === initial, original)).toBe(true);
  await expect(person).toHaveValue(leadIds.first);
  await expect(draftDate).toHaveValue("2026-11-25T15:00");
  await expect(draftNote).toHaveValue("Haftalık dersleri konuş");
  await expect(add.getByText("Aday kartı", { exact: true })).toBeVisible();
  await expect(add.getByText("Sonraki adım değişmez", { exact: true })).toBeVisible();
  await expect(
    add.getByText("Önce Cum 20 Kas 2026 tarihli takip yapılır.", { exact: true }),
  ).toBeVisible();
  await draftDate.fill("2026-11-20T15:00");
  await expect(add.getByText("Sonraki adım olur", { exact: true })).toBeVisible();
  await expect(
    add.getByText("Karttaki tarih Cum 20 Kas 2026 olur.", { exact: true }),
  ).toBeVisible();
  await draftDate.fill("2026-11-20T17:00");
  await expect(add.getByText("Sonraki adım değişmez", { exact: true })).toBeVisible();
  await draftDate.fill("2026-11-25T15:00");
  await expect(review).not.toBeChecked();
  await expect(submit).toBeDisabled();
  expect((await scanAccessibility(page, "lead-followup-add-in-place")).violations).toEqual([]);
  expect(native.writes).toHaveLength(0);
  await activate(review, "Space");
  await expect(submit).toBeEnabled();
  native.leads[0]!.version += 1;
  await activate(submit);
  await expect(
    add.getByText("Kayıt değişti. Güncel bilgileri yükleyip yeniden incele."),
  ).toBeVisible();
  await expect(review).not.toBeChecked();
  expect(native.writes).toHaveLength(0);
  await activate(review, "Space");
  await activate(submit);
  await expectCompletion(page, "Takip eklendi", add);
  expect(native.writes).toHaveLength(1);
  expect(native.writes[0]?.request).toMatchObject({
    lead_id: leadIds.first,
    kind: "followup",
    note: "Haftalık dersleri konuş",
    due_at: "2026-11-25T12:00:00Z",
  });
  expect(native.writes[0]?.request).not.toHaveProperty("expected_version");
  await expect(page.getByText("Haftalık dersleri konuş", { exact: true })).toBeVisible();
});

test("staff claim an unassigned lead and see the current assignee when a colleague was first", async ({
  page,
}) => {
  const state = await mockLeads(page, { staff: true });
  const lead = state.leads[0]!;
  lead.assigned_to = null;
  await page.reload();
  let dialog = await openLead(page);
  // A colleague claims the same lead while this sheet is open.
  lead.assigned_to = leadIds.person;
  lead.version++;
  await activate(dialog.getByRole("button", { name: "Adayı üstlen", exact: true }));
  await expect(dialog.getByText("Aday üstlenilemedi. Güncel bilgiler yüklendi.")).toBeVisible();
  await expect(
    dialog.getByText("Bu adayın sorumlusu Aday A. Bilgileri okuyabilirsin, değiştiremezsin.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Adayı üstlen", exact: true })).toHaveCount(0);
  await expect(footer(page).getByRole("button", { name: "Kaydet", exact: true })).toHaveCount(0);
  expect(state.effects).toHaveLength(0);
  await closeLead(page);

  lead.assigned_to = null;
  lead.version++;
  await page.reload();
  dialog = await openLead(page);
  await activate(dialog.getByRole("button", { name: "Adayı üstlen", exact: true }));
  await expect.poll(() => lead.assigned_to).toBe(I.self);
  expect(state.effects).toEqual(["lead_save_v1"]);
});
