import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { frontendLocale, mergeLocale } from "../src/i18n/locale.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const local = resolve(root, "src/locales/tr/common.json");
const shared = resolve(root, "../../packages/i18n/locales/tr/common.json");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
const require = createRequire(import.meta.url);
const manifest = require.resolve("i18next-cli/package.json");
const cli = resolve(dirname(manifest), read(manifest).bin["i18next-cli"]);
const [command, ...args] = process.argv.slice(2);
if (!["extract", "types", "check", "status", "lint", "instrument"].includes(command))
  throw Error("Usage: node scripts/i18n.mjs extract|types|check|status|lint|instrument");
if (command === "extract" && args.some((arg) => arg !== "--dry-run"))
  throw Error("Extraction supports only --dry-run; normal extraction writes frontend keys back.");

mkdirSync(join(root, ".tmp"), { recursive: true });
const workspace = mkdtempSync(join(root, ".tmp", "i18n-"));
const combined = join(workspace, "tr", "common.json");
function run(...argv) {
  const result = spawnSync(process.execPath, [cli, ...argv], {
    cwd: root,
    env: { ...process.env, FTK_I18N_WORKSPACE: workspace },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error("I18NEXT_CLI_FAILED: " + argv.join(" "));
}

try {
  const frontend = read(local);
  const common = read(shared);
  mkdirSync(dirname(combined), { recursive: true });
  write(combined, mergeLocale(frontend, common));
  if (command === "check") {
    run("extract", "--dry-run");
    run("types", "--ci");
    run("status", "tr");
    run("lint");
  } else {
    run(command, ...args);
    if (command === "extract" && !args.includes("--dry-run")) {
      if (
        readdirSync(workspace).join() !== "tr" ||
        readdirSync(dirname(combined)).join() !== "common.json"
      )
        throw Error("UNEXPECTED_I18N_NAMESPACE");
      const extracted = frontendLocale(read(combined), common);
      if (JSON.stringify(extracted) !== JSON.stringify(frontend)) write(local, extracted);
    }
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
