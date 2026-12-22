import { beforeEach, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { countUnstartedImports, readAudit, readAuditCsv, readTracking } from "./audit-read";
const call = vi.hoisted(() => vi.fn());
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call }) }));
const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const input = {
  period: "all" as const,
  anchor: "2026-11-17T12:00:00Z",
  timezone: "Europe/Istanbul",
};
const audit = {
  id: id(4),
  created_at: "2026-11-15T12:00:00Z",
  action: "person_update_v1",
  subject: { type: "people", id: id(5) },
  actor_display: "Sentetik yönetici",
  subject_title: "Sentetik kişi",
  module: "M03",
  result: "recorded",
  reason: null,
  diff: null,
};
const tracking = {
  kind: "job",
  id: id(4),
  created_at: audit.created_at,
  operation: "report_build_v1",
  state: "retry_wait",
  expires_at: null,
  progress_count: 3,
  total_count: null,
  safe_error_code: "TEMPORARY_FAILURE",
  next_attempt_at: "2026-11-17T12:10:00Z",
  result_reference: null,
};
const totals = {
  total: 19,
  previews: 6,
  operations: 8,
  jobs: 5,
  attention: 7,
  running: 2,
  retry: 3,
  completed: 8,
};
beforeEach(() => call.mockReset());
it("omits interval for all retained records, binds native filters and never requests an audit export", async () => {
  call.mockResolvedValue({ items: [audit], as_of: input.anchor, next_cursor: "next" });
  await readAudit(scope, {
    ...input,
    module: "M03",
    result: "recorded",
    query: "  kişi ",
    cursor: "before",
  });
  expect(call.mock.calls[0]![0]).toBe("audit_list_v1");
  expect(call.mock.calls[0]![1]).toMatchObject({
    center_id: scope.centerId,
    module: "M03",
    result: "recorded",
    query: "kişi",
    page: { limit: 20, cursor: "before" },
  });
  expect(call.mock.calls[0]![1]).not.toHaveProperty("interval");
});
it("uses center-local midnight for today and binds a stable end instant across cursor pages", async () => {
  call.mockResolvedValue({ items: [], as_of: input.anchor, next_cursor: null });
  await readAudit(scope, { ...input, period: "1" });
  await readAudit(scope, { ...input, period: "1", cursor: "next" });
  expect(call.mock.calls[0]![1].interval).toEqual({
    starts_at: "2026-11-16T21:00:00Z",
    ends_at: input.anchor,
  });
  expect(call.mock.calls[1]![1].interval).toEqual(call.mock.calls[0]![1].interval);
});
it("exports the filtered center without a cursor and rejects a foreign filename", async () => {
  const csv = {
    filename: `audit-${scope.centerId}.csv`,
    mime: "text/csv",
    csv: "id\r\n",
    row_count: 0,
    as_of: input.anchor,
  };
  call.mockResolvedValueOnce(csv).mockResolvedValueOnce({ ...csv, filename: `audit-${id(9)}.csv` });
  await expect(
    readAuditCsv(scope, { ...input, module: "M03", query: " kişi ", cursor: "old" }),
  ).resolves.toEqual(csv);
  expect(call.mock.calls[0]![0]).toBe("audit_center_export_v1");
  expect(call.mock.calls[0]![1]).toMatchObject({
    org_id: scope.orgId,
    center_id: scope.centerId,
    module: "M03",
    query: "kişi",
  });
  expect(call.mock.calls[0]![1]).not.toHaveProperty("page");
  await expect(readAuditCsv(scope, input)).rejects.toThrow("AUDIT_SOURCE_INVALID");
});
it("rejects invented result filters, cross-module rows and non-recorded events", async () => {
  await expect(readAudit(scope, { ...input, result: "failed" })).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
  call.mockResolvedValue({ items: [{ ...audit, module: "M09" }], as_of: input.anchor });
  await expect(readAudit(scope, { ...input, module: "M03" })).rejects.toThrow();
  call.mockResolvedValue({ items: [{ ...audit, result: "failed" }], as_of: input.anchor });
  await expect(readAudit(scope, input)).rejects.toThrow();
});
it("keeps native counters independent of visible row count, kind and state", async () => {
  call.mockResolvedValue({
    items: [tracking],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  const data = await readTracking(scope, {
    ...input,
    kind: "job",
    state: "retry_wait",
    query: "report_build_v1",
  });
  expect(data.summary).toEqual(totals);
  expect(data.items[0]?.total_count).toBeNull();
  expect(data.items[0]?.next_attempt_at).toBe(tracking.next_attempt_at);
  expect(call.mock.calls[0]![0]).toBe("tracking_directory_get_v1");
});
it("rejects repeated cursors, duplicate native keys and impossible progress", async () => {
  call.mockResolvedValue({
    items: [tracking],
    summary: totals,
    as_of: input.anchor,
    next_cursor: "same",
  });
  await expect(readTracking(scope, { ...input, cursor: "same" })).rejects.toThrow();
  call.mockResolvedValue({
    items: [tracking, tracking],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  await expect(readTracking(scope, input)).rejects.toThrow();
  call.mockResolvedValue({
    items: [{ ...tracking, total_count: 2 }],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  await expect(readTracking(scope, input)).rejects.toThrow();
});
it("does not collapse separate operation and job entries that share a domain id", async () => {
  call.mockResolvedValue({
    items: [
      {
        ...tracking,
        kind: "operation",
        state: "succeeded",
        progress_count: null,
        total_count: null,
        next_attempt_at: null,
      },
      tracking,
    ],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  expect((await readTracking(scope, input)).items).toHaveLength(2);
});
const attentionTotals = {
  total: 4,
  previews: 1,
  partial_imports: 1,
  report_retries: 1,
  automation_runs: 1,
};
const run = {
  run_id: id(7),
  initiator_kind: "automation",
  initiator_person_id: null,
  initiator_display_name: null,
  center_id: scope.centerId,
  automation_id: id(8),
  automation_version: 1,
  automation_name: "Sentetik otomasyon",
  created_at: audit.created_at,
  state: "partial",
  job_count: 3,
  succeeded_count: 2,
  failed_count: 1,
  cancelled_count: 0,
  in_progress_count: 0,
  retry_available_count: 1,
  email_accepted_count: 0,
  email_delivered_count: 0,
  target_count: 3,
};
const runRow = {
  ...tracking,
  kind: "automation_run",
  id: run.run_id,
  operation: "automation_run_v1",
  state: run.state,
  total_count: 3,
  safe_error_code: null,
  next_attempt_at: null,
  result_reference: { type: "automations", id: run.automation_id },
  automation_run: run,
};
it("reads the published attention breakdown and automation runs, and validates both", async () => {
  const summary = { ...totals, automation_runs: 1, needs_attention: attentionTotals };
  const page = { items: [tracking, runRow], summary, as_of: input.anchor, next_cursor: null };
  call.mockResolvedValueOnce(page);
  const data = await readTracking(scope, input);
  expect(data.summary.needs_attention).toEqual(attentionTotals);
  expect(data.items.map((row) => row.kind)).toEqual(["job", "automation_run"]);
  call.mockResolvedValueOnce({
    ...page,
    summary: { ...summary, needs_attention: { ...attentionTotals, previews: -1 } },
  });
  await expect(readTracking(scope, input)).rejects.toThrow();
  call.mockResolvedValueOnce({ ...page, items: [{ ...runRow, automation_run: undefined }] });
  await expect(readTracking(scope, input)).rejects.toThrow("AUDIT_SOURCE_INVALID");
  call.mockResolvedValueOnce({
    ...page,
    items: [{ ...runRow, automation_run: { ...run, run_id: id(9) } }],
  });
  await expect(readTracking(scope, input)).rejects.toThrow("AUDIT_SOURCE_INVALID");
});

it("asks for attempts, action codes and the short record code, and rejects a foreign outcome", async () => {
  const denied = { ...audit, result: "rejected", error_code: "FORBIDDEN" };
  call.mockResolvedValue({ items: [denied], as_of: input.anchor, next_cursor: null });
  await readAudit(scope, {
    ...input,
    query: "AU-1A2B",
    actions: ["freeze_apply_v1"],
    outcome: "rejected",
    newestFirst: true,
  });
  expect(call.mock.calls[0]![1]).toMatchObject({
    query: "#1A2B",
    query_actions: ["freeze_apply_v1"],
    outcome: "rejected",
    page: { sort: "created_at_desc" },
  });
  await expect(readAudit(scope, { ...input, outcome: "all" })).resolves.toBeDefined();
  // İşlem kodları arama metni olmadan gönderilmez; kaynak bunu reddeder.
  expect(call.mock.calls[1]![1]).not.toHaveProperty("query_actions");
  await expect(readAudit(scope, input)).rejects.toThrow("AUDIT_SOURCE_INVALID");
});
it("counts only the failed imports that never reached their rows", async () => {
  const failed = {
    ...tracking,
    operation: "import_rows_process_v1",
    state: "failed",
    progress_count: null,
    next_attempt_at: null,
  };
  const import_result = {
    outcome: "not_applied",
    total_rows: 7,
    applied_rows: 0,
    replayed_rows: 0,
    skipped_rows: 0,
    failed_rows: 0,
    unprocessed_rows: 7,
  };
  call.mockResolvedValue({
    items: [
      failed,
      { ...failed, id: id(5), import_result },
      { ...failed, id: id(6), operation: "report_build_v1" },
    ],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  await expect(countUnstartedImports(scope)).resolves.toEqual({ count: 1, more: false });
  expect(call.mock.calls[0]![1]).toMatchObject({ kind: "job", state: "failed" });
});
it("reads the operations directory one request at a time", async () => {
  const page = { items: [tracking], summary: totals, as_of: input.anchor, next_cursor: null };
  let release: ((value: unknown) => void) | undefined;
  call.mockReset();
  call.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
  call.mockRejectedValueOnce(new Error("SERVICE_UNAVAILABLE"));
  call.mockResolvedValue(page);
  const left = new AbortController();
  const first = readTracking(scope, input);
  const second = readTracking(scope, input);
  const dropped = readTracking(scope, input, {
    client: new QueryClient(),
    signal: left.signal,
  });
  const last = readTracking(scope, input);
  const outcomes = Promise.allSettled([first, second, dropped, last]);
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  left.abort();
  release!(page);
  // Hata veya vazgeçilen okuma sırayı durdurmaz; vazgeçilen okuma istek göndermez.
  expect((await outcomes).map((row) => row.status)).toEqual([
    "fulfilled",
    "rejected",
    "rejected",
    "fulfilled",
  ]);
  expect(call).toHaveBeenCalledTimes(3);
});
