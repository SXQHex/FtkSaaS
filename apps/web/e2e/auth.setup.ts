import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, firefox, webkit } from "@playwright/test";
import { activeBrowserProfile } from "../scripts/playwright-device.js";
import { mockNative, origin } from "./auth-fixture.js";
import { answerOpeningReads } from "./opening-reads.js";

// Each independent Playwright invocation/shard creates exactly one synthetic
// password session. Each consuming test still has its own browser context and
// fresh native mocks; real authentication/security tests start empty.
export default async function authSetup() {
  const { engine, device } = activeBrowserProfile();
  const root = fileURLToPath(new URL("../.tmp/", import.meta.url));
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "auth-state-"));
  const path = join(directory, "session.json");
  const browser = await { chromium, firefox, webkit }[engine].launch();
  try {
    const context = await browser.newContext({
      ...device,
      locale: "tr-TR",
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    await answerOpeningReads(page);
    // Only the synthetic, run-scoped fixture exceeds the 65-minute CI job budget.
    const native = await mockNative(page, false, { app: origin, auth: origin }, 4 * 60 * 60);
    await page.goto(`${origin}/login`);
    await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
    await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
    const submit = page.getByRole("button", { name: "Giriş yap", exact: true });
    if (device.hasTouch) await submit.tap();
    else await submit.click();
    await expect(page).toHaveURL(`${origin}/account`);
    await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
    expect(native.exchange).toBe(1);
    const state = await context.storageState({ path });
    const saved = state.origins
      .find((entry) => entry.origin === origin)
      ?.localStorage.find((entry) => entry.name === "sb-127-auth-token");
    expect(saved).toBeDefined();
    const session = JSON.parse(saved!.value) as { expires_at: number };
    expect(session.expires_at - Math.floor(Date.now() / 1000)).toBeGreaterThan(65 * 60);
    chmodSync(path, 0o600);
    process.env.FTK_AUTH_STORAGE_STATE = path;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  } finally {
    await browser.close();
  }
  return () => rmSync(directory, { recursive: true, force: true });
}
