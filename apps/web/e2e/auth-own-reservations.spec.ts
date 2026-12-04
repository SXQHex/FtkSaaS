import { activate, attemptOutsideDismissal } from "./device-input.js";
import { test, expect } from "./test.js";
import { mockOwnReservations } from "./member-reservations-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
const saved = "Rezervasyon iptal edildi; güncel rezervasyon, seans ve haklar okundu.";
test("student own reservations keep separate native cursors, source package and self attendance", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await mockOwnReservations(page);
  await expect(page.getByText("Sentetik gelecek ders", { exact: true })).toBeVisible();
  await expect(page.getByText(/^İptal et — Sentetik gelecek ders$/, { exact: true })).toHaveCount(
    1,
  );
  await expect(page.getByText("Sentetik geçmiş ders", { exact: true })).toBeVisible();
  await expect(page.getByText(/Sentetik satın alınmış paket/)).toBeVisible();
  await expect(page.getByText(/Öğrenciye görünür eğitmen · Öğrenciye görünür salon/)).toBeVisible();
  await expect(page.getByText("Sınırdan önce: hak iade edilir", { exact: true })).toBeVisible();
  await expect(page.getByText("Sınırdan önce: hak tüketilir", { exact: true })).toHaveCount(0);
  await expect(page.getByText("İptal sınırı: 17 Kas 2026 16:00", { exact: true })).toBeVisible();
  const discovery = state.reads.filter(
    (row) => row.operation === "calendar_get_v1" && row.request.member_discovery,
  );
  expect(discovery).toHaveLength(1);
  expect(discovery[0]!.request).not.toHaveProperty("resource");
  expect(discovery[0]!.request.interval).toEqual({
    starts_at: "2026-11-17T15:00:00Z",
    ends_at: "2026-11-17T16:00:00Z",
  });
  await expect(page.getByRole("grid", { name: "Geçmiş", exact: true })).toContainText("Geldi");
  await expect(page.getByText("Başka üyenin gizli adı", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("grid", { name: "Geçmiş", exact: true }).getByText(/Gelmedi/),
  ).toHaveCount(0);
  await expect(
    page.getByText("Güncel bekleme listesi ve teklifler okunamadı.", { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("Bekleme listesinde değilsin.", { exact: true })).toBeVisible();
  const initial = state.reads.filter((row) => row.operation === "reservation_list_v1");
  expect(initial).toHaveLength(2);
  expect(
    initial
      .map((row) => row.request.time_filter)
      .sort((a, b) => String(a).localeCompare(String(b))),
  ).toEqual(["past", "upcoming"]);
  expect(initial.find((row) => row.request.time_filter === "upcoming")!.request).toMatchObject({
    include_source_summary: true,
    page: { sort: "starts_at_asc" },
  });
  await activate(page.getByRole("button", { name: "Sonraki", exact: true }).first());
  await expect
    .poll(() => state.reads.filter((row) => row.operation === "reservation_list_v1").length)
    .toBe(3);
  expect(
    state.reads.filter((row) => row.operation === "reservation_list_v1").at(-1)!.request,
  ).toMatchObject({ time_filter: "upcoming", page: { cursor: "own-next" } });
  await expect(page.getByRole("button", { name: "Sonraki", exact: true }).first()).toBeDisabled();
  expect(state.writes).toHaveLength(0);
});
test("student with no upcoming bookings can open classes in the same center", async ({ page }) => {
  const state = await mockOwnReservations(page, { noUpcoming: true });
  await expect(page.getByText("Yaklaşan rezervasyonun yok.", { exact: true })).toBeVisible();
  const link = page.getByRole("link", { name: "Derslere göz at", exact: true });
  await expect(link).toHaveAttribute("href", `/member/classes?org=${I.org}&center=${I.center}`);
  await expect(page.getByRole("grid", { name: "Geçmiş", exact: true })).toContainText("Geldi");
  await activate(link);
  await expect(page).toHaveURL(`${origin}/member/classes?org=${I.org}&center=${I.center}`);
  expect(state.writes).toHaveLength(0);
});

for (const authorityStatus of [200, 503]) {
  test(`search-only Back hides member reservations until the center is verified again (HTTP ${authorityStatus})`, async ({
    page,
  }) => {
    const state = await mockOwnReservations(page, { projectLinkedReservation: true });
    const listURL = page.url();
    const detailURL = new URL(listURL);
    detailURL.searchParams.set("session", state.reservations[0]!.session_id);
    await page.goto(detailURL.href);

    const privateLesson = page.getByText("Sentetik gelecek ders", { exact: true });
    const pastLesson = page.getByText("Sentetik geçmiş ders", { exact: true });
    await expect(privateLesson).toBeVisible();
    await activate(page.getByRole("link", { name: "Tüm rezervasyonlarım", exact: true }), "Enter");
    await expect(page).toHaveURL(listURL);
    await expect(privateLesson).toBeVisible();
    await expect(pastLesson).toBeVisible();
    const memberNavLabel = page.getByText("Dersler", { exact: true });
    const signOut = page.getByRole("button", { name: "Çıkış yap", exact: true });
    await expect(memberNavLabel).toBeVisible();
    await expect(signOut).toBeVisible();
    const documentLifetime = await page.evaluate(() => performance.timeOrigin);

    let releaseAuthority!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseAuthority = resolve;
    });
    const endpoint = "**/functions/v1/backend-v1/centers_list_v1";
    await page.route(
      endpoint,
      async (route) => {
        await held;
        if (authorityStatus === 200) return route.fallback();
        return route.fulfill({
          status: authorityStatus,
          json: {
            ok: false,
            error: {
              code: "SERVICE_UNAVAILABLE",
              retryable: false,
              trace_id: state.reservations[0]!.id,
            },
          },
        });
      },
      { times: 1 },
    );
    const authorityRead = page.waitForRequest(endpoint);
    const back = page.goBack();
    try {
      await expect(page).toHaveURL(detailURL.href);
      await authorityRead;
      // The destination has the same path and loader dependencies as the list.
      // Give the browser a paint while the native authority read is still held.
      await page.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
      expect(await privateLesson.isVisible()).toBe(false);
      expect(await pastLesson.isVisible()).toBe(false);
    } finally {
      releaseAuthority();
      await back;
    }

    if (authorityStatus === 200) {
      await expect(privateLesson).toBeVisible();
    } else {
      await expect(
        page.getByRole("heading", { name: "Liste yüklenemedi", exact: true }),
      ).toBeVisible();
      await expect(privateLesson).toBeHidden();
      await expect(memberNavLabel).toBeHidden();
      await expect(page.getByRole("link", { name: "Dersler", exact: true })).toHaveCount(0);
      await expect(signOut).toHaveCount(0);
    }
    await expect(pastLesson).toBeHidden();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentLifetime);
    expect(state.writes).toHaveLength(0);
  });
}

test("student cancellation validates reason and rereads the actual cancelled reservation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 600 });
  const state = await mockOwnReservations(page);
  await activate(page.getByRole("button", { name: /^İptal et —/ }));
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeFocused();
  await activate(dialog.getByRole("button", { name: "İptal et", exact: true }));
  await expect(dialog.getByLabel("Gerekçe", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(state.writes).toHaveLength(0);
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Katılamayacağım");
  await activate(dialog.getByRole("button", { name: "İptal et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  await expect(page.getByRole("button", { name: /^İptal et —/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Yeniden oku", exact: true })).toBeFocused();
});
test("Starter student keeps their own cancellable reservation after role plan denial", async ({
  page,
}) => {
  const state = await mockOwnReservations(page, { starter: true });
  await activate(page.getByRole("button", { name: /^İptal et —/ }));
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Katılamayacağım");
  await activate(dialog.getByRole("button", { name: "İptal et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  await expect(page.getByRole("button", { name: /^İptal et —/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Stüdyo", exact: true })).toHaveCount(0);
});
test("student cancellation unknown outcome reads receipt without a second writer", async ({
  page,
}) => {
  const state = await mockOwnReservations(page, { unknown: true });
  await activate(page.getByRole("button", { name: /^İptal et —/ }));
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Katılamayacağım");
  await activate(dialog.getByRole("button", { name: "İptal et", exact: true }));
  await expect(
    dialog.getByText("Sonuç henüz doğrulanamadı. Aynı işlemle devam et.", {
      exact: true,
    }),
  ).toBeVisible();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
});
test("student cancellation ACK recovery repeats only result reads", async ({ page }) => {
  const state = await mockOwnReservations(page, { ackUnread: true });
  await activate(page.getByRole("button", { name: /^İptal et —/ }));
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Gerekçe", { exact: true }).fill("Katılamayacağım");
  await activate(dialog.getByRole("button", { name: "İptal et", exact: true }));
  await expect(
    dialog.getByText("İptal alındı; güncel kayıtlar henüz okunamadı.", { exact: true }),
  ).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog.getByText(saved, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
});
test("a denied own list is unknown until retry and unrelated roles do not grant student scope", async ({
  page,
}) => {
  const state = await mockOwnReservations(page, { denied: true });
  await expect(page.getByText("Yaklaşan rezervasyonlar okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByText("Yaklaşan rezervasyonun yok.", { exact: true })).toHaveCount(0);
  state.setDenied(false);
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect(page.getByText("Sentetik gelecek ders", { exact: true })).toBeVisible();
});
test("nonstudent cannot read personal reservations even with a valid native account", async ({
  page,
}) => {
  const state = await mockOwnReservations(page, { noStudent: true });
  await expect(
    page.getByText("Bu merkezde bağlı öğrencilik kapsamı okunamadı.", { exact: true }),
  ).toBeVisible();
  expect(state.reads.filter((row) => row.operation === "reservation_list_v1")).toHaveLength(0);
});
test("student cancellation action denial leaves the readable reservation intact", async ({
  page,
}) => {
  const state = await mockOwnReservations(page, { cancelDenied: true });
  await activate(page.getByRole("button", { name: /^İptal et —/ }));
  const dialog = page.getByRole("alertdialog");
  await expect(
    dialog.getByText("Bu rezervasyon için iptal yetkisi veya güncel kaynak doğrulanamadı.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "İptal et", exact: true })).toBeDisabled();
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(page.getByText("Sentetik gelecek ders", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("student reservation policy stays unknown when discovery refers to another reservation version", async ({
  page,
}) => {
  await mockOwnReservations(page, { staleLesson: true });
  await expect(page.getByText("Sentetik gelecek ders", { exact: true })).toBeVisible();
  await expect(page.getByText(/Bu rezervasyonun iptal koşulları okunamadı/)).toBeVisible();
  await expect(page.getByText("Sınırdan önce: hak iade edilir", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Sınırdan önce: hak tüketilir", { exact: true })).toHaveCount(0);
});
