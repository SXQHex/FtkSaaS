import { activate } from "./device-input.js";
import { expect, test } from "./test.js";
import { scanAccessibility } from "./accessibility.js";

test.beforeEach(async ({ context }) => {
  // This foundation needs only the local Vite server; fail any external HTTP request.
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["http://127.0.0.1:4173", "http://127.0.0.1:4174"].includes(url.origin)) {
      await route.continue();
    } else {
      await route.abort("blockedbyclient");
      throw new Error(`Unexpected external request: ${url.origin}`);
    }
  });
});

test("opens the real sign-in at the default route", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Hesabına giriş yap", exact: true }),
  ).toBeVisible();
});

test("opens the opt-in Turkish development example with fresh state", async ({ page }) => {
  await page.goto("http://127.0.0.1:4174/?__home_example");
  await expect(page.locator("html")).toHaveAttribute("lang", "tr");
  await expect(page.getByRole("heading", { name: "FtkSaaS", exact: true })).toBeVisible();
  await expect(
    page.getByText("Vite + React + TanStack Router + React Aria", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Test Et", exact: true })).toBeEnabled();
  await expect(page.getByRole("status")).toHaveText("Tıklama sayısı: 0");
});

test("supports React Aria pointer and keyboard presses", async ({ page }) => {
  await page.goto("http://127.0.0.1:4174/?__home_example");
  const button = page.getByRole("button", { name: "Test Et", exact: true });
  const status = page.getByRole("status");
  await expect(status).toHaveText("Tıklama sayısı: 0");
  await activate(button);
  await expect(status).toHaveText("Tıklama sayısı: 1");
  await button.focus();
  await expect(button).toBeFocused();
  await activate(button, "Enter");
  await expect(status).toHaveText("Tıklama sayısı: 2");
  await activate(button, "Space");
  await expect(status).toHaveText("Tıklama sayısı: 3");
  await page.reload();
  await expect(status).toHaveText("Tıklama sayısı: 0");
});

test("has no automatically detectable accessibility violations in the home example", async ({
  page,
}) => {
  await page.goto("http://127.0.0.1:4174/?__home_example");
  await expect(page.getByRole("heading", { name: "FtkSaaS", exact: true })).toBeVisible();
  const results = await scanAccessibility(page);
  expect(results.violations).toEqual([]);
});
