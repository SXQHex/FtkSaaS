import { activate } from "./device-input.js";
import type { Page } from "@playwright/test";
import { test, expect } from "./test.js";
import { openWorkspaceNavigation, origin } from "./auth-fixture.js";
import { mockLeads } from "./leads-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

async function returnToStaleCrm(page: Page) {
  const staleAt = await page.evaluate(() => Date.now() + 31_000);
  await page.clock.setFixedTime(new Date(staleAt));
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
}

test("M06: warm Back keeps the CRM hidden until the native center read settles", async ({
  page,
}) => {
  const state = await mockLeads(page, { nativeLogin: true });
  await activate(page.getByRole("tab", { name: "Liste", exact: true }));
  const privateRow = page.getByRole("button", { name: "Aday A", exact: true });
  await expect(privateRow).toBeVisible();
  const privateScreen = page.getByRole("tab", { name: "Liste", exact: true });

  await openWorkspaceNavigation(page);
  await activate(page.locator('[data-slot="sidebar-footer"]').getByRole("button"));
  await activate(page.getByRole("menuitem", { name: "Hesabım", exact: true }));
  await expect(page.getByRole("dialog", { name: "Ana menü", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let verificationReads = 0;
  await page.route("**/functions/v1/backend-v1/centers_list_v1", async (route) => {
    verificationReads++;
    await held;
    return route.fulfill({
      json: {
        ok: true,
        data: { items: [], next_cursor: null, as_of: "2026-11-23T00:00:00Z" },
        trace_id: I.role,
      },
    });
  });
  await page.goBack();
  try {
    await expect.poll(() => verificationReads).toBeGreaterThan(0);
    await page.evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    await expect(privateScreen).toBeHidden();
  } finally {
    release();
  }
  await expect(page).toHaveURL(/\/leads$/);
  await expect(privateRow).toBeHidden();
  await expect(page).not.toHaveURL(/\/login$/);
  expect(state.writes).toHaveLength(0);
});

test("M06: revoked center access clears live CRM, history and deep-link permissions", async ({
  page,
}) => {
  const state = await mockLeads(page, { nativeLogin: true });
  await activate(page.getByRole("tab", { name: "Liste", exact: true }));
  const privateRow = page.getByRole("button", { name: "Aday A", exact: true });
  await expect(privateRow).toBeVisible();

  let revoked = false;
  let verificationReads = 0;
  await page.route("**/functions/v1/backend-v1/centers_list_v1", (route) => {
    if (!revoked) return route.fallback();
    verificationReads++;
    return route.fulfill({
      json: {
        ok: true,
        data: { items: [], next_cursor: null, as_of: "2026-11-23T00:00:00Z" },
        trace_id: I.role,
      },
    });
  });

  await page.route("**/functions/v1/backend-v1/settings_catalog_get_v1", (route) => {
    const request = route.request().postDataJSON();
    if (!revoked || request.scope !== "organization") return route.fallback();
    expect(request.org_id).toBe(I.org);
    return route.fulfill({
      status: 403,
      json: {
        ok: false,
        error: { code: "FORBIDDEN", retryable: false, trace_id: I.role },
      },
    });
  });

  // Returning to the current tab revalidates the stale, previously authorized projection.
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  revoked = true;
  state.setDenied(true);
  await returnToStaleCrm(page);
  await expect.poll(() => verificationReads).toBeGreaterThan(0);
  await expect(privateRow).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  const add = page.getByRole("button", { name: "Aday ekle", exact: true });
  if (await add.count()) await expect(add).toBeDisabled();
  await expect(page).not.toHaveURL(/\/login$/);
  expect(state.writes).toHaveLength(0);

  // A React Router history transition must revalidate native authority before
  // any cached manager content can return.
  await openWorkspaceNavigation(page);
  await activate(page.locator('[data-slot="sidebar-footer"]').getByRole("button"));
  await activate(page.getByRole("menuitem", { name: "Hesabım", exact: true }));
  await expect(page.getByRole("dialog", { name: "Ana menü", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/account/);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  const scopeRequired = page.getByText("Devam etmek için organizasyon ve merkez seç.", {
    exact: true,
  });
  const revokedCenterResponse = () =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/functions/v1/backend-v1/centers_list_v1") &&
        response.request().method() === "POST" &&
        response.ok(),
    );
  const [historyRead] = await Promise.all([revokedCenterResponse(), page.goBack()]);
  expect(await historyRead.json()).toMatchObject({ ok: true, data: { items: [] } });
  await expect(scopeRequired).toBeVisible();
  await expect(privateRow).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/login$/);
  expect(state.writes).toHaveLength(0);

  // A hard deep-link load must also honor the same inaccessible center.
  const [directRead] = await Promise.all([
    revokedCenterResponse(),
    page.goto(`${origin}/o/${I.org}/c/${I.center}/leads`),
  ]);
  expect(await directRead.json()).toMatchObject({ ok: true, data: { items: [] } });
  await expect(scopeRequired).toBeVisible();
  await expect(privateRow).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/login$/);
  expect(state.writes).toHaveLength(0);
});

test("M06: an independent CRM FORBIDDEN is not a global logout or old-session cache purge", async ({
  page,
}) => {
  const state = await mockLeads(page, { nativeLogin: true });
  await activate(page.getByRole("tab", { name: "Liste", exact: true }));
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();

  state.setDenied(true);
  const [deniedRead] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/functions/v1/backend-v1/leads_list_v1") &&
        response.status() === 403,
    ),
    returnToStaleCrm(page),
  ]);
  expect(await deniedRead.json()).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  await expect(page.getByText("Aday kaydı okunamadı.", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/leads`);
  await expect(page.getByRole("button", { name: "Aday ekle", exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);

  state.setDenied(false);
  await activate(page.getByRole("button", { name: "Yeniden dene", exact: true }));
  await expect(page.getByRole("button", { name: "Aday A", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
