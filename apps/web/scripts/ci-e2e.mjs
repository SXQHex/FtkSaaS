import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { browserEventForWorkflow, browserMatrixForEvent } from "./browser-profiles.mjs";
import { checkTestResults } from "./check-test-results.mjs";
import { durationsFile } from "./ci-durations.mjs";

function reportTests(suites, parentTitles, entry) {
  return suites.flatMap((suite) => {
    // The file suite is not part of the test title; nested describes are.
    const titles = parentTitles === undefined ? [] : [...parentTitles, suite.title];
    return [
      ...(suite.specs ?? []).flatMap((spec) =>
        spec.tests.map((test) => {
          const title = [...titles, spec.title].join(" › ");
          return {
            file: spec.file,
            title,
            entry: entry ?? suite.file ?? spec.file,
            line: `[${test.projectId}] › ${spec.file} › ${title}`,
            id: `${test.projectId}/${spec.id}`,
            expectedStatus: test.expectedStatus,
          };
        }),
      ),
      ...reportTests(suite.suites ?? [], titles, entry ?? suite.file),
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
  assert.equal(
    new Set(tests.map(({ id }) => id)).size,
    tests.length,
    "Duplicate browser test IDs: shard plan has gaps or duplicates",
  );
  return tests;
}

const focusedProfiles = new Set(["mobile-chromium", "mobile-webkit", "webkit"]);
const key = (file, title) => JSON.stringify([file, title]);
const evidencePath = /^src\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-]+\.test\.tsx?$/;

// Verify the registered business-rule and Vitest evidence against browser discovery.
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
    "Browser selection differs from reviewed inventory: shard plan has gaps or duplicates",
  );
}

const shardCountFor = (event, profile) =>
  browserMatrixForEvent(event).filter((entry) => entry.profile === profile).length;

// Longest test first onto the least loaded shard. Unmeasured tests weigh the median.
export function planShards(all, durations, profile, event) {
  const tests = inventory(all, profile);
  const known = tests
    .map(({ line }) => durations[line])
    .filter((value) => value !== undefined)
    .sort((a, b) => a - b);
  const median = known[Math.floor(known.length / 2)] ?? 1;
  const weighted = tests
    .map((test) => ({ ...test, weight: durations[test.line] ?? median }))
    .sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
  const shards = Array.from({ length: shardCountFor(event, profile) }, () => ({
    seconds: 0,
    lines: [],
  }));
  for (const { id, file, entry, line, weight } of weighted) {
    const shard = shards.reduce((least, next) => (next.seconds < least.seconds ? next : least));
    shard.seconds += weight;
    shard.lines.push(line);
    // Playwright matches a test by its call site but loads only listed files, so a
    // test registered by a helper (lock.ts) also needs its spec named; no title matches this.
    if (entry !== file) shard.lines.push(`[${id.split("/")[0]}] › ${entry} › (load ${id})`);
  }
  return shards;
}

export function verifyShardPlan(all, shards, files, profile, event) {
  assert.equal(shards.length, shardCountFor(event, profile), "Incomplete shard plan");
  const tests = inventory(all, profile);
  if (files.length) {
    assert.deepEqual(
      [...new Set(tests.map(({ file }) => file))].sort((a, b) => a.localeCompare(b)),
      [...files].sort((a, b) => a.localeCompare(b)),
      "A selected spec is missing from discovery",
    );
  }
  const shardIds = shards.map((report) =>
    inventory(report, profile)
      .map(({ id }) => id)
      .sort(),
  );
  verifyBrowserSelection(
    all,
    { errors: [], suites: shards.flatMap((shard) => shard.suites) },
    profile,
    [],
  );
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
  const event = browserEventForWorkflow(env);
  const shardCount = shardCountFor(event, profile);
  assert.ok(shardCount, "CI browser profile is required for this event");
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
  const all = discover();
  if (!files.length && (event === "pull_request" || event === "schedule")) {
    reviewedRepeats(
      all,
      profile,
      JSON.parse(readFileSync(new URL("./browser-rule-repeats.json", import.meta.url), "utf8")),
    );
  }
  const durations = existsSync(durationsFile)
    ? JSON.parse(readFileSync(durationsFile, "utf8"))
    : {};
  const plan = planShards(all, durations, profile, event);
  mkdirSync(".tmp", { recursive: true });
  const shardFlags = plan.map(({ lines }, index) => {
    const path = `.tmp/shard-${index + 1}.txt`;
    writeFileSync(path, lines.join("\n"));
    return `--test-list=${path}`;
  });
  const shardReports = shardFlags.map((flag) => discover(flag));
  const expected = verifyShardPlan(all, shardReports, files, profile, event)[shard - 1];
  const development = requiresDevelopmentServer(shardReports[shard - 1], profile);
  console.log(
    `${profile}: shard ${shard}/${shardCount}, ${expected.length} tests, planned ${Math.round(plan[shard - 1].seconds)}s of test time`,
  );
  playwright([shardFlags[shard - 1]], "inherit", { FTK_E2E_DEV_SERVER: String(development) });
  verifyShardResult(
    JSON.parse(readFileSync("test-reports/playwright.json", "utf8")),
    expected,
    profile,
  );
  console.log("Playwright shard ran and passed its complete inventory");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) runShard(process.env);
