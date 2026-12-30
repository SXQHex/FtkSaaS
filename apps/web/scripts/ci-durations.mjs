import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Packaged with the verified build, so every shard and rerun plans from the same bytes.
export const durationsFile = new URL("../.tmp/e2e-build/durations.json", import.meta.url);
const recentRuns = 5;
const seconds = { ms: 0.001, s: 1, m: 60 };
const passedTest =
  /✓\s+\d+ (\[[^\]]+\]) › (?:e2e\/)?(\S+?):\d+:\d+ › (.*) \(([\d.]+)(ms|s|m)\)\s*$/gm;

// Mean seconds per Playwright test-list line, read from list reporter job logs.
export function averageDurations(logs) {
  const samples = new Map();
  for (const log of logs) {
    for (const [, project, file, title, value, unit] of log.matchAll(passedTest)) {
      const line = `${project} › ${file} › ${title}`;
      samples.set(line, [...(samples.get(line) ?? []), Number(value) * seconds[unit]]);
    }
  }
  return Object.fromEntries(
    [...samples].map(([line, values]) => [
      line,
      values.reduce((sum, value) => sum + value, 0) / values.length,
    ]),
  );
}

async function recentLogs(env) {
  const signal = AbortSignal.timeout(60_000);
  const api = async (path) => {
    const response = await fetch(
      `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/actions/${path}`,
      { headers: { authorization: `Bearer ${env.GH_TOKEN}` }, signal },
    );
    assert.ok(response.ok, `GitHub API ${response.status}: ${path}`);
    return response;
  };
  const { workflow_runs: runs } = await (
    await api("workflows/frontend.yml/runs?event=pull_request&status=success&per_page=100")
  ).json();
  const logs = [];
  let used = 0;
  for (const run of runs) {
    const { jobs } = await (await api(`runs/${run.id}/jobs?filter=all&per_page=100`)).json();
    // Document-only runs skip the browsers; jobs kept by a rerun have no steps or log.
    const browsers = jobs.filter(
      (job) =>
        job.name.startsWith("browsers (") && job.conclusion === "success" && job.steps?.length,
    );
    if (!browsers.length) continue;
    logs.push(
      ...(await Promise.all(
        browsers.map(async (job) => (await api(`jobs/${job.id}/logs`)).text()),
      )),
    );
    console.log(`Durations from run ${run.id}: ${browsers.length} browser jobs`);
    if (++used === recentRuns) break;
  }
  return logs;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // Durations only balance the shards; ci-e2e.mjs proves coverage without them.
  try {
    const durations = averageDurations(await recentLogs(process.env));
    const count = Object.keys(durations).length;
    assert.ok(count, "No browser test durations found");
    writeFileSync(durationsFile, JSON.stringify(durations));
    console.log(`Recorded mean durations of ${count} browser tests`);
  } catch (error) {
    console.log(`::warning::Shards fall back to equal test weights: ${error.message}`);
  }
}
