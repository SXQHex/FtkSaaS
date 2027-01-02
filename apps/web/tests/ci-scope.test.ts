import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { expect, test } from "vitest";
import { affectedBrowserSpecs, eventScope, selectScope } from "../scripts/ci-scope.mjs";
import { browserEventForWorkflow, browserMatrixForEvent } from "../scripts/browser-profiles.mjs";

const browserMatrix = browserMatrixForEvent("workflow_dispatch");
function workflow(name: string) {
  return parse(readFileSync(resolve(process.cwd(), "../../.github/workflows", name), "utf8"));
}
test("frontend retains build, coverage, isolation and the source-selected browser matrix", () => {
  const config = workflow("frontend.yml");
  expect(config.jobs.browsers.strategy.matrix).toBe(
    "${{ fromJSON(needs.scope.outputs.e2e_matrix) }}",
  );
  expect(browserMatrix).toHaveLength(13);
  expect(browserMatrix.filter(({ shard }) => shard === 1)).toEqual([
    { profile: "chromium", engine: "chromium", shard: 1 },
    { profile: "mobile-chromium", engine: "chromium", shard: 1 },
    { profile: "mobile-webkit", engine: "webkit", shard: 1 },
    { profile: "webkit", engine: "webkit", shard: 1 },
  ]);
  const commands = config.jobs.checks.steps.map((step: { run?: string }) => step.run);
  expect(commands).toContain(
    "pnpm exec turbo run lint typecheck build test:coverage --filter=@ftksaas/web --filter=@ftksaas/ui",
  );
  const staticBuild = config.jobs.checks.steps.find(
    (step: { name?: string }) => step.name === "Build static E2E variants",
  );
  expect(staticBuild.if).toBeUndefined();
  expect(staticBuild.run).toBe("pnpm --filter @ftksaas/web exec node scripts/build-e2e.mjs");
  expect(commands).not.toContain("pnpm check:frontend");
  expect(config.jobs.browsers.needs).toEqual(["scope", "checks"]);
  for (const name of ["scope", "checks", "browsers"])
    expect(config.jobs[name]["runs-on"]).toBe("ubuntu-latest");
  // The source proof requires successful dependency setup on every shard.
  for (const [name, command] of [
    ["Prepare Ubuntu package sources", "apps/web/scripts/ci-apt.mjs"],
    ["Install selected browser", 'install --with-deps "$BROWSER"'],
  ]) {
    const step = config.jobs.browsers.steps.find((item: { name?: string }) => item.name === name);
    expect(step.if).toBeUndefined();
    expect(step.run).toContain(command);
  }
  const browserCommands = config.jobs.browsers.steps.map(
    (step: { run?: string }) => step.run ?? "",
  );
  expect(browserCommands.join("\n")).toContain(
    "turbo run test:e2e:ci --filter=@ftksaas/web --affected",
  );
  expect(config.jobs.browsers.steps[0].with["fetch-depth"]).toBe(0);
  const download = config.jobs.browsers.steps.find(
    (step: { name?: string }) => step.name === "Download verified build",
  );
  expect(download.with["artifact-ids"]).toBe("${{ needs.checks.outputs.build_id }}");
  expect(download.with["digest-mismatch"]).toBe("error");
  expect(commands).not.toContain("pnpm test:frontend:coverage");
  expect(commands).toContain("pnpm --filter @ftksaas/web test:isolation");
});
test("manual dispatch keeps two shards per Chromium profile, five iPhone and four desktop WebKit shards", () => {
  expect(browserMatrix).toEqual([
    { profile: "chromium", engine: "chromium", shard: 1 },
    { profile: "chromium", engine: "chromium", shard: 2 },
    { profile: "mobile-chromium", engine: "chromium", shard: 1 },
    { profile: "mobile-chromium", engine: "chromium", shard: 2 },
    { profile: "mobile-webkit", engine: "webkit", shard: 1 },
    { profile: "mobile-webkit", engine: "webkit", shard: 2 },
    { profile: "mobile-webkit", engine: "webkit", shard: 3 },
    { profile: "mobile-webkit", engine: "webkit", shard: 4 },
    { profile: "mobile-webkit", engine: "webkit", shard: 5 },
    { profile: "webkit", engine: "webkit", shard: 1 },
    { profile: "webkit", engine: "webkit", shard: 2 },
    { profile: "webkit", engine: "webkit", shard: 3 },
    { profile: "webkit", engine: "webkit", shard: 4 },
  ]);
  expect(browserMatrix).toHaveLength(13);
});

test("PR and nightly matrices select their exact profile, engine and shard combinations", () => {
  const jobs = (profile: string, engine: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({ profile, engine, shard: index + 1 }));
  expect(browserMatrixForEvent("pull_request")).toEqual([
    ...jobs("chromium", "chromium", 4),
    ...jobs("mobile-webkit", "webkit", 10),
  ]);
  expect(browserMatrixForEvent("schedule")).toEqual([
    ...browserMatrix,
    ...jobs("firefox", "firefox", 2),
  ]);
});

test("Turbo exposes the event name used to select the browser shard plan", () => {
  const config = JSON.parse(readFileSync(resolve(process.cwd(), "../../turbo.json"), "utf8"));
  expect(config.tasks["test:e2e:ci"].env).toContain("GITHUB_EVENT_NAME");
  expect(config.tasks["test:e2e:ci"].env).toContain("GITHUB_WORKFLOW_REF");
});

test("only main dispatches of the nightly workflow use the scheduled browser inventory", () => {
  const dispatch = (workflowRef: string) =>
    browserEventForWorkflow({
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_WORKFLOW_REF: `SXQHex/FtkSaaS/.github/workflows/${workflowRef}`,
    });
  const nightly = dispatch("frontend-nightly.yml@refs/heads/main");
  expect(nightly).toBe("schedule");
  expect(browserMatrixForEvent(nightly)).toEqual(browserMatrixForEvent("schedule"));
  expect(dispatch("frontend.yml@refs/heads/main")).toBe("workflow_dispatch");
  expect(dispatch("frontend-nightly.yml@refs/heads/topic")).toBe("workflow_dispatch");
});

test("nightly runs at 03:27 UTC on main and verifies the same build in every browser shard", () => {
  const config = workflow("frontend-nightly.yml");
  expect(config.on).toEqual({ schedule: [{ cron: "27 3 * * *" }], workflow_dispatch: null });
  expect(config.concurrency.group).toBe(
    "frontend-nightly-${{ github.ref }}-${{ github.event_name }}",
  );
  expect(config.permissions).toEqual({});
  const { build, browsers } = config.jobs;
  expect(build.if).toBe("github.ref == 'refs/heads/main'");
  expect(build.outputs.e2e_matrix).toBe("${{ steps.scope.outputs.e2e_matrix }}");
  expect(browsers.needs).toBe("build");
  expect(browsers.strategy.matrix).toBe("${{ fromJSON(needs.build.outputs.e2e_matrix) }}");
  for (const job of [build, browsers]) {
    expect(job.permissions).toEqual({ contents: "read" });
    expect(job.steps[0].with).toEqual({ ref: "${{ github.sha }}", "persist-credentials": false });
  }
  const steps = browsers.steps;
  expect(
    steps.find((step: { name?: string }) => step.name === "Download verified build").with,
  ).toMatchObject({
    "artifact-ids": "${{ needs.build.outputs.build_id }}",
    "digest-mismatch": "error",
  });
  expect(steps.map((step: { run?: string }) => step.run)).toEqual(
    expect.arrayContaining([
      "node apps/web/scripts/ci-build.mjs restore",
      "pnpm --filter @ftksaas/web test:e2e:ci",
    ]),
  );
});

test("affected tests combine feature suites with smoke and expand on uncertain impact", () => {
  const scope = (...paths: string[]) => ({
    paths: paths.map((path) => ({
      path,
      document: false,
      frontend: true,
      compatibility: false,
      regularSource: true,
    })),
  });
  const help = "apps/web/src/features/help/help-view.tsx";
  expect(
    affectedBrowserSpecs(scope(help, "apps/web/e2e/auth-events.spec.ts"), "synchronize"),
  ).toEqual([
    "auth-events.spec.ts",
    "auth-help.spec.ts",
    "auth-states.spec.ts",
    "login.spec.ts",
    "states.spec.ts",
    "static-build.spec.ts",
  ]);
  expect(affectedBrowserSpecs(scope(help, "packages/ui/src/components/button.tsx"))).toEqual([]);
  expect(affectedBrowserSpecs(scope(help, "apps/web/e2e/auth-fixture.ts"))).toEqual([]);
  expect(affectedBrowserSpecs(scope(help), "ready_for_review")).toEqual([]);
});
test("shared compatibility workflow performs type and graph checks without either application's test suite", () => {
  const config = workflow("frontend-compatibility.yml");
  expect(config.jobs.scope["runs-on"]).toBe("ubuntu-latest");
  expect(config.jobs.compatibility["runs-on"]).toBe("ubuntu-latest");
  const commands = config.jobs.compatibility.steps.flatMap((step: { run?: string }) =>
    step.run ? [step.run] : [],
  );
  expect(commands).toContain(
    "pnpm exec turbo run typecheck --filter=@ftksaas/web --filter=@ftksaas/ui",
  );
  expect(commands).toContain("pnpm --filter @ftksaas/web test:isolation");
  expect(
    commands.some((command: string) =>
      /(?:^|\s)(?:test:backend|test:clean|test:api|test:e2e|check:frontend|test:frontend)(?:$|\s)/.test(
        command,
      ),
    ),
  ).toBe(false);
});

test.each([
  ["frontend.yml", "frontend", ["checks", "browsers"]],
  ["frontend-compatibility.yml", "compatibility", ["compatibility"]],
] as const)(
  "%s gates existing jobs behind a dependency-free, source-bound selector",
  (file, output, jobs) => {
    const config = workflow(file);
    for (const event of ["pull_request"]) {
      expect(config.on[event].paths).toBeUndefined();
      expect(config.on[event]["paths-ignore"]).toBeUndefined();
      expect(config.on[event].branches).toEqual(["main"]);
    }
    expect(config.on.pull_request.types).toEqual([
      "opened",
      "synchronize",
      "reopened",
      // Draft-to-ready is handled by the gate; frontend only rechecks source/base changes.
      "edited",
    ]);
    expect(config.on.workflow_dispatch).toBeNull();
    expect(config.on.push).toBeUndefined();
    expect(config.concurrency.group).toContain(
      "github.event.changes.base == null && 'metadata' || 'source'",
    );
    expect(config.permissions).toEqual({});
    for (const [name, job] of Object.entries(config.jobs) as [
      string,
      { permissions: Record<string, string> },
    ][]) {
      // Only the frontend build job may read the logs that balance browser shards.
      if (output === "frontend" && name === "checks") {
        expect(job.permissions).toEqual({ contents: "read", actions: "read" });
        continue;
      }
      expect(job.permissions).toEqual({ contents: "read" });
    }
    const scope = config.jobs.scope;
    expect(scope.if).toBe("github.event.action != 'edited' || github.event.changes.base != null");
    expect(scope.outputs[output]).toBe(`\${{ steps.scope.outputs.${output} }}`);
    expect(scope.steps[0].with).toEqual({
      ref: "${{ github.sha }}",
      "fetch-depth": 0,
      "persist-credentials": false,
    });
    expect(scope.steps.flatMap((step: { run?: string }) => (step.run ? [step.run] : []))).toEqual([
      "node apps/web/scripts/ci-scope.mjs",
      ...(output === "frontend" ? ["node apps/web/scripts/ci-proof.mjs frontend"] : []),
    ]);
    for (const name of jobs) {
      expect(config.jobs[name].needs).toEqual(name === "browsers" ? ["scope", "checks"] : "scope");
      expect(config.jobs[name].if).toBe(`needs.scope.outputs.${output} == 'true'`);
    }
  },
);

const registry = "apps/backend/scripts/ci/document-paths.json";
const reviewed = [
  "apps/web/README.md",
  "apps/web/docs/todo.md",
  "packages/api-contracts/README.md",
];
function fixture(
  run: (repo: {
    dir: string;
    base: string;
    git: (...args: string[]) => string;
    write: (path: string, content: string | Uint8Array) => void;
    commit: () => string;
  }) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), "frontend-scope-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (path: string, content: string | Uint8Array) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "CI scope fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "core.filemode", "true");
    write(registry, JSON.stringify(reviewed));
    for (const path of reviewed) write(path, "# Initial document\n");
    run({ dir, base: commit(), git, write, commit });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("reviewed frontend and shared prose skip heavy work; mixed cumulative code still runs", () =>
  fixture(({ dir, base, write, commit }) => {
    for (const path of reviewed) write(path, "# Güncel belge\n");
    let head = commit();
    expect(selectScope(base, head, dir)).toMatchObject({ frontend: false, compatibility: false });
    write("apps/web/src/example.ts", "export const version = 1;");
    commit();
    write("apps/web/docs/todo.md", "# Later prose commit\n");
    head = commit();
    expect(selectScope(base, head, dir)).toMatchObject({ frontend: true, compatibility: false });
    write("packages/api-contracts/schema/contract.json", "{}");
    expect(selectScope(base, commit(), dir)).toMatchObject({ frontend: true, compatibility: true });
  }));

test.each([
  ["apps/web/docs/new.md", true, false],
  [".oxlintrc.json", true, false],
  [".oxlintrc.ui.json", true, false],
  [".oxfmtrc.json", true, false],
  ["packages/ui/src/button.tsx", true, false],
  ["apps/web/src/locales/tr/common.json", true, false],
  ["packages/i18n/locales/tr/common.json", true, false],
  ["vercel.json", true, false],
  [".github/workflows/frontend.yml", true, false],
  [".github/workflows/frontend-nightly.yml", true, false],
  [".github/workflows/frontend-compatibility.yml", false, true],
  ["packages/api-contracts/schema/contract.json", false, true],
  ["packages/typescript-config/base.json", false, true],
  ...["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "turbo.json", ".nvmrc"].map(
    (path) => [path, false, true] as const,
  ),
  ["apps/web/scripts/ci-scope.mjs", true, true],
  ["apps/web/tests/ci-scope.test.ts", true, true],
  ["apps/backend/database/example.sql", false, false],
] as const)("%s selects its required consumers", (path, frontend, compatibility) =>
  fixture(({ dir, base, write, commit }) => {
    write(path, "changed");
    expect(selectScope(base, commit(), dir)).toMatchObject({ frontend, compatibility });
  }),
);

test("changing the reviewed list cannot grant a same-change skip", () =>
  fixture(({ dir, base, write, commit }) => {
    write(registry, JSON.stringify([...reviewed, "apps/web/docs/new.md"]));
    write("apps/web/docs/new.md", "# New document");
    expect(selectScope(base, commit(), dir)).toMatchObject({ frontend: true, compatibility: true });
  }));

test("a large diff cannot hide a later frontend change", () =>
  fixture(({ dir, base, write, commit }) => {
    for (let i = 0; i < 3200; i++) write(`apps/backend/fixtures/${i}.txt`, "fixture");
    write("packages/ui/src/button.tsx", "export const Button = null;");
    const result = selectScope(base, commit(), dir);
    expect(result.paths).toHaveLength(3201);
    expect(result).toMatchObject({ frontend: true, compatibility: false });
  }));

test("deletions and both rename endpoints are inspected", () =>
  fixture(({ dir, base, write, commit }) => {
    rmSync(join(dir, reviewed[0]));
    expect(selectScope(base, commit(), dir)).toMatchObject({
      frontend: false,
      compatibility: false,
    });
    write("apps/web/src/old.ts", "plain text");
    const codeBase = commit();
    renameSync(join(dir, "apps/web/src/old.ts"), join(dir, reviewed[0]));
    const renamed = commit();
    expect(selectScope(codeBase, renamed, dir)).toMatchObject({ frontend: true });
    write("apps/web/src/new.ts", "plain text");
    rmSync(join(dir, reviewed[0]));
    expect(selectScope(renamed, commit(), dir)).toMatchObject({ frontend: true });
  }));

test("a renamed or removed browser spec forces full discovery", () =>
  fixture(({ dir, write, commit }) => {
    const oldSpec = "apps/web/e2e/old.spec.ts";
    write(oldSpec, "test fixture");
    const base = commit();
    renameSync(join(dir, oldSpec), join(dir, "apps/web/e2e/new.spec.ts"));
    expect(affectedBrowserSpecs(selectScope(base, commit(), dir))).toEqual([]);
  }));

test.each(["mode", "symlink", "nul", "utf8"])("%s cannot masquerade as reviewed prose", (kind) =>
  fixture(({ dir, base, write, commit }) => {
    const path = reviewed[0];
    if (kind === "mode") chmodSync(join(dir, path), 0o755);
    if (kind === "symlink") {
      rmSync(join(dir, path));
      symlinkSync("docs/todo.md", join(dir, path));
    }
    if (kind === "nul") write(path, "# doc\0payload");
    if (kind === "utf8") write(path, new Uint8Array([0xff, 0xfe]));
    const head = commit();
    expect(selectScope(base, head, dir).frontend).toBe(true);
    expect(selectScope(head, base, dir).frontend).toBe(true);
  }),
);

test("source errors fail closed, empty ranges, manual dispatch and nightly run checks", () =>
  fixture(({ dir, base }) => {
    expect(() => selectScope("0".repeat(40), base, dir)).toThrow("EXACT_SOURCE_REQUIRED");
    expect(() => selectScope("a".repeat(40), base, dir)).toThrow(/git cat-file/);
    expect(selectScope(base, base, dir)).toMatchObject({ frontend: true, compatibility: true });
    expect(eventScope("workflow_dispatch", {}, base, dir)).toMatchObject({
      frontend: true,
      compatibility: true,
    });
    expect(eventScope("schedule", {}, base, dir)).toEqual({
      frontend: true,
      compatibility: false,
      paths: [],
    });
    expect(() => eventScope("workflow_dispatch", {}, "a".repeat(40), dir)).toThrow(
      "CHECKOUT_SOURCE_MISMATCH",
    );
    expect(() =>
      eventScope("push", { before: base, after: base, ref: "refs/heads/other" }, base, dir),
    ).toThrow("PUSH_SOURCE_MISMATCH");
  }));

test("PR merge parents and main push range bind selection to the checked-out source", () =>
  fixture(({ dir, base, git, write, commit }) => {
    git("checkout", "-qb", "candidate");
    write(reviewed[0], "# PR document");
    const head = commit();
    git("checkout", "main");
    git("merge", "--no-ff", "-m", "merge", "candidate");
    const merge = git("rev-parse", "HEAD");
    const payload = { pull_request: { base: { sha: base }, head: { sha: head } } };
    expect(eventScope("pull_request", payload, merge, dir)).toMatchObject({
      frontend: false,
      compatibility: false,
    });
    expect(
      eventScope("push", { before: base, after: merge, ref: "refs/heads/main" }, merge, dir),
    ).toMatchObject({ frontend: false, compatibility: false });
    payload.pull_request.head.sha = base;
    expect(() => eventScope("pull_request", payload, merge, dir)).toThrow(
      "PR_MERGE_SOURCE_MISMATCH",
    );
    expect(() =>
      eventScope("push", { before: base, after: head, ref: "refs/heads/main" }, merge, dir),
    ).toThrow("PUSH_SOURCE_MISMATCH");
  }));
