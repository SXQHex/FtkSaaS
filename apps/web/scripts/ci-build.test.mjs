import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./ci-build.mjs", import.meta.url));

test("all Ubuntu x64 browser profiles restore the source-bound build and reject platform drift", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ftk-ci-build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "apps/web/dist"), { recursive: true });
  const index = join(dir, "apps/web/dist/index.html");
  const html = '<script src="/assets/app.js"></script>';
  writeFileSync(index, html);
  for (const variant of ["auth", "public"]) {
    const build = join(dir, "apps/web/.tmp/e2e-build", variant);
    mkdirSync(join(build, "assets"), { recursive: true });
    mkdirSync(join(build, ".vite"), { recursive: true });
    writeFileSync(join(build, "index.html"), html);
    writeFileSync(join(build, "assets/app.js"), "fixture module");
    writeFileSync(
      join(build, ".vite/manifest.json"),
      JSON.stringify(
        Object.fromEntries(
          ["src/i18n/index.ts", "src/lib/query-client.ts", "src/components/event-calendar.tsx"].map(
            (source) => [source, { file: "assets/app.js" }],
          ),
        ),
      ),
    );
  }

  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-qm",
    "fixture",
  );
  const env = {
    GITHUB_REPOSITORY: "fixture/repo",
    GITHUB_RUN_ID: "1",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_SHA: git("rev-parse", "HEAD"),
    GITHUB_OUTPUT: join(dir, "output"),
    VITE_TEST_INPUT: "same",
  };
  const run = (mode, platform, arch, overrides = {}) => {
    const identity = `Object.defineProperties(process, {platform:{value:${JSON.stringify(platform)}}, arch:{value:${JSON.stringify(arch)}}})`;
    return spawnSync(
      process.execPath,
      ["--import", `data:text/javascript,${encodeURIComponent(identity)}`, script, mode],
      {
        cwd: dir,
        env: { PATH: process.env.PATH, ...env, ...overrides },
        encoding: "utf8",
      },
    );
  };

  const publicIndex = join(dir, "apps/web/.tmp/e2e-build/public/index.html");
  writeFileSync(publicIndex, "not a static build");
  const missingPublic = run("package", "linux", "x64");
  assert.equal(missingPublic.status, 1);
  assert.match(missingPublic.stderr, /STATIC_BUILD_REQUIRED/);
  writeFileSync(publicIndex, html);
  const authManifest = join(dir, "apps/web/.tmp/e2e-build/auth/.vite/manifest.json");
  const savedManifest = readFileSync(authManifest, "utf8");
  writeFileSync(authManifest, "{}");
  const missingEntry = run("package", "linux", "x64");
  assert.equal(missingEntry.status, 1);
  assert.match(missingEntry.stderr, /E2E_MODULE_REQUIRED/);
  writeFileSync(authManifest, savedManifest);

  const build = run("package", "linux", "x64");
  assert.equal(build.status, 0, build.stderr);
  const binding = JSON.parse(
    readFileSync(join(dir, ".artifacts/frontend-build/binding.json"), "utf8"),
  );
  const expected = {
    EXPECTED_BUILD_SHA256: binding.sha256,
    EXPECTED_BUILD_ATTEMPT: "1",
  };
  const mobile = { ...expected, FTK_BROWSER_PROJECT: "mobile-webkit" };

  writeFileSync(index, "stale build");
  const authIndex = join(dir, "apps/web/.tmp/e2e-build/auth/index.html");
  writeFileSync(authIndex, "stale test build");
  const linux = run("restore", "linux", "x64", { ...expected, FTK_BROWSER_PROJECT: "webkit" });
  assert.equal(linux.status, 0, linux.stderr);
  assert.equal(readFileSync(index, "utf8"), html);
  assert.equal(readFileSync(authIndex, "utf8"), html);

  writeFileSync(index, "stale build");
  const mobileOnLinux = run("restore", "linux", "x64", mobile);
  assert.equal(mobileOnLinux.status, 0, mobileOnLinux.stderr);
  assert.equal(readFileSync(index, "utf8"), html);

  const desktopOnMac = run("restore", "darwin", "arm64", {
    ...expected,
    FTK_BROWSER_PROJECT: "webkit",
  });
  assert.equal(desktopOnMac.status, 1);
  assert.match(desktopOnMac.stderr, /BUILD_BINDING_MISMATCH/);

  const wrongRunner = run("restore", "darwin", "arm64", mobile);
  assert.equal(wrongRunner.status, 1);
  assert.match(wrongRunner.stderr, /BUILD_BINDING_MISMATCH/);

  const wrongInputs = run("restore", "linux", "x64", {
    ...mobile,
    VITE_TEST_INPUT: "different",
  });
  assert.equal(wrongInputs.status, 1);
  assert.match(wrongInputs.stderr, /BUILD_BINDING_MISMATCH/);

  appendFileSync(join(dir, ".artifacts/frontend-build/app.tar"), "tampered");
  const tampered = run("restore", "linux", "x64", mobile);
  assert.equal(tampered.status, 1);
  assert.match(tampered.stderr, /BUILD_DIGEST_MISMATCH/);
  assert.equal(readFileSync(index, "utf8"), html);
});
