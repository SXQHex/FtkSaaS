import { expectCompletion } from "./completion.js";
import { activate, attemptOutsideDismissal } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import { mockSessionDetail, sessionIds as S } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { origin } from "./auth-fixture.js";
import { returnToStalePage } from "./stale-return.js";
import { backendReads } from "./opening-reads.js";
async function booking(page: Page, options: Parameters<typeof mockSessionDetail>[1] = {}) {
  const state = await mockSessionDetail(page, options);
  await activate(page.getByRole("button", { name: "Katılımcı ekle", exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Ara", exact: true }));
  await panel.getByLabel("Üye", { exact: true }).selectOption(I.self);
  await expect(panel.getByLabel("Hak kaynağı", { exact: true }).locator("option")).toHaveCount(2);
  await panel.getByLabel("Hak kaynağı", { exact: true }).selectOption(S.sale);
  return { ...state, panel };
}
async function approveBooking(panel: ReturnType<Page["getByRole"]>) {
  await activate(
    panel.getByRole("checkbox", {
      name: "Seçili kişi, ders ve hak kaynağını kontrol ettim.",
      exact: true,
    }),
    "Space",
  );
  await activate(panel.getByRole("button", { name: "Rezervasyon oluştur", exact: true }));
}
test("mobile session booking keeps explicit sale selection and reads native capacity without a false override grant", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await booking(page, { overrideDenied: true });
  await expect(
    state.panel.getByRole("checkbox", { name: "Kontenjanı aşarak ekle", exact: true }),
  ).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  expect((await scanAccessibility(page, "session-booking-review")).violations).toEqual([]);
  await approveBooking(state.panel);
  await expectCompletion(page, "Rezervasyon oluşturuldu", state.panel);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    operation: "reservation_create_v1",
    request: { person_id: I.self, source_sale_id: S.sale, mode: "flexible" },
  });
  await expect(
    page
      .getByRole("grid", { name: "Katılımcılar", exact: true })
      .getByText("Örnek öğrenci", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1 / 12", { exact: true })).toBeVisible();
  expect(await page.evaluate("document.documentElement.scrollWidth>innerWidth")).toBe(false);
  expect((await scanAccessibility(page, "session-booking-result")).violations).toEqual([]);
});
test("booking with no eligible source in the selected session cannot submit or request an override", async ({
  page,
}) => {
  const state = await mockSessionDetail(page, { noBookingRights: true });
  await activate(page.getByRole("button", { name: "Katılımcı ekle", exact: true }));
  const panel = page.getByRole("dialog");
  await activate(panel.getByRole("button", { name: "Ara", exact: true }));
  const rightsRead = page.waitForResponse((response) =>
    response.url().endsWith("/entitlements_get_v1"),
  );
  await panel.getByLabel("Üye", { exact: true }).selectOption(I.self);
  expect((await rightsRead).request().postDataJSON()).toMatchObject({
    center_id: I.center,
    person_id: I.self,
    session_id: S.session,
  });
  await expect(panel.getByLabel("Hak kaynağı", { exact: true }).locator("option")).toHaveCount(1);
  await expect(
    panel.getByRole("button", { name: "Rezervasyon oluştur", exact: true }),
  ).toBeDisabled();
  await expect(
    panel.getByRole("checkbox", { name: "Kontenjanı aşarak ekle", exact: true }),
  ).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});
test("native capacity override is a separate reasoned command and never silently replaces ordinary booking", async ({
  page,
}) => {
  const state = await booking(page, { full: true });
  await activate(
    state.panel.getByRole("checkbox", { name: "Kontenjanı aşarak ekle", exact: true }),
    "Space",
  );
  await state.panel.getByLabel("Gerekçe", { exact: true }).fill("Sentetik kontenjan gerekçesi");
  await approveBooking(state.panel);
  await expectCompletion(page, "Kontenjan aşılarak eklendi", state.panel);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    operation: "reservation_capacity_override_v1",
    request: { reason: "Sentetik kontenjan gerekçesi", source_sale_id: S.sale },
  });
});
test("unknown booking recovers its exact receipt without a second write", async ({ page }) => {
  const state = await booking(page, { unknown: true });
  await approveBooking(state.panel);
  await expect(
    state.panel.getByText("Sonuç bilinmiyor. Aynı isteği yeniden dene veya işlem durumunu oku.", {
      exact: true,
    }),
  ).toBeVisible();
  await attemptOutsideDismissal(state.panel);
  await expect(state.panel).toBeVisible();
  await expect(state.panel.getByLabel("Üye", { exact: true })).toBeDisabled();
  await activate(state.panel.getByRole("button", { name: "İşlem sonucunu oku", exact: true }));
  await expectCompletion(page, "Rezervasyon oluşturuldu", state.panel);
  expect(state.writes).toHaveLength(1);
  expect(state.reads).toContain("operation_status_get_v1");
});
test("acknowledged booking with a failed result read permits read recovery only", async ({
  page,
}) => {
  const state = await booking(page, { ackUnread: true });
  await approveBooking(state.panel);
  await expect(
    state.panel.getByText(
      "Kayıt alındı; güncel rezervasyon, hak ve seans henüz okunamadı. Yeniden yazmadan sonucu oku.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    state.panel.getByRole("button", { name: "Aynı isteği tekrar dene", exact: true }),
  ).toHaveCount(0);
  await activate(state.panel.getByRole("button", { name: "İşlem sonucunu oku", exact: true }));
  await expectCompletion(page, "Rezervasyon oluşturuldu", state.panel);
  expect(state.writes).toHaveLength(1);
});
test("failed upper session read preserves acknowledged booking recovery without stale content", async ({
  page,
}) => {
  const state = await booking(page);
  let sessionReadsAfterWrite = 0;
  await page.route("**/functions/v1/backend-v1/session_get_v1", async (route) => {
    // The page read and its one automatic retry both fail.
    if (state.writes.length && [2, 3].includes(++sessionReadsAfterWrite))
      return route.abort("failed");
    return route.fallback();
  });
  await approveBooking(state.panel);

  const recovery = page.getByRole("dialog", { name: "Seans detayı", exact: true });
  await expect(recovery).toContainText(
    "Kayıt alındı; güncel rezervasyon, hak ve seans henüz okunamadı. Yeniden yazmadan sonucu oku.",
  );
  await expect(page.getByText("Sentetik seans", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Örnek öğrenci", { exact: true })).toHaveCount(0);
  await expect(
    recovery.getByRole("button", { name: "Aynı isteği tekrar dene", exact: true }),
  ).toHaveCount(0);
  expect(state.writes).toHaveLength(1);

  await activate(recovery.getByRole("button", { name: "İşlem sonucunu oku", exact: true }));
  await expectCompletion(page, "Rezervasyon oluşturuldu", state.panel);
  expect(state.writes).toHaveLength(1);
  await expect(page.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
});
test("a partnered session books only an explicit leader or follower place and lists it", async ({
  page,
}) => {
  const state = await booking(page, {
    capacity: {
      categories: { leader: 6, follower: 6 },
      category_held: { leader: 0, follower: 0 },
      category_remaining: { leader: 6, follower: 6 },
    },
  });
  const category = state.panel.getByLabel("Kategori", { exact: true });
  await expect(category.locator("option")).toHaveText(["Kategori seç", "Lider", "Takipçi"]);
  await activate(
    state.panel.getByRole("checkbox", {
      name: "Seçili kişi, ders ve hak kaynağını kontrol ettim.",
      exact: true,
    }),
    "Space",
  );
  await expect(
    state.panel.getByRole("button", { name: "Rezervasyon oluştur", exact: true }),
  ).toBeDisabled();
  await category.selectOption("follower");
  await approveBooking(state.panel);
  await expectCompletion(page, "Rezervasyon oluşturuldu", state.panel);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]!.request).toMatchObject({ booking_category: "follower" });
  await expect(page.getByRole("progressbar", { name: "Kontenjan", exact: true })).toHaveCount(0);
  await expect(page.getByRole("progressbar", { name: "Lider", exact: true })).toBeVisible();
  // The list must accept the partnered category it just wrote.
  await expect(
    page
      .getByRole("grid", { name: "Katılımcılar", exact: true })
      .getByText("Örnek öğrenci", { exact: true }),
  ).toBeVisible();
});
test("native attendance uses reservation versions then closes and corrects through explicit preview approval", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await mockSessionDetail(page, { existing: true, centerManager: true });
  await activate(page.getByRole("button", { name: "Yoklamayı başlat", exact: true }));
  let dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Seans şimdi başladı");
  await activate(
    dialog.getByRole("checkbox", { name: "Seansın şu an başladığını onaylıyorum.", exact: true }),
    "Space",
  );
  await activate(dialog.getByRole("button", { name: "Yoklamayı başlat", exact: true }));
  await expectCompletion(page, "Yoklama başladı", dialog);
  await activate(page.getByRole("tab", { name: "Yoklama", exact: true }));
  let panel = page.getByRole("tabpanel", { name: "Yoklama", exact: true });
  await activate(
    panel
      .getByLabel("Yoklama — Örnek öğrenci", { exact: true })
      .getByRole("radio", { name: "Geldi", exact: true }),
  );
  await activate(panel.getByRole("button", { name: "Kaydet — Örnek öğrenci", exact: true }));
  await expect
    .poll(() => state.writes.filter((w) => w.operation === "attendance_mark_v1").length)
    .toBe(1);
  await expectCompletion(page, "Katılım kaydedildi");
  expect(
    state.writes.find((w) => w.operation === "attendance_mark_v1")!.request.expected_version,
  ).toBe(2);
  await activate(panel.getByRole("button", { name: "Yoklamayı kapat", exact: true }));
  dialog = page.getByRole("alertdialog");
  await activate(dialog.getByRole("checkbox", { name: "Seans gerçekleşti", exact: true }), "Space");
  await activate(dialog.getByRole("checkbox", { name: "Örnek Eğitmen", exact: true }), "Space");
  await activate(
    dialog.getByRole("checkbox", {
      name: "Yoklama sonuçlarını ve gerçekleşen eğitmenleri kontrol ettim.",
      exact: true,
    }),
    "Space",
  );
  expect((await scanAccessibility(page, "session-attendance-close-review")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Yoklamayı kapat", exact: true }));
  await expectCompletion(page, "Yoklama kapatıldı", dialog);
  await activate(panel.getByRole("button", { name: "Yoklamayı düzenle", exact: true }));
  await panel
    .getByRole("combobox", { name: "Yoklama — Örnek öğrenci", exact: true })
    .selectOption("no_show");
  await panel.getByLabel("Düzeltme gerekçesi", { exact: true }).fill("Sentetik yoklama düzeltmesi");
  await activate(panel.getByRole("button", { name: "Düzeltmeyi incele", exact: true }));
  const review = page.getByRole("dialog");
  await expect(review.getByText("Serbest bırakma", { exact: true })).toBeVisible();
  expect(state.writes.filter((w) => w.operation === "attendance_correct_apply_v1")).toHaveLength(0);
  await activate(review.getByRole("checkbox"), "Space");
  expect(
    (await scanAccessibility(page, "session-attendance-correction-review")).violations,
  ).toEqual([]);
  await activate(review.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }));
  await expectCompletion(page, "Yoklama düzeltildi, gerekçe geçmişe yazıldı", review);
  expect(state.attendance.revision).toBe(2);
  expect(state.attendance.entries[0]!.result).toBe("no_show");
  await expect(
    panel.getByRole("combobox", { name: "Yoklama — Örnek öğrenci", exact: true }),
  ).toHaveValue("no_show");
  expect((await scanAccessibility(page, "session-attendance-corrected")).violations).toEqual([]);
});
test("a denied attendance reader preserves the independent native session and participant list", async ({
  page,
}) => {
  await mockSessionDetail(page, { existing: true, attendanceDenied: true });
  await expect(
    page
      .getByRole("grid", { name: "Katılımcılar", exact: true })
      .getByText("Örnek öğrenci", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Yoklamayı başlat", exact: true })).toBeDisabled();
  await activate(page.getByRole("tab", { name: "Yoklama", exact: true }));
  await expect(
    page
      .getByRole("tabpanel", { name: "Yoklama", exact: true })
      .getByText("Yoklama okunamadı", { exact: true }),
  ).toBeVisible();
});

test("a changed native session invalidates booking approval before any writer", async ({
  page,
}) => {
  const state = await booking(page);
  state.session.version++;
  await approveBooking(state.panel);
  await expect(
    state.panel.getByText(
      "Seans veya seçilen hak kaynağı değişti. Güncel seçimi inceleyip yeniden onayla.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await expect(
    state.panel.getByRole("checkbox", {
      name: "Seçili kişi, ders ve hak kaynağını kontrol ettim.",
      exact: true,
    }),
  ).not.toBeChecked();
  await approveBooking(state.panel);
  await expectCompletion(page, "Rezervasyon oluşturuldu", state.panel);
  expect(state.writes).toHaveLength(1);
});
test("a denied native attendance command leaves the readable session intact", async ({ page }) => {
  const state = await mockSessionDetail(page, { existing: true, writeDenied: true });
  await activate(page.getByRole("button", { name: "Yoklamayı başlat", exact: true }));
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Seans şimdi başladı");
  await activate(
    dialog.getByRole("checkbox", { name: "Seansın şu an başladığını onaylıyorum.", exact: true }),
    "Space",
  );
  await activate(dialog.getByRole("button", { name: "Yoklamayı başlat", exact: true }));
  await expect(
    dialog.getByText("İşlem reddedildi. Güncel izin, plan ve yoklama koşullarını kontrol et.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(state.session.version).toBe(3);
  expect(state.attendance.actual_started_at).toBeNull();
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(page.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
});
test("schedule detail opens the protected session route without requiring editing policy", async ({
  page,
}) => {
  const now = new Date("2026-11-18T09:00:00Z");
  await page.clock.setFixedTime(now);
  const state = await mockSessionDetail(page, { now });
  await activate(page.getByRole("link", { name: "Ders programı", exact: true }).last());
  await activate(page.getByRole("button", { name: /Sentetik seans/ }).filter({ visible: true }));
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
  await activate(panel.getByRole("button", { name: "Seans sayfasını aç", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/sessions/${S.session}$`));
  await expect(page.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
  await expect(page.getByText("Tango", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("elapsed session summary opens the closed attendance roster and authorized correction", async ({
  page,
}) => {
  const now = new Date("2026-11-18T07:00:00Z");
  await page.clock.setFixedTime(new Date("2026-11-18T09:00:00Z"));
  const state = await mockSessionDetail(page, {
    now,
    existing: true,
    centerManager: true,
    openDetail: false,
  });
  state.session.state = "occurred";
  state.session.attendance_state = "closed";
  state.attendance.closure_state = "closed";
  state.attendance.revision = 1;
  state.attendance.actual_started_at = state.session.starts_at;
  state.attendance.entries[0]!.result = "attended";
  state.attendance.entries.push({
    ...state.attendance.entries[0]!,
    reservation_id: "019a7b00-0000-7000-8000-000000000093",
    person_id: "019a7b00-0000-7000-8000-000000000094",
    person_display_name: "Yoklama kaynağındaki öğrenci",
    result: "no_show",
  });

  await page.goto(`${origin}/o/${I.org}/c/${I.center}/schedule`);
  await activate(page.getByRole("button", { name: /Sentetik seans/ }).filter({ visible: true }));
  const summary = page.getByRole("dialog");
  await expect(summary.getByText("Geçmiş", { exact: true })).toBeVisible();
  await activate(summary.getByRole("button", { name: "Yoklamayı aç", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/sessions/${S.session}\\?tab=attendance$`));
  const panel = page.getByRole("tabpanel", { name: "Yoklama", exact: true });
  await expect(panel.getByText("Örnek öğrenci", { exact: true })).toBeVisible();
  await expect(panel.getByText("Yoklama kaynağındaki öğrenci", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Yoklamayı düzenle", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Seansı düzenle", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Seansı iptal et", exact: true })).toBeDisabled();

  await activate(page.getByRole("tab", { name: "Katılımcılar", exact: true }));
  await expect(page.getByRole("grid", { name: "Katılımcılar", exact: true })).toContainText(
    "Örnek öğrenci",
  );
  await expect(page.getByRole("button", { name: "Katılımcı ekle", exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);
});

for (const [action, trigger, heading] of [
  ["edit", "Seansı düzenle", "Seansı düzenle"],
  ["cancel", "Seansı iptal et", "Seansı iptal et"],
  ["instructor", "Değiştir", "Eğitmeni değiştir"],
] as const) {
  test(`session ${action} opens the existing native schedule editor with no automatic write`, async ({
    page,
  }) => {
    const state = await mockSessionDetail(page, { allowEditor: true });
    await activate(page.getByRole("button", { name: trigger, exact: true }));
    await expect(page).toHaveURL(new RegExp(`schedule\\?session=${S.session}&action=${action}$`));
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    if (action === "cancel")
      await expect(panel.getByRole("button", { name: trigger, exact: true })).toBeDisabled();
    else
      await expect(
        panel.getByRole("button", {
          name: action === "edit" ? "Değişikliği kaydet" : heading,
          exact: true,
        }),
      ).toBeVisible();
    if (action === "edit") {
      const weekday = panel.getByLabel("Gün", { exact: true });
      await expect(weekday).toBeVisible();
      const originalDate = await weekday.inputValue();
      await weekday.selectOption("custom");
      await expect(panel.getByLabel("Tarih", { exact: true })).toHaveValue(originalDate);
    }
    if (action === "edit") await expect(panel.getByLabel("Tarih", { exact: true })).toBeVisible();
    expect(state.writes).toHaveLength(0);
  });
}

test("M01 session mutation resets stale participant cursors", async ({ page }) => {
  const state = await mockSessionDetail(page, {
    existing: true,
    centerManager: true,
    paginatedParticipants: true,
  });
  await activate(page.getByRole("tab", { name: "Katılımcılar", exact: true }));
  await expect(page.getByRole("grid", { name: "Katılımcılar", exact: true })).toBeVisible();
  const next = page.getByRole("button", { name: "Sonraki sayfa", exact: true }).first();
  const previous = page.getByRole("button", { name: "Önceki sayfa", exact: true });
  let releaseContinuation!: () => void;
  const loadingContinuation = new Promise<void>((resolve) => {
    releaseContinuation = resolve;
  });
  await page.route("**/functions/v1/backend-v1/reservation_list_v1", async (route) => {
    const request = route.request().postDataJSON() as { page?: { cursor?: string } };
    if (request.page?.cursor === "stale-participant") await loadingContinuation;
    await route.fallback();
  });
  try {
    await activate(next);
    await expect(previous).toBeDisabled();
    await expect(page.getByText("Örnek öğrenci", { exact: true })).toBeVisible();
  } finally {
    releaseContinuation();
  }
  const oldReads = () =>
    state.participantReads.filter((read) => read.cursor === "stale-participant").length;
  await expect.poll(oldReads).toBe(1);
  await expect(previous).toBeEnabled();
  await activate(page.getByRole("button", { name: "Yoklamayı başlat", exact: true }));
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Seans şimdi başladı");
  await activate(
    dialog.getByRole("checkbox", { name: "Seansın şu an başladığını onaylıyorum.", exact: true }),
    "Space",
  );
  await activate(dialog.getByRole("button", { name: "Yoklamayı başlat", exact: true }));
  await expectCompletion(page, "Yoklama başladı", dialog);
  const staleAfterWrite = state.participantReads.filter(
    (read) => read.cursor === "stale-participant" && read.afterWrite,
  );
  expect(staleAfterWrite).toHaveLength(0);
  await expect(previous).toHaveCount(0);
  await activate(next);
  const freshReads = () =>
    state.participantReads.filter((read) => read.cursor === "fresh-participant").length;
  await expect.poll(freshReads).toBe(1);
  expect(state.writes.filter((write) => write.operation === "attendance_start_v1")).toHaveLength(1);
});

test("the session opens with one shared read and names the room and instructor without extra reads", async ({
  page,
}) => {
  const wire: string[][] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/backend-v1/"))
      wire.push(backendReads(request).map(({ operation }) => operation));
  });
  await mockSessionDetail(page, { existing: true });
  const facts = page.getByRole("main").locator("dl");
  await expect(facts.getByText("Ana salon", { exact: true })).toBeVisible();
  await expect(page.getByText("Örnek Eğitmen", { exact: true })).toBeVisible();
  const opening = wire.filter((reads) => reads.includes("session_get_v1"));
  expect(opening).toHaveLength(1);
  expect(opening[0]).toEqual(
    expect.arrayContaining(["disciplines_list_v1", "reservation_list_v1", "attendance_get_v1"]),
  );
  expect(wire.filter((reads) => reads.includes("calendar_get_v1"))).toHaveLength(1);
  expect(wire.flat()).not.toContain("person_get_v1");
});

test("an unread section shows its own retry and reads only that section again", async ({
  page,
}) => {
  const reads: string[] = [];
  const failing = new Set([
    "disciplines_list_v1",
    "reservation_list_v1",
    "attendance_get_v1",
    "calendar_get_v1",
  ]);
  await mockSessionDetail(page, { existing: true, openDetail: false });
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const operation = new URL(route.request().url()).pathname.split("/").at(-1)!;
    reads.push(operation);
    return failing.has(operation)
      ? route.fulfill({
          json: {
            ok: false,
            error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.role },
          },
        })
      : route.fallback();
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/sessions/${S.session}`);
  await expect(page.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
  const main = page.getByRole("main"),
    retry = { name: "Yeniden dene", exact: true };
  const fact = (label: string) => main.locator("dl > div").filter({ hasText: label });
  const participants = page.getByRole("tabpanel", { name: "Katılımcılar" });
  await expect(participants.getByText("Katılımcılar okunamadı", { exact: true })).toBeVisible();
  await expect(main.getByRole("button", retry)).toHaveCount(3);
  // One automatic retry in total, then the reader decides.
  for (const operation of failing)
    expect(reads.filter((read) => read === operation)).toHaveLength(2);
  await expect(page.getByRole("button", { name: "Yoklamayı başlat", exact: true })).toBeDisabled();

  failing.clear();
  for (const [area, operation, text] of [
    [fact("Disiplin"), "disciplines_list_v1", "Tango"],
    [fact("Salon"), "calendar_get_v1", "Ana salon"],
    [participants, "reservation_list_v1", "Örnek öğrenci"],
  ] as const) {
    reads.length = 0;
    await activate(area.getByRole("button", retry));
    await expect(area.getByText(text, { exact: true })).toBeVisible();
    await expect(area.getByRole("button", retry)).toHaveCount(0);
    expect(reads).toEqual([operation]);
  }
  await activate(page.getByRole("tab", { name: "Yoklama", exact: true }));
  const attendance = page.getByRole("tabpanel", { name: "Yoklama" });
  await expect(attendance.getByText("Yoklama okunamadı", { exact: true })).toBeVisible();
  await activate(attendance.getByRole("button", retry));
  await expect(attendance.getByText("Örnek öğrenci", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Yoklamayı başlat", exact: true })).toBeEnabled();
});

test("the session date and weekday follow the account time zone", async ({ page }) => {
  const state = await mockSessionDetail(page, { existing: true, openDetail: false });
  state.studio.native.timeZoneName = "America/New_York";
  // Wednesday 02:30 in Istanbul is still Tuesday evening in New York.
  state.session.starts_at = "2026-11-17T23:30:00Z";
  state.session.ends_at = "2026-11-18T00:30:00Z";
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/sessions/${S.session}`);
  const facts = page.getByRole("main").locator("dl");
  await expect(facts.getByText("17 Kas 2026, Salı", { exact: true })).toBeVisible();
  await expect(facts.getByText("18:30 - 19:30", { exact: true })).toBeVisible();
});

test("returning to the tab keeps the session until its reads answer and hides it once access is refused", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date());
  await mockSessionDetail(page, { existing: true });
  const roster = page.getByRole("grid", { name: "Katılımcılar", exact: true });
  await expect(roster.getByText("Örnek öğrenci", { exact: true })).toBeVisible();
  const held: (() => void)[] = [];
  let code = "TEMPORARY_FAILURE";
  await page.route("**/functions/v1/backend-v1/session_get_v1", async (route) => {
    await new Promise<void>((resolve) => held.push(resolve));
    await route.fulfill({
      json: { ok: false, error: { code, retryable: false, trace_id: I.role } },
    });
  });
  const heading = page.getByRole("heading", { name: "Sentetik seans", exact: true });
  const retry = page.getByRole("main").getByRole("button", { name: "Yeniden dene", exact: true });
  await returnToStalePage(page);
  await expect.poll(() => held.length).toBe(1);
  await expect(heading).toBeVisible();
  await expect(roster.getByText("Örnek öğrenci", { exact: true })).toBeVisible();
  held[0]!();
  await expect(retry).toHaveCount(1);
  await expect(heading).toBeVisible();
  await expect(page.getByRole("button", { name: "Katılımcı ekle", exact: true })).toBeDisabled();

  code = "FORBIDDEN";
  await activate(retry);
  await expect.poll(() => held.length).toBe(2);
  held[1]!();
  await expect(page.getByRole("heading", { name: "Seans okunamadı", exact: true })).toBeVisible();
  await expect(heading).toHaveCount(0);
  await expect(page.getByText("Örnek öğrenci", { exact: true })).toHaveCount(0);
});
