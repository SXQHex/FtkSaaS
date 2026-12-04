import { activate, attemptOutsideDismissal } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import { mockOwnPrivateLessons, openOwnRequestForm } from "./member-private-lessons-fixture.js";
import { origin } from "./auth-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
const saved = "İşlem kaydedildi; güncel talep yeniden okundu.";
test("member request list shows a skeleton until the private lesson rows arrive", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  let release!: () => void;
  const listGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = await mockOwnPrivateLessons(page, { listGate });
  try {
    await expect(page.getByRole("status")).toContainText("Özel ders talepleri okunuyor…");
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(1);
    await expect(page.getByText("Güncel özel ders talepleri okunamadı.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Yeni talep", exact: true })).toBeDisabled();
  } finally {
    release();
  }
  const rows = page.getByRole("listitem").filter({ hasText: "Özel ders · Örnek Eğitmen" });
  await expect(rows).toHaveCount(2);
  await expect(rows.getByText("Alternatifi kabul et", { exact: true })).toHaveCount(1);
  await expect(rows.getByText("Talebi geri çek", { exact: true })).toHaveCount(2);
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
  expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth")).toBe(false);
  expect(state.writes).toHaveLength(0);
});
test("member request sheet closes with its header button and restores focus without writing", async ({
  page,
}) => {
  const state = await mockOwnPrivateLessons(page);
  const opener = page.getByRole("button", { name: "Yeni talep", exact: true });
  await activate(opener, "Enter");
  const dialog = page.getByRole("dialog", { name: "Özel ders talebi", exact: true });
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Çekmeceyi kapat", exact: true }), "Enter");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(state.writes).toHaveLength(0);
});
test("a closed native request window leaves the member draft and creates no request", async ({
  page,
}) => {
  const state = await mockOwnPrivateLessons(page, { closedWindow: true });
  const dialog = await openOwnRequestForm(page);
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(dialog.getByRole("status")).toHaveText(
    "İşlem reddedildi; güncel koşulları kontrol et.",
  );
  await expect(dialog.getByLabel("Başlangıç", { exact: true })).toHaveValue("16:00");
  await expect(dialog.getByText(saved, { exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.requests.map(({ state }) => state)).toEqual(["pending", "alternative_offered"]);
});

test("a center-approved own request identifies the exact owned reservation", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page, { withApproval: true });
  const reservation = state.ownReservations.reservations[0]!;
  const approved = state.requests.find(({ state }) => state === "approved");
  expect(approved?.reservation_id).toBe(reservation.id);
  await expect(page.getByRole("listitem").filter({ hasText: "Onaylandı" })).toHaveCount(1);
  const before = state.ownReservations.reads.length;
  await page.goto(
    `${origin}/member/reservations?org=${I.org}&center=${I.center}&session=${reservation.session_id}`,
  );
  await expect(page.getByText("Sentetik gelecek ders", { exact: true })).toBeVisible();
  expect(state.ownReservations.reads.slice(before)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operation: "reservation_list_v1",
        request: expect.objectContaining({
          person_id: I.self,
          center_id: I.center,
          session_id: reservation.session_id,
        }),
      }),
    ]),
  );
  expect(state.writes).toHaveLength(0);
  expect(state.ownReservations.writes).toHaveLength(0);
});

test("member sends a native private lesson request after validation without reserving rights", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const state = await mockOwnPrivateLessons(page);
  await activate(page.getByRole("button", { name: "Yeni talep", exact: true }));
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(dialog.getByRole("combobox", { name: "Disiplin", exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(state.writes).toHaveLength(0);
  expect((await scanAccessibility(page, "member-request-invalid-form")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await openOwnRequestForm(page);
  await dialog.getByLabel("Tarih", { exact: true }).fill("2026-11-15");
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(dialog.getByText("Geçmiş bir saat seçtin.").first()).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await dialog.getByLabel("Tarih", { exact: true }).fill("2026-11-20");
  await activate(dialog.getByRole("radio", { name: "60 dk", exact: true }));
  const note = dialog.getByLabel("Not (isteğe bağlı)", { exact: true });
  await note.fill(" ".repeat(3));
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute("aria-invalid", "true");
  expect(state.writes).toHaveLength(0);
  await note.fill("");
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]!.request).toMatchObject({
    requested_start: "2026-11-20T13:00:00Z",
    duration_minutes: 60,
  });
  expect(state.writes[0]!.request).not.toHaveProperty("reason");
  expect(state.writes[0]!.request).not.toHaveProperty("window_exception");
  expect(state.writes[0]!.request).not.toHaveProperty("student_note");
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  expect(
    state.reads.filter((row) =>
      ["reservation_create_v1", "entitlements_get_v1", "lesson_request_approve_v1"].includes(
        row.operation,
      ),
    ),
  ).toHaveLength(0);
});
test("member accepts an alternative but still waits for center approval", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page);
  await activate(page.getByRole("button", { name: "Alternatifi kabul et", exact: true }));
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("checkbox"), "Space");
  expect((await scanAccessibility(page, "member-alternative-review")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Kabul et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Alternatif kabul edildi; merkez onayı bekleniyor.", { exact: true }),
  ).toBeVisible();
  expect(state.requests[1]!.state).toBe("alternative_offered");
  expect(state.writes.map((row) => row.operation)).toEqual([
    "lesson_request_accept_alternative_v1",
  ]);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  await expect(page.getByRole("button", { name: "Alternatifi kabul et", exact: true })).toHaveCount(
    0,
  );
});
test("a fresh backend timestamp closes the offer even when the browser clock lags", async ({
  page,
}) => {
  const state = await mockOwnPrivateLessons(page);
  await activate(page.getByRole("button", { name: "Alternatifi kabul et", exact: true }));
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("checkbox"), "Space");
  state.setAsOf("2026-11-19T14:00:00Z");
  await activate(dialog.getByRole("button", { name: "Kabul et", exact: true }));
  await expect(dialog.getByText(/Talep değişti veya işlem artık kullanılamıyor/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await page.reload();
  await expect(page.getByText("Özel ders · Örnek Eğitmen", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Alternatifi kabul et", exact: true })).toHaveCount(
    0,
  );
});
test("member withdraws the entire request with explicit confirmation", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page);
  await activate(page.getByRole("button", { name: "Talebi geri çek", exact: true }).first());
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Geri çek", exact: true })).toBeDisabled();
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(dialog.getByRole("button", { name: "Geri çek", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.requests[0]!.state).toBe("withdrawn");
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
});
test("unknown request creation recovers the receipt with no second writer", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page, { unknown: true });
  const dialog = await openOwnRequestForm(page);
  const note = "İlk özel dersim.\nTemel adımları çalışmak isterim.";
  await dialog.getByLabel("Not (isteğe bağlı)", { exact: true }).fill(note);
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(
    dialog.getByText("Sonuç bilinmiyor; aynı isteği yeniden dene veya işlem durumunu oku.", {
      exact: true,
    }),
  ).toBeVisible();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]!.request.student_note).toBe(note);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  await page.reload();
  await expect(page.getByText(note, { exact: true })).toBeVisible();
});
test("acknowledged request creation repeats only result reads", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page, { ackUnread: true });
  const dialog = await openOwnRequestForm(page);
  await activate(dialog.getByRole("button", { name: "Talebi gönder", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }),
  ).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
});
test("a changed request version clears consent before a fresh withdrawal", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page, { stale: true });
  await activate(page.getByRole("button", { name: "Talebi geri çek", exact: true }).first());
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(dialog.getByRole("button", { name: "Geri çek", exact: true }));
  await expect(
    dialog.getByText("Talep değişti veya işlem artık kullanılamıyor. Güncel kaydı yeniden oku.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  expect(state.writes).toHaveLength(0);
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(dialog.getByRole("button", { name: "Geri çek", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes[0]!.request.expected_version).toBe(3);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
});
test("list and catalog failures remain readable unknown states until retry", async ({ page }) => {
  const state = await mockOwnPrivateLessons(page, { denied: true, catalogDenied: true });
  await expect(
    page.getByText("Güncel özel ders talepleri okunamadı.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Henüz talebin yok.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Yeni talep", exact: true })).toBeDisabled();
  state.setDenied(false);
  state.setCatalogDenied(false);
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect(page.getByRole("button", { name: "Yeni talep", exact: true })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Talebi geri çek", exact: true }).first(),
  ).toBeVisible();
});
test("member sees native center approval and rejection after reread and reload", async ({
  page,
}) => {
  const state = await mockOwnPrivateLessons(page);
  await expect(
    page.getByRole("button", { name: "Alternatifi kabul et", exact: true }),
  ).toBeVisible();
  state.requests[0]!.state = "approved";
  state.requests[0]!.reservation_id = "019a7b00-0000-7000-8000-000000000399";
  state.requests[0]!.version++;
  state.requests[1]!.state = "rejected";
  state.requests[1]!.version++;
  state.requests[1]!.alternatives[0]!.state = "superseded";
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect(
    page.locator('[data-slot="badge"]:visible').filter({ hasText: /^Onaylandı$/ }),
  ).toBeVisible();
  await expect(
    page.locator('[data-slot="badge"]:visible').filter({ hasText: /^Reddedildi$/ }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Talebi geri çek", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator('[data-slot="badge"]:visible').filter({ hasText: /^Onaylandı$/ }),
  ).toBeVisible();
  await expect(
    page.locator('[data-slot="badge"]:visible').filter({ hasText: /^Reddedildi$/ }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(page.getByRole("button", { name: "Temayı değiştir", exact: true }));
});

test("native write resets stale private-lesson cursor and preserves readback without a second writer", async ({
  page,
}) => {
  const state = await mockOwnPrivateLessons(page, { paginated: true });
  const next = page.getByRole("button", { name: "Sonraki", exact: true });
  await activate(next);
  await expect(page.getByRole("button", { name: "Talebi geri çek", exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Talebi geri çek", exact: true }));
  const dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("checkbox"), "Space");
  await activate(dialog.getByRole("button", { name: "Geri çek", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  expect(state.writes).toHaveLength(1);
  expect(state.requests[1]!.state).toBe("withdrawn");
  const oldCursorReads = state.reads.filter(
    ({ operation, request }) =>
      operation === "management_state_get_v1" &&
      request.operation === "lesson_request_create_v1" &&
      (request.page as { cursor?: string }).cursor === "synthetic-next",
  );
  expect(oldCursorReads).toHaveLength(1);
  await activate(next);
  await expect
    .poll(
      () =>
        state.reads.filter(
          ({ operation, request }) =>
            operation === "management_state_get_v1" &&
            request.operation === "lesson_request_create_v1" &&
            (request.page as { cursor?: string }).cursor === "synthetic-next-updated",
        ).length,
    )
    .toBe(1);
  expect(state.writes).toHaveLength(1);
});
