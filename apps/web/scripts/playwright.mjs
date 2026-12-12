import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// Set paths before loading Playwright: its browser registry reads the environment on import.
const root = fileURLToPath(new URL("../", import.meta.url));
const tmp = fileURLToPath(new URL("../.tmp/", import.meta.url));
mkdirSync(tmp, { recursive: true });
const args = process.argv.slice(2);
// CI restores the producer's exact test artifacts; local execution builds them
// once for this invocation. List/discovery and external hosted tests do not build.
if (
  args[0] === "test" &&
  !args.includes("--list") &&
  !args.some((arg) => arg.includes("playwright.external.config")) &&
  process.env.GITHUB_ACTIONS !== "true"
) {
  const build = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./build-e2e.mjs", import.meta.url))],
    { cwd: root, stdio: "inherit" },
  );
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
}
const result = spawnSync(
  process.execPath,
  [
    fileURLToPath(new URL("../node_modules/@playwright/test/cli.js", import.meta.url)),
    ...process.argv.slice(2),
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      TMPDIR: tmp,
      TMP: tmp,
      TEMP: tmp,
      PLAYWRIGHT_BROWSERS_PATH:
        process.env.PLAYWRIGHT_BROWSERS_PATH ??
        fileURLToPath(new URL("../.playwright-browsers/", import.meta.url)),
    },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
