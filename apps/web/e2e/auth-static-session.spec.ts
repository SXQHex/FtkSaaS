import { test, expect } from "./test.js";
import { mockNative, origin } from "./auth-fixture.js";
import { activeBrowserProfile } from "../scripts/playwright-device.js";

test("static authenticated route restores the run session without a login exchange on the configured device", async ({
  page,
}, testInfo) => {
  const native = await mockNative(page);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await native.seedSession(`${origin}/account`);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  expect(native.exchange).toBe(0);
  expect(requests).not.toContain("/login");
  expect(requests.some((path) => path.startsWith("/assets/"))).toBe(true);
  expect(requests.some((path) => path.startsWith("/@vite/") || path.startsWith("/src/"))).toBe(
    false,
  );
  const { project, device, engine } = activeBrowserProfile();
  if (project === "mobile-webkit") {
    expect(device.deviceScaleFactor).toBe(3);
    expect(device.isMobile).toBe(true);
  }
  if (project === "mobile-chromium") {
    expect(device.deviceScaleFactor).toBe(2.625);
    expect(device.isMobile).toBe(true);
  }
  expect(testInfo.project.use.isMobile).toBe(device.isMobile);
  expect(testInfo.project.use.hasTouch).toBe(device.hasTouch);
  expect(await page.evaluate<number>("window.devicePixelRatio")).toBe(device.deviceScaleFactor);
  // Desktop-hosted WebKit can inject native taps but does not report mobile
  // maxTouchPoints. Chromium supports the browser property as well.
  if (engine === "chromium")
    expect(await page.evaluate<boolean>("navigator.maxTouchPoints > 0")).toBe(device.hasTouch);
  const sessions = page.getByRole("tab", { name: "Oturumlar", exact: true });
  if (device.hasTouch) await sessions.tap();
  else await sessions.press("Enter");
  await expect(sessions).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Oturumlar", exact: true })).toBeVisible();
  expect(native.exchange).toBe(0);
});
