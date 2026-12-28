import assert from "node:assert/strict";
import { test } from "node:test";
import {
  requiresDevelopmentServer,
  reviewedRepeats,
  verifyBrowserSelection,
  verifyShardPlan,
  verifyShardResult,
} from "./ci-e2e.mjs";

const profile = "mobile-webkit";

function report(ids, options = {}) {
  return {
    errors: [],
    stats: { expected: ids.length, unexpected: 0, skipped: 0, flaky: 0 },
    suites: [
      {
        specs: ids.map((id) => ({
          id,
          title: id,
          file: "static-build.spec.ts",
          tests: [
            {
              projectId: profile,
              expectedStatus: "passed",
              status: "expected",
              results: [{ status: "passed" }],
              ...options,
            },
          ],
        })),
      },
    ],
  };
}

test("five Mobile WebKit shards must cover the selected inventory once", () => {
  const all = report(["first", "second", "third", "fourth", "fifth"]);
  const shards = ["first", "second", "third", "fourth", "fifth"].map((id) => report([id]));
  const files = ["static-build.spec.ts"];
  const expected = verifyShardPlan(all, shards, files, profile);
  for (const [index, shard] of shards.entries()) verifyShardResult(shard, expected[index], profile);
  assert.throws(() => verifyShardPlan(all, shards.slice(1), files, profile), /Incomplete/);
  assert.throws(() => verifyShardPlan(all, shards.slice(0, 4), files, profile), /Incomplete/);
  assert.throws(
    () =>
      verifyShardPlan(all, [shards[0], shards[0], shards[2], shards[3], shards[4]], files, profile),
    /gaps or duplicates/,
  );
  assert.throws(() => verifyShardPlan(all, shards, ["absent.spec.ts"], profile), /missing/);
  assert.throws(() => verifyShardResult(shards[1], expected[0], profile), /does not match/);
  assert.throws(
    () => verifyShardResult(report(["first"], { projectId: "chromium" }), expected[0], profile),
    /wrong project/,
  );
  assert.throws(
    () => verifyShardResult(report(["first"], { expectedStatus: "skipped" }), expected[0], profile),
    /skipped/,
  );
});

test("two Desktop Chromium shards must cover every selected test once", () => {
  const ids = ["case-1", "case-2"];
  const all = report(ids, { projectId: "chromium" });
  const shards = ids.map((id) => report([id], { projectId: "chromium" }));
  const files = ["static-build.spec.ts"];
  const plan = verifyShardPlan(all, shards, files, "chromium");
  assert.equal(plan.length, 2);
  for (const [index, shard] of shards.entries()) verifyShardResult(shard, plan[index], "chromium");
  assert.throws(() => verifyShardPlan(all, shards.slice(1), files, "chromium"), /Incomplete/);
  const duplicatedShard = [shards[0], shards[0]];
  assert.throws(
    () => verifyShardPlan(all, duplicatedShard, files, "chromium"),
    /gaps or duplicates/,
  );
});

test("PR Mobile WebKit requires all ten shards of the unfiltered inventory", () => {
  const ids = Array.from({ length: 10 }, (_, index) => `case-${index}`);
  const all = report(ids);
  const shards = ids.map((id) => report([id]));
  const plan = verifyShardPlan(all, shards, [], profile, "pull_request");
  for (const [index, shard] of shards.entries()) verifyShardResult(shard, plan[index], profile);
  assert.throws(
    () => verifyShardPlan(all, shards.slice(0, 5), [], profile, "pull_request"),
    /Incomplete/,
  );
  assert.throws(
    () =>
      verifyShardPlan(
        all,
        [...shards.slice(0, 9), report(["unplanned"])],
        [],
        profile,
        "pull_request",
      ),
    /gaps or duplicates/,
  );
});

const reviewedCase = {
  file: "auth-feature.spec.ts",
  title: "detailed-rule",
  representative: "critical-flow",
  evidence: ["src/features/feature/rule.test.ts"],
  reason: "Same critical flow; alternate rule has component evidence.",
};
const browserReport = (profile, titles, options = {}) => ({
  errors: [],
  suites: [
    {
      specs: titles.map((title) => ({
        file: reviewedCase.file,
        title,
        id: title,
        tests: [{ projectId: `auth-${profile}`, expectedStatus: "passed", ...options }],
      })),
    },
  ],
});

test("Desktop Chromium keeps all cases; three focused profiles exclude only exact reviewed repeats", () => {
  const titles = ["detailed-rule", "critical-flow", "new-case"];
  for (const profile of ["chromium", "mobile-webkit", "mobile-chromium", "webkit"]) {
    const full = browserReport(profile, titles);
    const repeats = reviewedRepeats(full, profile, [reviewedCase], () => true);
    const focused = profile !== "chromium";
    assert.deepEqual(
      repeats.map(({ title }) => title),
      focused ? ["detailed-rule"] : [],
    );
    const selected = browserReport(profile, focused ? titles.slice(1) : titles);
    verifyBrowserSelection(full, selected, profile, repeats);
    assert.throws(
      () =>
        verifyBrowserSelection(full, browserReport(profile, ["critical-flow"]), profile, repeats),
      /differs/,
    );
    if (!focused)
      assert.throws(
        () => verifyBrowserSelection(full, selected, profile, [{ id: "arbitrary" }]),
        /Full browser/,
      );
  }
});

test("reviewed repeats fail closed on stale names, missing evidence, disabled tests and excluded representatives", () => {
  const profile = "webkit";
  const full = browserReport(profile, ["detailed-rule", "critical-flow", "new-case"]);
  const checked = (entries, report = full, exists = () => true) =>
    reviewedRepeats(report, profile, entries, exists);
  assert.throws(() => checked([reviewedCase], full, () => false), /Missing lower-layer evidence/);
  assert.throws(() => checked([{ ...reviewedCase, title: "unknown" }]), /Unknown reviewed/);
  assert.throws(() => checked([{ ...reviewedCase, representative: "unknown" }]), /representative/);
  assert.throws(() => checked([reviewedCase, reviewedCase]), /Duplicate reviewed/);
  assert.throws(
    () =>
      checked([
        reviewedCase,
        { ...reviewedCase, title: "critical-flow", representative: "new-case" },
      ]),
    /Representative must remain/,
  );
  assert.throws(
    () =>
      checked(
        [reviewedCase],
        browserReport(profile, ["detailed-rule", "critical-flow"], { expectedStatus: "skipped" }),
      ),
    /disabled test/,
  );
  const repeats = checked([reviewedCase]);
  assert.throws(() => verifyBrowserSelection(full, full, profile, repeats), /differs/);
  assert.throws(
    () =>
      verifyBrowserSelection(
        full,
        browserReport(profile, ["critical-flow", "unexpected"]),
        profile,
        repeats,
      ),
    /differs/,
  );
});

test("only shards containing development examples need the development server", () => {
  const product = report(["first"]);
  assert.equal(requiresDevelopmentServer(product, "mobile-webkit"), false);
  for (const file of ["devtools.spec.ts", "home.spec.ts", "states.spec.ts"]) {
    const examples = report(["first"]);
    examples.suites[0].specs[0].file = file;
    assert.equal(requiresDevelopmentServer(examples, "mobile-webkit"), true);
  }
});
