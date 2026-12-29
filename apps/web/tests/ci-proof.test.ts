import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { readBinding, validateProof, verifyMain } from "../scripts/ci-proof.mjs";
import { browserMatrixForEvent, pullRequestBrowserMatrix } from "../scripts/browser-profiles.mjs";

function fixture(kind = "frontend", attempt = 1, matrix = pullRequestBrowserMatrix) {
  const binding = {
    version: 2,
    kind,
    repository: "owner/repo",
    pr: 108,
    head: "h",
    base: "b",
    merge: "candidate",
    tree: "tree",
    run: 10,
    source_attempt: 1,
    e2e_specs: [],
  };
  const commit = { sha: "main", tree: { sha: "tree" }, parents: [{ sha: "b" }, { sha: "h" }] };
  const pr = {
    number: 108,
    merged: true,
    merge_commit_sha: "main",
    base: { sha: "b", ref: "main", repo: { full_name: "owner/repo" } },
    head: { sha: "h", repo: { full_name: "owner/repo" } },
  };
  const run = {
    id: 10,
    repository: { full_name: "owner/repo" },
    event: "pull_request",
    path: `.github/workflows/${kind === "frontend" ? "frontend" : "frontend-compatibility"}.yml`,
    head_sha: "h",
    head_repository: { full_name: "owner/repo" },
    status: "completed",
    conclusion: "success",
    run_attempt: attempt,
  };
  const names: Record<string, string[]> = {
    scope: ["Select frontend scope", "Record candidate source", "Upload candidate source"],
    ...(kind === "frontend"
      ? {
          checks: [
            "Frontend checks, coverage and build",
            "Build static E2E variants",
            "Run pnpm --filter @ftksaas/web test:isolation",
            "Package verified build",
            "Upload verified build",
          ],
          ...Object.fromEntries(
            matrix.map(({ profile, shard }) => [
              `browsers (${profile}, ${shard})`,
              [
                "Install selected browser",
                "Download verified build",
                "Verify and restore build",
                "Test selected browser",
                "Verify browser shard ran",
              ],
            ]),
          ),
        }
      : {
          compatibility: [
            "Run pnpm exec turbo run typecheck --filter=@ftksaas/web --filter=@ftksaas/ui",
            "Run pnpm --filter @ftksaas/web test:isolation",
          ],
        }),
  };
  const jobs = Object.entries(names).map(([name, steps]) => ({
    name,
    run_id: 10,
    run_attempt: attempt,
    head_sha: "h",
    status: "completed",
    conclusion: "success",
    steps: steps.map((name) => ({
      name,
      conclusion: "success",
      started_at: "2026-11-01T01:00:00Z",
      completed_at: "2026-11-01T01:00:02Z",
    })),
  }));
  return {
    binding,
    proof: {
      kind,
      repository: "owner/repo",
      pr,
      commit,
      candidate: { ...commit, sha: "candidate" },
      run,
      jobs,
      affectedSpecs: ["login.spec.ts", "static-build.spec.ts"],
    },
  };
}

test.each(["frontend"])(
  "%s accepts original success and retained jobs after failed-job rerun",
  (kind) => {
    for (const attempt of [1, 2, 3]) {
      const { binding, proof } = fixture(kind, attempt);
      expect(() => validateProof(binding, proof)).not.toThrow(Error);
    }
  },
);
test("main accepts exactly the affected list or full scope for the same candidate", () => {
  const { binding, proof } = fixture();
  expect(() => validateProof({ ...binding, e2e_specs: ["login.spec.ts"] }, proof)).toThrow(
    "BROWSER_SCOPE_MISMATCH",
  );
  expect(() => validateProof({ ...binding, e2e_specs: proof.affectedSpecs }, proof)).not.toThrow();
  expect(() => validateProof(binding, proof)).not.toThrow();
});
test.each(["cancelled", "failure", "skipped", "timed_out"])(
  "rejects a required job still %s after rerun",
  (conclusion) => {
    const { binding, proof } = fixture("frontend", 2);
    proof.jobs[2].conclusion = conclusion;
    expect(() => validateProof(binding, proof)).toThrow("REQUIRED_CANDIDATE_JOBS");
  },
);
test.each(["base", "head", "tree", "run", "pr", "repository", "kind", "merge", "source_attempt"])(
  "rejects changed binding %s",
  (field) => {
    const { binding, proof } = fixture();
    expect(() => validateProof({ ...binding, [field]: "changed" }, proof)).toThrow(Error);
  },
);
test("rejects changed parents, missing/duplicate job, missing/failed step and historical attempt", () => {
  for (const mutate of [
    (p) => {
      p.commit.parents.reverse();
    },
    (p) => {
      p.jobs.pop();
    },
    (p) => {
      p.jobs.push(p.jobs[0]);
    },
    (p) => {
      p.jobs[1].steps.pop();
    },
    (p) => {
      p.jobs[1].steps[0].conclusion = "skipped";
    },
    (p) => {
      p.jobs[1].run_attempt = 1;
    },
    (p) => {
      p.run.conclusion = "cancelled";
    },
    (p) => {
      p.run.event = "workflow_dispatch";
    },
  ] satisfies ((p: ReturnType<typeof fixture>["proof"]) => void)[]) {
    const { binding, proof } = fixture("frontend", 2);
    mutate(proof);
    expect(() => validateProof(binding, proof)).toThrow(Error);
  }
});
function archive(binding: object) {
  const dir = mkdtempSync(join(tmpdir(), "frontend-proof-test-"));
  try {
    writeFileSync(join(dir, "frontend-source.json"), JSON.stringify(binding));
    execFileSync("zip", ["-q", "source.zip", "frontend-source.json"], { cwd: dir });
    return readFileSync(join(dir, "source.zip"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test("reads bounded JSON from zip without extracting executable files", () => {
  expect(readBinding(archive({ version: 1 }))).toEqual({ version: 1 });
  expect(() => readBinding(archive({ value: "a".repeat(20000) }))).toThrow(Error);
});
test.each(["success", "attempt-race", "late-artifact", "old-then-current", "expired"])(
  "main verifies actual merge, artifact provenance and live attempt (%s)",
  async (scenario) => {
    const { binding, proof } = fixture("frontend", 2);
    const endpoints = {
      commit: "commit",
      prs: "prs",
      pr: "pr",
      runs: "runs",
      jobs: "jobs",
      artifacts: "artifacts",
      download: "download",
      live: "live",
    };
    const calls: number[] = [];
    const github = {
      rest: {
        git: {
          getCommit: async ({ commit_sha }: { commit_sha: string }) => ({
            data: commit_sha === "main" ? proof.commit : proof.candidate,
          }),
        },
        repos: { listPullRequestsAssociatedWithCommit: endpoints.prs },
        pulls: { get: async () => ({ data: proof.pr }) },
        actions: {
          listWorkflowRuns: endpoints.runs,
          listJobsForWorkflowRunAttempt: endpoints.jobs,
          listWorkflowRunArtifacts: endpoints.artifacts,
          downloadArtifact: async () => ({ data: archive(binding) }),
          getWorkflowRun: async () => ({
            data: { ...proof.run, run_attempt: scenario === "attempt-race" ? 3 : 2 },
          }),
        },
      },
      paginate: async (endpoint: string, params: { attempt_number?: number }) => {
        if (endpoint === endpoints.prs) return [{ ...proof.pr, merged_at: "now" }];
        if (endpoint === endpoints.runs) return [proof.run];
        if (endpoint === endpoints.jobs) {
          calls.push(params.attempt_number ?? 0);
          return proof.jobs;
        }
        if (endpoint === endpoints.artifacts) {
          const artifact = {
            id: 1,
            expired: scenario === "expired",
            name: "frontend-source-frontend-1",
            size_in_bytes: 1000,
            created_at:
              scenario === "late-artifact" ? "2026-11-01T01:00:03Z" : "2026-11-01T01:00:01Z",
          };
          return scenario === "old-then-current"
            ? [{ ...artifact, id: 0, created_at: "2026-11-01T00:59:00Z" }, artifact]
            : [artifact];
        }
        throw Error("Unexpected API");
      },
    };
    const result = verifyMain({
      github,
      kind: "frontend",
      readScope: () => ({ frontend: true, compatibility: false, paths: [] }),
      context: {
        eventName: "push",
        sha: "main",
        repo: { owner: "owner", repo: "repo" },
        payload: { ref: "refs/heads/main", before: "b", after: "main" },
      },
    });
    const outcome = await result.then(
      (value) => ({ value, error: null }),
      (error: Error) => ({ value: null, error: error.message }),
    );
    expect(outcome).toEqual(
      ["attempt-race", "late-artifact", "expired"].includes(scenario)
        ? { value: null, error: "NO_EXACT_SOURCE_FRONTEND_PROOF" }
        : {
            value: {
              pr: 108,
              head: "h",
              base: "b",
              merge: "candidate",
              tree: "tree",
              run: 10,
              attempt: 2,
              source_attempt: 1,
              e2e_specs: [],
            },
            error: null,
          },
    );
    expect(calls).toEqual([2]);
  },
);

test.each(["retained", "retained-failed-source"])(
  "main reads kept job steps from the attempt that ran them (%s)",
  async (scenario) => {
    const { binding: original, proof } = fixture("frontend", 3);
    const binding = { ...original, source_attempt: 2 };
    const rerun = "browsers (webkit, 1)";
    const executed = fixture("frontend", 2).proof.jobs.map((job) =>
      job.name === rerun || (scenario === "retained-failed-source" && job.name === "scope")
        ? { ...job, conclusion: "failure" }
        : job,
    );
    const current = proof.jobs.map((job) => (job.name === rerun ? job : { ...job, steps: [] }));
    const calls: number[] = [];
    const endpoints = {
      prs: "prs",
      runs: "runs",
      jobs: "jobs",
      artifacts: "artifacts",
    };
    const github = {
      rest: {
        git: {
          getCommit: async ({ commit_sha }: { commit_sha: string }) => ({
            data: commit_sha === "main" ? proof.commit : proof.candidate,
          }),
        },
        repos: { listPullRequestsAssociatedWithCommit: endpoints.prs },
        pulls: { get: async () => ({ data: proof.pr }) },
        actions: {
          listWorkflowRuns: endpoints.runs,
          listJobsForWorkflowRunAttempt: endpoints.jobs,
          listWorkflowRunArtifacts: endpoints.artifacts,
          downloadArtifact: async () => ({ data: archive(binding) }),
          getWorkflowRun: async () => ({ data: proof.run }),
        },
      },
      paginate: async (endpoint: string, params: { attempt_number?: number }) => {
        if (endpoint === endpoints.prs) return [{ ...proof.pr, merged_at: "now" }];
        if (endpoint === endpoints.runs) return [proof.run];
        if (endpoint === endpoints.jobs) {
          calls.push(params.attempt_number ?? 0);
          return params.attempt_number === 3 ? current : executed;
        }
        if (endpoint === endpoints.artifacts)
          return [
            {
              id: 1,
              expired: false,
              name: "frontend-source-frontend-2",
              size_in_bytes: 1000,
              created_at: "2026-11-01T01:00:01Z",
            },
          ];
        throw Error("Unexpected API");
      },
    };
    const outcome = await verifyMain({
      github,
      kind: "frontend",
      readScope: () => ({ frontend: true, compatibility: false, paths: [] }),
      context: {
        eventName: "push",
        sha: "main",
        repo: { owner: "owner", repo: "repo" },
        payload: { ref: "refs/heads/main", before: "b", after: "main" },
      },
    }).then(
      (value) => ({ value, error: null }),
      (error: Error) => ({ value: null, error: error.message }),
    );
    expect(outcome).toEqual(
      scenario === "retained"
        ? {
            value: {
              pr: 108,
              head: "h",
              base: "b",
              merge: "candidate",
              tree: "tree",
              run: 10,
              attempt: 3,
              source_attempt: 2,
              e2e_specs: [],
            },
            error: null,
          }
        : { value: null, error: "NO_EXACT_SOURCE_FRONTEND_PROOF" },
    );
    expect(calls).toEqual([3, 2]);
  },
);

test("candidate receipt records the event merge and rejects changed checkout", () => {
  const dir = mkdtempSync(join(tmpdir(), "frontend-source-test-"));
  const script = resolve("scripts/ci-proof.mjs");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("commit", "-qm", "base", "--allow-empty");
    const base = git("rev-parse", "HEAD");
    git("checkout", "-qb", "topic");
    git("commit", "-qm", "head", "--allow-empty");
    const head = git("rev-parse", "HEAD");
    git("checkout", "main");
    git("merge", "--no-ff", "-m", "candidate", "topic");
    const merge = git("rev-parse", "HEAD");
    const event = join(dir, "event.json");
    writeFileSync(
      event,
      JSON.stringify({ pull_request: { number: 108, base: { sha: base }, head: { sha: head } } }),
    );
    const env = {
      ...process.env,
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: event,
      GITHUB_SHA: merge,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_RUN_ID: "10",
      GITHUB_RUN_ATTEMPT: "1",
    };
    execFileSync(process.execPath, [script, "frontend"], { cwd: dir, env, stdio: "pipe" });
    expect(
      JSON.parse(readFileSync(join(dir, ".artifacts/ci/frontend-source.json"), "utf8")),
    ).toMatchObject({
      head,
      base,
      merge,
      run: 10,
      source_attempt: 1,
      e2e_specs: [],
      tree: git("rev-parse", "HEAD^{tree}"),
    });
    git("checkout", "topic");
    expect(() =>
      execFileSync(process.execPath, [script, "frontend"], { cwd: dir, env, stdio: "pipe" }),
    ).toThrow("CANDIDATE_SOURCE_MISMATCH");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  "Build static E2E variants",
  "Package verified build",
  "Upload verified build",
  "Download verified build",
  "Verify and restore build",
])("main rejects missing build or transfer step %s", (step) => {
  const { binding, proof } = fixture();
  proof.jobs.forEach((job) => {
    job.steps = job.steps.filter((s) => s.name !== step);
  });
  expect(() => validateProof(binding, proof)).toThrow("REQUIRED_CANDIDATE_JOBS");
});

test("main accepts only the fourteen source-bound PR shards", () => {
  const { binding, proof } = fixture();
  const actual = proof.jobs.filter((job) => job.name.startsWith("browsers ("));
  expect(actual.map(({ name }) => name)).toEqual([
    "browsers (chromium, 1)",
    "browsers (chromium, 2)",
    "browsers (chromium, 3)",
    "browsers (chromium, 4)",
    "browsers (mobile-webkit, 1)",
    "browsers (mobile-webkit, 2)",
    "browsers (mobile-webkit, 3)",
    "browsers (mobile-webkit, 4)",
    "browsers (mobile-webkit, 5)",
    "browsers (mobile-webkit, 6)",
    "browsers (mobile-webkit, 7)",
    "browsers (mobile-webkit, 8)",
    "browsers (mobile-webkit, 9)",
    "browsers (mobile-webkit, 10)",
  ]);
  expect(() => validateProof(binding, proof)).not.toThrow();
  const fifth = proof.jobs.findIndex((job) => job.name === "browsers (mobile-webkit, 5)");
  expect(fifth).toBeGreaterThanOrEqual(0);
  const tenth = proof.jobs.findIndex((job) => job.name === "browsers (mobile-webkit, 10)");
  expect(tenth).toBeGreaterThanOrEqual(0);
  for (const index of [fifth, tenth]) {
    const [removed] = proof.jobs.splice(index, 1);
    expect(() => validateProof(binding, proof)).toThrow("REQUIRED_CANDIDATE_JOBS");
    proof.jobs.splice(index, 0, removed!);
  }
  proof.jobs.push({ ...actual[0], name: "browsers (webkit, 1)" });
  expect(() => validateProof(binding, proof)).toThrow("REQUIRED_CANDIDATE_JOBS");
  proof.jobs.pop();
  actual[4]!.name = "browsers (chromium, 4)";
  expect(() => validateProof(binding, proof)).toThrow("REQUIRED_CANDIDATE_JOBS");
});

test("main rejects scheduled success as PR acceptance evidence", () => {
  const { binding, proof } = fixture();
  proof.run.event = "schedule";
  proof.run.path = ".github/workflows/frontend-nightly.yml";
  expect(() => validateProof(binding, proof)).toThrow("CANDIDATE_RUN_NOT_SUCCESSFUL");
});

test("the previous four-profile matrix cannot stand in for the PR matrix", () => {
  const { binding, proof } = fixture("frontend", 1, browserMatrixForEvent("workflow_dispatch"));
  const actual = proof.jobs.filter((job) => job.name.startsWith("browsers ("));
  expect(actual.map(({ name }) => name)).toEqual([
    "browsers (chromium, 1)",
    "browsers (chromium, 2)",
    "browsers (mobile-chromium, 1)",
    "browsers (mobile-chromium, 2)",
    "browsers (mobile-webkit, 1)",
    "browsers (mobile-webkit, 2)",
    "browsers (mobile-webkit, 3)",
    "browsers (mobile-webkit, 4)",
    "browsers (mobile-webkit, 5)",
    "browsers (webkit, 1)",
    "browsers (webkit, 2)",
    "browsers (webkit, 3)",
    "browsers (webkit, 4)",
  ]);
  expect(() => validateProof(binding, proof)).toThrow("REQUIRED_CANDIDATE_JOBS");
});
