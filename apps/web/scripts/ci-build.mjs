// Transfer one tested build within the same workflow run; never a cross-run cache.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const env = process.env;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const attempt = Number(env.GITHUB_RUN_ATTEMPT);
assert(Number.isSafeInteger(attempt) && attempt > 0, "BUILD_ATTEMPT_REQUIRED");
assert.match(env.GITHUB_RUN_ID ?? "", /^[1-9]\d*$/);
assert(env.GITHUB_REPOSITORY, "BUILD_REPOSITORY_REQUIRED");
assert.equal(git("rev-parse", "HEAD"), env.GITHUB_SHA, "BUILD_SOURCE_MISMATCH");
const mode = process.argv[2];
const source = {
  version: 2,
  repository: env.GITHUB_REPOSITORY,
  run: env.GITHUB_RUN_ID,
  merge: env.GITHUB_SHA,
  tree: git("rev-parse", "HEAD^{tree}"),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  // Only a digest is recorded; never expose configuration values in artifacts/logs.
  inputs: sha256(
    JSON.stringify(
      Object.entries(env)
        .filter(([key]) => key.startsWith("VITE_"))
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  ),
};
const dir = ".artifacts/frontend-build";
const archive = resolve(dir, "app.tar");
function verifyBuilds() {
  for (const path of ["dist", ".tmp/e2e-build/auth", ".tmp/e2e-build/public"]) {
    assert(
      readFileSync(`apps/web/${path}/index.html`, "utf8").includes("/assets/"),
      `STATIC_BUILD_REQUIRED: ${path}`,
    );
  }
  const manifest = JSON.parse(
    readFileSync("apps/web/.tmp/e2e-build/auth/.vite/manifest.json", "utf8"),
  );
  for (const source of [
    "src/i18n/index.ts",
    "src/lib/query-client.ts",
    "src/components/event-calendar.tsx",
  ]) {
    assert.match(
      manifest[source]?.file ?? "",
      /^assets\/[\w.-]+\.js$/,
      `E2E_MODULE_REQUIRED: ${source}`,
    );
    assert.ok(readFileSync(`apps/web/.tmp/e2e-build/auth/${manifest[source].file}`).length > 0);
  }
}
if (mode === "package") {
  verifyBuilds();
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-cf", archive, "-C", "apps/web", "dist", ".tmp/e2e-build"]);
  const digest = sha256(readFileSync(archive));
  writeFileSync(
    resolve(dir, "binding.json"),
    JSON.stringify({ ...source, attempt, sha256: digest }),
  );
  appendFileSync(env.GITHUB_OUTPUT, `sha256=${digest}\nattempt=${attempt}\n`);
} else if (mode === "restore") {
  const binding = JSON.parse(readFileSync(resolve(dir, "binding.json"), "utf8"));
  const buildAttempt = Number(env.EXPECTED_BUILD_ATTEMPT);
  assert(
    Number.isSafeInteger(buildAttempt) && buildAttempt > 0 && buildAttempt <= attempt,
    "BUILD_ATTEMPT_MISMATCH",
  );
  assert.match(env.EXPECTED_BUILD_SHA256 ?? "", /^[a-f0-9]{64}$/);
  assert.deepEqual(
    binding,
    { ...source, attempt: buildAttempt, sha256: env.EXPECTED_BUILD_SHA256 },
    "BUILD_BINDING_MISMATCH",
  );
  assert.equal(sha256(readFileSync(archive)), env.EXPECTED_BUILD_SHA256, "BUILD_DIGEST_MISMATCH");
  // Extract only after matching the producer job's output digest and source.
  rmSync("apps/web/dist", { recursive: true, force: true });
  rmSync("apps/web/.tmp/e2e-build", { recursive: true, force: true });
  execFileSync("tar", ["-xf", archive, "-C", "apps/web"]);
  verifyBuilds();
} else throw Error("EXPECTED_PACKAGE_OR_RESTORE");
