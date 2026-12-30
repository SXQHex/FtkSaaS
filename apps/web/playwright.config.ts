import { defineConfig } from "@playwright/test";
import { activeBrowserProfile } from "./scripts/playwright-device.js";

const baseURL = "http://127.0.0.1:4173";
const { project, device } = activeBrowserProfile();

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/auth.setup.ts",
  fullyParallel: Boolean(process.env.CI),
  forbidOnly: true,
  retries: 0,
  // iPhone 15 needs a dedicated worker per shard; other CI profiles use two.
  workers: process.env.GITHUB_ACTIONS === "true" && project !== "mobile-webkit" ? 2 : 1,
  outputDir: "./test-results",
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["json", { outputFile: "test-reports/playwright.json" }],
    ["junit", { outputFile: "test-reports/playwright.xml" }],
  ],
  use: {
    baseURL,
    locale: "tr-TR",
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: project,
      testIgnore: "**/auth-*.spec.ts",
      use: device,
    },
    {
      name: `auth-${project}`,
      testMatch: "**/auth-*.spec.ts",
      use: { ...device, baseURL: "http://127.0.0.1:4175" },
    },
  ],
  webServer: [
    {
      command:
        "pnpm exec vite preview --bypass-lock --host 127.0.0.1 --port 4175 --strictPort --mode e2e --outDir .tmp/e2e-build/auth",
      url: "http://127.0.0.1:4175",
      reuseExistingServer: false,
    },
    {
      command:
        "pnpm exec vite preview --bypass-lock --host 127.0.0.1 --port 4173 --strictPort --mode e2e --outDir .tmp/e2e-build/public",
      url: baseURL,
      reuseExistingServer: false,
    },
    ...(process.env.FTK_E2E_DEV_SERVER !== "false"
      ? [
          {
            command: "pnpm dev --host 127.0.0.1 --port 4174 --strictPort --mode development",
            url: "http://127.0.0.1:4174",
            reuseExistingServer: false,
            env: {
              FTK_VITE_CACHE_DIR: "node_modules/.vite-e2e-devtools",
              VITE_SUPABASE_URL: "",
              VITE_SUPABASE_PUBLISHABLE_KEY: "",
            },
          },
        ]
      : []),
  ],
});
