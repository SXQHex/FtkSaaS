import { beforeEach, expect, it, vi } from "vitest";
import {
  readAudit,
  readNewestTracking,
  readTracking,
  retryDispatch,
  retryExport,
  startAuditExport,
} from "./audit-read";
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
it("starts the export with the list's own filters and one repeatable key", async () => {
  call.mockResolvedValueOnce({ job_id: id(6), state: "pending" });
  await expect(
    startAuditExport(
      scope,
      { ...input, module: "M03", query: " kişi ", cursor: "old", outcome: "all" },
      id(7),
    ),
  ).resolves.toBe(id(6));
  expect(call.mock.calls[0]![0]).toBe("audit_center_export_v1");
  expect(call.mock.calls[0]![1]).toMatchObject({
    org_id: scope.orgId,
    center_id: scope.centerId,
    module: "M03",
    query: "kişi",
    outcome: "all",
    operation_key: id(7),
  });
  expect(call.mock.calls[0]![1]).not.toHaveProperty("page");
  call.mockResolvedValueOnce({ job_id: "audit.csv", state: "pending" });
  await expect(startAuditExport(scope, input, id(7))).rejects.toThrow();
});
it("restarts an organization export outside any center", async () => {
  call.mockResolvedValue({ job_id: id(6), state: "pending" });
  await retryExport(scope, { id: id(5), kind: "organization_export" }, id(7));
  await retryExport(scope, { id: id(5), kind: "audit_export" }, id(7));
  expect(call.mock.calls.map(([, request]) => request.center_id)).toEqual([null, scope.centerId]);
  expect(call.mock.calls[0]![1]).toMatchObject({ retry_job_id: id(5), operation_key: id(7) });
});
it("resends one announcement and rejects another one's answer", async () => {
  call.mockResolvedValueOnce({ operation_id: id(6), dispatch_id: id(5), queued_count: 2 });
  await expect(retryDispatch(scope, id(5), id(7))).resolves.toBe(2);
  expect(call.mock.calls[0]![0]).toBe("notification_dispatch_retry_v1");
  expect(call.mock.calls[0]![1]).toMatchObject({ dispatch_id: id(5), operation_key: id(7) });
  call.mockResolvedValueOnce({ operation_id: id(6), dispatch_id: id(9), queued_count: 2 });
  await expect(retryDispatch(scope, id(5), id(7))).rejects.toThrow("AUDIT_SOURCE_INVALID");
});
it("rejects an announcement whose e-mail results do not add up", async () => {
  const dispatch = {
    kind: "session_cancelled",
    state: "partial",
    recipient_count: 3,
    in_app_count: 3,
    email_delivered_count: 1,
    email_pending_count: 0,
    email_failed_count: 1,
    email_off_count: 1,
    email_unavailable_count: 0,
    retryable_count: 1,
    failed_recipients: [],
  };
  const page = (notification_dispatch?: object) => ({
    items: [
      {
        ...tracking,
        kind: "notification_dispatch",
        operation: "session_cancel_apply_v1",
        state: "partial",
        next_attempt_at: null,
        notification_dispatch,
      },
    ],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  call.mockResolvedValueOnce(page(dispatch));
  expect((await readTracking(scope, { ...input, kind: "tracked" })).items).toHaveLength(1);
  for (const broken of [{ ...dispatch, email_failed_count: 2 }, undefined]) {
    call.mockResolvedValueOnce(page(broken));
    await expect(readTracking(scope, { ...input, kind: "tracked" })).rejects.toThrow(
      "AUDIT_SOURCE_INVALID",
    );
  }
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
it("asks the source for one card's rows and validates every card count", async () => {
  const cards = { attention: 1, running: 0, retry: 0, completed: 8 };
  const page = {
    items: [tracking],
    summary: { ...totals, cards },
    as_of: input.anchor,
    next_cursor: null,
  };
  call.mockResolvedValue(page);
  const data = await readNewestTracking(
    scope,
    "all",
    undefined,
    undefined,
    { query: "uyeler" },
    "attention",
  );
  expect(data.items).toHaveLength(1);
  expect(data.first.summary.cards).toEqual(cards);
  expect(call).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[0]![1]).toMatchObject({ kind: "all", card: "attention", query: "uyeler" });
  expect(call.mock.calls[0]![1]).not.toHaveProperty("state");
  call.mockResolvedValue({ ...page, summary: { ...totals, cards: { ...cards, retry: -1 } } });
  await expect(readTracking(scope, { ...input, card: "retry" })).rejects.toThrow();
});
it("reads the operations list from its own set and accepts every kind in it", async () => {
  call.mockResolvedValue({
    items: [tracking, { ...tracking, id: "01900000-0000-7000-8000-0000000000aa", kind: "preview" }],
    summary: totals,
    as_of: input.anchor,
    next_cursor: null,
  });
  const data = await readTracking(scope, { ...input, kind: "tracked" });
  expect(data.items).toHaveLength(2);
  expect(call.mock.calls[0]![1]).toMatchObject({ kind: "tracked" });
  expect(call.mock.calls[0]![1]).not.toHaveProperty("summary_scope");
  await expect(readTracking(scope, { ...input, kind: "preview" })).rejects.toThrow(
    "AUDIT_SOURCE_INVALID",
  );
});
