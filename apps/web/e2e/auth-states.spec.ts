import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import { mockNative, openWorkspaceNavigation, origin } from "./auth-fixture.js";
import { mockStudio, selfScope, studioIds as I } from "./studio-fixture.js";
import { mockOwnReservations } from "./member-reservations-fixture.js";
import { mockSessionDetail } from "./session-detail-fixture.js";
import { scanAccessibility } from "./accessibility.js";
async function signIn(page: Page) {
  await page.goto(`${origin}/login`);
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  // A fixture without a studio signs in to the account page itself.
  await expect(page).toHaveURL(/\/(overview|account)$/);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
}

test("a missing center page keeps the verified management shell and returns to its overview", async ({
  page,
}) => {
  await mockStudio(page);
  await signIn(page);
  const scopePath = `/o/${I.org}/c/${I.center}`;
  await page.goto(`${origin}${scopePath}/eksik-sayfa`);
  const content = page.getByRole("main");
  const title = page.getByRole("heading", { name: "Sayfa", exact: true });
  await expect(title).toBeFocused();
  const placeholder = content.locator("section").filter({ has: title });
  await expect(
    placeholder.getByText("Bu sayfa sonraki turda tasarlanacak.", { exact: true }),
  ).toBeVisible();
  await expect(placeholder.getByRole("link")).toHaveCount(1);
  const toolbar = await page.locator(".workspace-topbar").elementHandle();
  const back = content.getByRole("link", { name: "Genel bakışa dön", exact: true });
  await expect(back).toHaveAttribute("href", `${scopePath}/overview`);
  await activate(back);
  await expect(page).toHaveURL(`${origin}${scopePath}/overview`);
  await expect(
    content.getByRole("heading", { name: "Bugünün programı", exact: true }),
  ).toBeVisible();
  expect(
    await toolbar.evaluate(
      (node) => node === node.ownerDocument.querySelector(".workspace-topbar"),
    ),
  ).toBe(true);
  await page.goBack();
  await expect(title).toBeFocused();
});

test("a missing page in an unverified center exposes only the account exit", async ({ page }) => {
  await mockStudio(page);
  await signIn(page);
  const missingCenter = "019a7b00-0000-7000-8000-000000000999";
  await page.goto(`${origin}/o/${I.org}/c/${missingCenter}/eksik-sayfa`);
  await expect(
    page.getByRole("heading", { name: "Bu sayfaya erişimin yok", exact: true }),
  ).toBeFocused();
  await expect(page.getByRole("link", { name: "Genel bakışa dön", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Hesabıma dön", exact: true })).toHaveAttribute(
    "href",
    "/account",
  );
  await expect(page.locator(".workspace-topbar")).toHaveCount(0);
});

test("a missing instructor page keeps the instructor shell and its scoped return", async ({
  page,
}) => {
  const now = new Date("2026-11-18T09:00:00Z");
  await page.clock.setFixedTime(now);
  await mockSessionDetail(page, { existing: true, instructor: true, now });
  const scope = `?org=${I.org}&center=${I.center}`;
  await page.goto(`${origin}/instructor/eksik-sayfa${scope}`);
  await expect(page.getByRole("heading", { name: "Sayfa bulunamadı", exact: true })).toBeFocused();
  await expect(page.locator(".workspace-topbar")).toBeVisible();
  const back = page.getByRole("main").getByRole("link", { name: "Bugünkü derslerime dön" });
  await expect(back).toHaveAttribute("href", `/instructor/today${scope}`);
  await activate(back);
  await expect(page).toHaveURL(`${origin}/instructor/today${scope}`);
  await expect(page.getByRole("heading", { name: "Bugün", exact: true })).toBeVisible();
});

test("a missing member page retains the verified scope and returns to member classes", async ({
  page,
}) => {
  await mockOwnReservations(page);
  const scope = `?org=${I.org}&center=${I.center}`;
  await page.goto(`${origin}/member/eksik-sayfa`);
  await expect(page).toHaveURL(`${origin}/member/eksik-sayfa${scope}`);
  await expect(page.getByRole("heading", { name: "Sayfa bulunamadı", exact: true })).toBeFocused();
  const navigation = page.getByRole("navigation", { name: "Üye menüsü", exact: true });
  await expect(navigation).toBeVisible();
  await expect(navigation.locator('[aria-current="page"]')).toHaveCount(0);
  const back = page.getByRole("main").getByRole("link", { name: "Derslere dön", exact: true });
  await expect(back).toHaveAttribute("href", `/member/classes${scope}`);
  await activate(back);
  await expect(page).toHaveURL(`${origin}/member/classes${scope}`);
});

test("states shows the verified active member limit in the people panel", async ({ page }) => {
  await mockStudio(page);
  await signIn(page);
  let activeMembers = 17;
  await page.route("**/functions/v1/backend-v1/subscription_get_v1", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ org_id: I.org });
    return route.fulfill({
      json: {
        ok: true,
        data: {
          state: "active",
          plan: "pro",
          period_start: "2026-11-18T00:00:00Z",
          period_end: "2099-01-01T00:00:00Z",
          grace_until: null,
          cancel_at_period_end: false,
          pending_change: null,
          limits: {
            entries: [
              { key: "centers", value: 3 },
              { key: "active_students", value: 18 },
            ],
          },
          usage: {
            entries: [
              { key: "centers", value: 3 },
              { key: "active_students", value: activeMembers },
            ],
          },
        },
        trace_id: I.role,
      },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const content = page.getByRole("main");
  const limit = content.getByRole("heading", { name: "Aktif üye limiti doldu", exact: true });
  await expect(content.getByRole("status").filter({ hasText: "17 / 18 aktif" })).toBeVisible();
  await expect(limit).toHaveCount(0);
  activeMembers = 18;
  await page.reload();
  await expect(limit).toBeVisible();
  await expect(
    content.getByText("Pro planında 18 aktif üye var, şu an 18 / 18.", { exact: true }),
  ).toBeVisible();
  await expect(content.getByRole("status").filter({ hasText: "18 / 18 aktif" })).toBeVisible();
  await expect(page.locator(".workspace-topbar")).toBeVisible();
});

test("states Help opens all twelve shared views in the application", async ({ page }) => {
  await mockStudio(page);
  await signIn(page);
  await page.goto(`${origin}/help`);
  const main = page.getByRole("main");
  await activate(main.getByRole("link", { name: "Durum ekranları", exact: true }));
  await expect(page).toHaveURL(`${origin}/help?view=states`);
  await expect(main.getByRole("heading", { name: "Durum ekranları", exact: true })).toBeFocused();
  await expect(main.locator("[data-state-example]")).toHaveCount(12);
  await expect(main.getByRole("button", { name: /demo|çift gönderim|üzerine yaz/i })).toHaveCount(
    0,
  );
  await expect(main).not.toContainText("OP-7F3A-21");
  expect((await scanAccessibility(page, "production-state-guide")).violations).toEqual([]);
  await page.reload();
  await expect(main.locator("[data-state-example]")).toHaveCount(12);
  await activate(main.getByRole("link", { name: "Yardım’a dön", exact: true }));
  await expect(main.getByRole("heading", { name: "Yardım", exact: true })).toBeVisible();
});

test("states a typed limit offers scoped recovery and an informational upgrade dialog", async ({
  page,
}) => {
  const studio = await mockStudio(page);
  await signIn(page);
  const scope = `/o/${I.org}/c/${I.center}`;
  let key: "active_students" | "instructors" | "rooms" = "active_students";
  await page.route("**/functions/v1/backend-v1/people_list_v1", (route) => {
    if (!route.request().postDataJSON().include_member_rights_display) return route.fallback();
    return route.fulfill({
      status: 409,
      json: {
        ok: false,
        error: {
          code: "PLAN_LIMIT_REACHED",
          retryable: false,
          trace_id: I.role,
          plan_limit: { key, unit: "count", usage: 2, threshold: 2 },
        },
      },
    });
  });
  await page.goto(`${origin}${scope}/people`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Aktif üye limiti doldu" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Üyelere git", exact: true })).toHaveAttribute(
    "href",
    `${scope}/people`,
  );
  const upgrade = main.getByRole("button", { name: "Planı yükselt", exact: true });
  await activate(upgrade);
  const dialog = page.getByRole("dialog", { name: "Planı yükselt" });
  await expect(dialog).toBeVisible();
  expect((await scanAccessibility(page, "plan-upgrade-placeholder")).violations).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(studio.writes).toEqual([]);

  key = "instructors";
  await page.reload();
  const instructors = main.getByRole("link", { name: "Eğitmenlere git", exact: true });
  await expect(instructors).toHaveAttribute("href", `${scope}/instructors`);
  await activate(instructors);
  await expect(main.getByRole("tab", { name: "Eğitmenler", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  key = "rooms";
  await page.goto(`${origin}${scope}/people`);
  const resources = main.getByRole("link", { name: "Ders ve salonlara git", exact: true });
  await expect(resources).toHaveAttribute("href", `${scope}/rooms`);
  await activate(resources);
  await expect(main.getByRole("tab", { name: "Dersler ve salonlar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("people loading becomes the initial empty state only after the first read", async ({
  page,
}) => {
  const studio = await mockStudio(page);
  await signIn(page);
  let release!: () => void;
  const firstRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queries: (string | undefined)[] = [];
  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    const request = route.request().postDataJSON();
    if (!request.include_member_rights_display) return route.fallback();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center });
    queries.push(request.query);
    await firstRead;
    return route.fulfill({
      json: {
        ok: true,
        data: { items: [], next_cursor: null, as_of: "2026-11-16T12:00:00Z" },
        trace_id: I.role,
      },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`, { waitUntil: "domcontentloaded" });
  const empty = page.getByRole("heading", { name: "Henüz üye yok", exact: true });
  const filtered = page.getByRole("heading", { name: "Bu filtreye uyan kayıt yok", exact: true });
  try {
    await expect(page.getByRole("progressbar", { name: "Üyeler yükleniyor…" })).toBeVisible();
    await expect(empty).toHaveCount(0);
  } finally {
    release();
  }
  await expect(empty).toBeVisible();
  await expect(filtered).toHaveCount(0);
  const documentScan = await scanAccessibility(page, "people-first-empty");
  expect(documentScan.violations).toEqual([]);
  await expect(page.getByRole("button", { name: "Üye davet et", exact: true })).toHaveCount(1);
  await activate(
    page
      .getByRole("grid", { name: "Üyeler", exact: true })
      .getByRole("button", { name: "Üye davet et" }),
  );
  await expect(page.getByRole("dialog", { name: "Üye davet et", exact: true })).toBeVisible();
  const invite = page.getByRole("dialog", { name: "Üye davet et", exact: true });
  const inviteScan = await scanAccessibility(page, "people-empty-invite", {
    selector: '[data-slot="sheet"]',
    documentScan,
  });
  expect(inviteScan.violations).toEqual([]);
  await activate(invite.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(invite).toHaveCount(0);
  expect(queries).toEqual([undefined]);
  expect(studio.writes).toEqual([]);
});

test("people no-results clears the filter and returns to the loaded directory", async ({
  page,
}) => {
  const studio = await mockStudio(page);
  await signIn(page);
  const queries: (string | undefined)[] = [];
  await page.route("**/functions/v1/backend-v1/people_list_v1", (route) => {
    const request = route.request().postDataJSON();
    if (!request.include_member_rights_display) return route.fallback();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center });
    queries.push(request.query);
    if (request.query !== "Eşleşme yok") return route.fallback();
    return route.fulfill({
      json: {
        ok: true,
        data: { items: [], next_cursor: null, as_of: "2026-11-16T12:00:00Z" },
        trace_id: I.role,
      },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const row = page.getByRole("row", { name: /Örnek Eğitmen/ });
  await expect(row).toBeVisible();
  const search = page.getByRole("textbox", { name: "Üye ara", exact: true });
  await search.fill("Eşleşme yok");
  await expect(
    page.getByRole("heading", { name: "Bu filtreye uyan kayıt yok", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Henüz üye yok", exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Filtreleri temizle", exact: true }));
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(row).toBeVisible();
  expect(queries).toEqual([undefined, "Eşleşme yok"]);
  expect(studio.writes).toEqual([]);
});

test("people read failure shows a retry icon and retries only the current filter", async ({
  page,
}) => {
  const studio = await mockStudio(page);
  await signIn(page);
  const queries: (string | undefined)[] = [];
  let unavailable = true;
  await page.route("**/functions/v1/backend-v1/people_list_v1", (route) => {
    const request = route.request().postDataJSON();
    if (!request.include_member_rights_display) return route.fallback();
    queries.push(request.query);
    if (request.query !== "Örnek" || !unavailable) return route.fallback();
    return route.fulfill({
      status: 503,
      json: { ok: false, error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.role } },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const search = page.getByRole("textbox", { name: "Üye ara", exact: true });
  await expect(page.getByRole("row", { name: /Örnek Eğitmen/ })).toBeVisible();
  await search.fill("Örnek");
  const error = page.getByRole("alert").filter({ hasText: "Okunamadı" });
  await expect(error).toBeVisible();
  expect((await scanAccessibility(page, "people-read-error")).violations).toEqual([]);
  unavailable = false;
  // One automatic repeat precedes the message; the icon asks once more.
  expect(queries).toEqual([undefined, "Örnek", "Örnek"]);
  await activate(page.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Örnek");
  await expect(error).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Örnek Eğitmen/ })).toBeVisible();
  expect(queries).toEqual([undefined, "Örnek", "Örnek", "Örnek"]);
  expect(studio.writes).toEqual([]);
});

for (const [code, title] of [
  ["FORBIDDEN", "Bu sayfaya erişimin yok"],
  ["NOT_FOUND", "Sayfa bulunamadı"],
  ["PLAN_FEATURE_UNAVAILABLE", "Bu özellik mevcut planında yok"],
  ["PLAN_LIMIT_REACHED", "Plan sınırına ulaşıldı"],
] as const)
  test(`states native ${code} route failure retains its actual meaning and safe exits`, async ({
    page,
  }) => {
    await mockNative(page);
    await signIn(page);
    await page.route("**/functions/v1/backend-v1/account_get_v1", (route) =>
      route.fulfill({
        status: code === "NOT_FOUND" ? 404 : 403,
        json: { ok: false, error: { code, retryable: false, trace_id: I.role } },
      }),
    );
    await page.goto(`${origin}/help`);
    const heading = page.getByRole("heading", { name: title, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page.getByRole("link", { name: "Hesabıma dön", exact: true })).toHaveAttribute(
      "href",
      "/account",
    );
    await expect(page.getByRole("link", { name: "Yardım", exact: true })).toHaveAttribute(
      "href",
      "/help",
    );
    await expect(page.getByRole("button", { name: "Tekrar dene", exact: true })).toHaveCount(0);
    await expect(page.getByText("Henüz kayıt yok", { exact: true })).toHaveCount(0);
    await expect(page.locator("main")).toContainText(I.role);
  });

for (const [plan_limit, title, description] of [
  [
    { key: "rooms", unit: "count", usage: 2, threshold: 2 },
    "Salon limiti doldu",
    "Kullanım 2 / 2.",
  ],
  [
    { key: "freeze_days", unit: "days", usage: 8, threshold: 7 },
    "Dondurma süresi sınırı aşıldı",
    "Kullanım 8 gün / 7 gün.",
  ],
  [{ key: "retained_resources" }, "Tutulacak kaynaklar seçilmeli", undefined],
] as const)
  test(`states XREQ-086 names the rejecting ${plan_limit.key} rule`, async ({ page }) => {
    await mockNative(page);
    await signIn(page);
    const unexpectedReads: string[] = [];
    await page.route("**/functions/v1/backend-v1/subscription_get_v1", (route) => {
      unexpectedReads.push(route.request().url());
      return route.abort();
    });
    await page.route("**/functions/v1/backend-v1/account_get_v1", (route) =>
      route.fulfill({
        status: 409,
        json: {
          ok: false,
          error: { code: "PLAN_LIMIT_REACHED", retryable: false, trace_id: I.role, plan_limit },
        },
      }),
    );
    await page.goto(`${origin}/help`);
    const main = page.getByRole("main");
    const heading = main.getByRole("heading", { name: title, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    if (description) await expect(main.getByText(description, { exact: true })).toBeVisible();
    else await expect(main.getByText(/^Kullanım|^Sınır/)).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Tekrar dene", exact: true })).toHaveCount(0);
    expect(unexpectedReads).toEqual([]);
  });

test("states route transport retry only rereads the failed loader and recovers the actual page", async ({
  page,
}) => {
  await mockNative(page);
  await signIn(page);
  let attempts = 0;
  let transportUnavailable = true;
  await page.route("**/functions/v1/backend-v1/account_get_v1", async (route) => {
    attempts++;
    if (transportUnavailable) return route.abort("failed");
    await route.fallback();
  });
  await page.goto(`${origin}/help`);
  await expect(page.getByRole("heading", { name: "Liste yüklenemedi", exact: true })).toBeVisible();
  const retry = page.getByRole("button", { name: "Tekrar dene", exact: true });
  await retry.focus();
  transportUnavailable = false;
  await activate(retry, "Enter");
  await expect(page.getByRole("heading", { name: "Yardım", exact: true })).toBeFocused();
  expect(attempts).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("button", { name: "Adresi kopyala", exact: true })).toBeEnabled();
});
test("states native version conflict provides reread and never a force-overwrite action", async ({
  page,
}) => {
  await mockNative(page);
  await signIn(page);
  let conflict = true;
  await page.route("**/functions/v1/backend-v1/account_get_v1", async (route) => {
    if (conflict)
      return route.fulfill({
        status: 409,
        json: {
          ok: false,
          error: { code: "VERSION_CONFLICT", retryable: false, trace_id: I.role },
        },
      });
    await route.fallback();
  });
  await page.goto(`${origin}/help`);
  await expect(
    page.getByRole("heading", { name: "Kayıt başka biri tarafından değiştirildi", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /üzerine yaz/i })).toHaveCount(0);
  conflict = false;
  const reload = page.getByRole("button", { name: "Güncel kaydı yükle", exact: true });
  await activate(reload, "Enter");
  await expect(page.getByRole("heading", { name: "Yardım", exact: true })).toBeFocused();
});
test("states offline notice follows the browser signal without losing the mounted page or replaying a writer", async ({
  page,
  context,
}) => {
  await mockNative(page);
  await signIn(page);
  await page.goto(`${origin}/help`);
  await expect(page.getByRole("heading", { name: "Yardım", exact: true })).toBeVisible();
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/backend-v1\/.*(?:_apply_|_record_|_save_|_publish_|_update_)/.test(request.url()))
      writes.push(request.url());
  });
  await context.setOffline(true);
  await expect(page.getByRole("alert").filter({ hasText: "Bağlantı yok" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Adresi kopyala", exact: true })).toBeEnabled();
  await expect(page.locator("[data-slot=accordion-trigger]")).toHaveCount(27);
  await context.setOffline(false);
  await expect(page.getByRole("alert").filter({ hasText: "Bağlantı yok" })).toHaveCount(0);
  expect(writes).toEqual([]);
});
test("states closed organization banner uses the native access mode without assuming a quota or disabling maintenance actions", async ({
  page,
}) => {
  await mockStudio(page);
  await signIn(page);
  await page.route("**/functions/v1/backend-v1/organizations_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          items: [
            {
              id: I.org,
              name: "Sentetik merkez sahibi",
              state: "active",
              access_mode: "closed",
              version: 1,
              self_context: { person_id: I.self, subscriber_number: null, centers: [] },
              self_management_scope: selfScope("owner").self_management_scope,
              self_center_permissions: null,
            },
          ],
          next_cursor: null,
          as_of: "2026-11-17T00:00:00Z",
        },
        trace_id: I.role,
      },
    }),
  );
  await page.goto(`${origin}/help`);
  await expect(page.getByRole("status").filter({ hasText: "Panel salt okunur" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Adresi kopyala", exact: true })).toBeEnabled();
  await expect(page.locator("main")).not.toContainText("100 / 100");
});

test("states SPA navigation shares account cache while direct URL reload rechecks auth", async ({
  page,
}) => {
  const calls = await mockNative(page);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Profil", exact: true })).toBeVisible();
  const before = calls.account;
  const toolbar = await page.locator(".workspace-topbar").elementHandle();
  await page.evaluate("globalThis.__spaMarker = true");
  await openWorkspaceNavigation(page);
  const helpNavigation = page.getByRole("navigation", { name: "Yardım", exact: true });
  await activate(helpNavigation.getByRole("link", { name: "Yardım", exact: true }));
  await expect(page).toHaveURL(`${origin}/help`);
  await expect(page.getByRole("heading", { name: "Yardım", exact: true })).toBeVisible();
  expect(
    await toolbar.evaluate(
      (node) => node === node.ownerDocument.querySelector(".workspace-topbar"),
    ),
  ).toBe(true);
  const spaMarker = await page.evaluate("globalThis.__spaMarker");
  expect(spaMarker).toBe(true);
  // The first non-platform route derives its ordinary view from the platform account
  // verified moments ago, and the workspace reuses it: no further account_get_v1 call.
  expect(calls.account - before).toBe(0);
  const afterNavigation = calls.account;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Yardım", exact: true })).toBeVisible();
  expect(calls.account).toBeGreaterThan(afterNavigation);
});
