import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { browserProfiles } from "./browser-profiles.mjs";
import { checkTestResults } from "./check-test-results.mjs";

function reportTests(suites, parentTitles) {
  return suites.flatMap((suite) => {
    // The file suite is not part of the test title; nested describes are.
    const titles = parentTitles === undefined ? [] : [...parentTitles, suite.title];
    return [
      ...(suite.specs ?? []).flatMap((spec) =>
        spec.tests.map((test) => ({
          file: spec.file,
          title: [...titles, spec.title].join(" › "),
          id: `${test.projectId}/${spec.id}`,
          expectedStatus: test.expectedStatus,
        })),
      ),
      ...reportTests(suite.suites ?? [], titles),
    ];
  });
}

function inventory(report, profile) {
  assert.deepEqual(report.errors, [], "Unable to discover browser tests");
  const tests = reportTests(report.suites);
  assert.ok(tests.length, "Browser test inventory is empty");
  assert.ok(
    tests.every(
      ({ id, expectedStatus }) =>
        expectedStatus === "passed" &&
        (id.startsWith(`${profile}/`) || id.startsWith(`auth-${profile}/`)),
    ),
    "Browser inventory has a wrong project or a disabled test",
  );
  assert.equal(new Set(tests.map(({ id }) => id)).size, tests.length, "Duplicate browser test IDs");
  return tests;
}

const focusedProfiles = new Set(["mobile-chromium", "mobile-webkit", "webkit"]);
const key = (file, title) => JSON.stringify([file, title]);
const evidencePath = /^src\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-]+\.test\.tsx?$/;

// Only exact, individually reviewed business-rule variants may leave the three
// focused profiles. Unknown/new tests remain in every profile by default.
export function reviewedRepeats(all, profile, entries, evidenceExists = existsSync) {
  const tests = inventory(all, profile);
  const byName = new Map();
  for (const test of tests) {
    const name = key(test.file, test.title);
    assert.ok(!byName.has(name), "Ambiguous browser test title");
    byName.set(name, test);
  }
  assert.ok(Array.isArray(entries) && entries.length, "Missing reviewed browser repeats");
  const removed = new Map();
  for (const entry of entries) {
    const { file, title, representative, evidence, reason } = entry;
    assert.ok(
      /^auth-[a-z0-9-]+\.spec\.ts$/.test(file),
      "Only exact authenticated feature cases are eligible",
    );
    assert.ok(
      typeof title === "string" &&
        title &&
        typeof representative === "string" &&
        representative &&
        title !== representative &&
        !/[\r\n›>]/.test(title),
      "Invalid reviewed browser case",
    );
    assert.ok(typeof reason === "string" && reason.trim(), "Missing repeat rationale");
    assert.ok(
      Array.isArray(evidence) &&
        evidence.length &&
        new Set(evidence).size === evidence.length &&
        evidence.every(
          (path) => typeof path === "string" && evidencePath.test(path) && evidenceExists(path),
        ),
      "Missing lower-layer evidence",
    );
    const name = key(file, title);
    assert.ok(!removed.has(name), "Duplicate reviewed browser case");
    const test = byName.get(name);
    assert.ok(test, "Unknown reviewed browser case");
    assert.ok(byName.has(key(file, representative)), "Missing all-profile representative");
    removed.set(name, test);
  }
  for (const { file, representative } of entries)
    assert.ok(
      !removed.has(key(file, representative)),
      "Representative must remain in every profile",
    );
  return focusedProfiles.has(profile) ? [...removed.values()] : [];
}

export function verifyBrowserSelection(all, selected, profile, repeats) {
  const removedIds = new Set(repeats.map(({ id }) => id));
  assert.ok(
    focusedProfiles.has(profile) || !removedIds.size,
    "Full browser profile cannot exclude tests",
  );
  const expected = inventory(all, profile)
    .filter(({ id }) => !removedIds.has(id))
    .map(({ id }) => id)
    .sort();
  assert.deepEqual(
    inventory(selected, profile)
      .map(({ id }) => id)
      .sort(),
    expected,
    "Browser selection differs from reviewed inventory",
  );
}

export function verifyShardPlan(all, shards, files, profile) {
  assert.equal(shards.length, browserProfiles[profile].shards, "Incomplete shard plan");
  const tests = inventory(all, profile);
  if (files.length) {
    assert.deepEqual(
      [...new Set(tests.map(({ file }) => file))].sort((a, b) => a.localeCompare(b)),
      [...files].sort((a, b) => a.localeCompare(b)),
      "A selected spec is missing from discovery",
    );
  }
  const testIds = tests.map(({ id }) => id);
  assert.equal(new Set(testIds).size, testIds.length, "Duplicate browser test IDs");
  const shardIds = shards.map((report) =>
    inventory(report, profile)
      .map(({ id }) => id)
      .sort(),
  );
  assert.deepEqual(shardIds.flat().sort(), testIds.sort(), "Shard plan has gaps or duplicates");
  return shardIds;
}

// Development-only examples are intentionally not product static-build cases.
export function requiresDevelopmentServer(report, profile) {
  return inventory(report, profile).some(({ file }) =>
    ["devtools.spec.ts", "home.spec.ts", "states.spec.ts"].includes(file),
  );
}

export function verifyShardResult(report, expected, profile) {
  checkTestResults("playwright", report);
  assert.deepEqual(
    inventory(report, profile)
      .map(({ id }) => id)
      .sort(),
    expected,
    "Browser report does not match the shard inventory",
  );
}

function runShard(env) {
  const profile = env.FTK_BROWSER_PROJECT;
  assert.ok(Object.hasOwn(browserProfiles, profile), "CI browser profile is required");
  const shardCount = browserProfiles[profile].shards;
  const shard = Number(env.FTK_BROWSER_SHARD);
  assert.ok(
    Number.isInteger(shard) && shard >= 1 && shard <= shardCount,
    "CI shard index is required",
  );
  const files = JSON.parse(env.FTK_E2E_SPECS);
  assert.ok(
    Array.isArray(files) &&
      files.every((file) => typeof file === "string" && /^[a-z0-9-]+\.spec\.ts$/.test(file)),
    "Invalid affected spec list",
  );
  const args = files.map((file) => `/${file.replaceAll(".", "\\.")}$`);
  const playwright = (flags, stdio, extraEnv = {}) =>
    execFileSync(process.execPath, ["scripts/playwright.mjs", "test", ...flags, ...args], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      stdio,
      env: { ...env, ...extraEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: "" },
    });
  const discover = (...flags) => JSON.parse(playwright(["--list", "--reporter=json", ...flags]));
  const shardFlag = (index) => `--shard=${index}/${shardCount}`;
  const all = discover();
  // Manual and explicitly scoped diagnosis keep the complete requested suite.
  const repeats =
    env.GITHUB_EVENT_NAME === "pull_request" && !files.length
      ? reviewedRepeats(
          all,
          profile,
          JSON.parse(readFileSync(new URL("./browser-rule-repeats.json", import.meta.url), "utf8")),
        )
      : [];
  const dir = mkdtempSync(join(tmpdir(), "ftk-browser-selection-"));
  try {
    const flags = [];
    if (repeats.length) {
      const list = join(dir, "reviewed-repeats.txt");
      writeFileSync(
        list,
        repeats
          .map(({ file, title, id }) => `[${id.split("/")[0]}] › ${file} › ${title}`)
          .join("\n") + "\n",
      );
      flags.push("--test-list-invert", list);
    }
    const selected = flags.length ? discover(...flags) : all;
    verifyBrowserSelection(all, selected, profile, repeats);
    const shardReports = Array.from({ length: shardCount }, (_, index) =>
      discover(...flags, shardFlag(index + 1)),
    );
    const expected = verifyShardPlan(selected, shardReports, files, profile)[shard - 1];
    const development = requiresDevelopmentServer(shardReports[shard - 1], profile);
    console.log(
      `${profile}: ${inventory(all, profile).length} total, ${repeats.length} reviewed repetitions; shard ${shard}/${shardCount}: ${expected.length} selected tests`,
    );
    playwright([...flags, shardFlag(shard)], "inherit", {
      FTK_E2E_DEV_SERVER: String(development),
    });
    verifyShardResult(
      JSON.parse(readFileSync("test-reports/playwright.json", "utf8")),
      expected,
      profile,
    );
    console.log("Playwright shard ran and passed its complete inventory");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) runShard(process.env);
