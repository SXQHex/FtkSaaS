import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationDefinition, AutomationJobView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import {
  automationKeys,
  automationLegacyJobsQuery,
  automationScreenState,
  readbackAutomationDirectory,
  resolveAutomationCenter,
  useAutomationDirectory,
} from "./automation-query";
import { segmentPageQuery } from "./automation";

const call = vi.hoisted(() => vi.fn());
const contexts = vi.hoisted(() => [] as ({ signal: AbortSignal } | undefined)[]);
vi.mock("../../lib/scoped-backend", () => ({
  scopedBackend: async (_scope: unknown, _signal: unknown, context?: { signal: AbortSignal }) => {
    contexts.push(context);
    return { call };
  },
}));

const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const center = { timezone: "Europe/Istanbul" };
const definition = (n: number, segment: string | null, enabled = true): AutomationDefinition => ({
  name: `Sentetik ${n}`,
  segment_id: segment,
  trigger: { kind: "entitlement_expiring", offset_days: 7 },
  action: { kind: "create_followup", channel: "in_app", template_key: "Sentetik görev" },
  execution_center_ids: [scope.centerId],
  enabled,
});
const job = (n: number, patch: Partial<AutomationJobView> = {}): AutomationJobView => ({
  id: id(100 + n),
  version: 1,
  center_id: scope.centerId,
  person_id: id(200 + n),
  state: "succeeded",
  attempts: 1,
  next_attempt_at: null,
  safe_error_code: null,
  result_reference: null,
  retry_available: false,
  ...patch,
});
function automationRow(n: number, value: AutomationDefinition, jobs: AutomationJobView[]) {
  const entity = { type: "automations", id: id(n) };
  return {
    operation: "automation_save_v1",
    exists: true,
    entity,
    state: "active",
    versions: [{ entity, version: 1 }],
    current: {
      operation: "automation_save_v1",
      values: {
        automation_id: id(n),
        scope: { kind: "center", center_id: scope.centerId },
        definition: value,
        recent_jobs: jobs,
      },
    },
  };
}
function segmentRow(n: number, name: string) {
  const entity = { type: "segments", id: id(n) };
  return {
    operation: "segment_save_v1",
    exists: true,
    entity,
    state: "active",
    versions: [{ entity, version: 1 }],
    current: {
      operation: "segment_save_v1",
      values: {
        segment_id: id(n),
        scope: { kind: "center", center_id: scope.centerId },
        name,
        definition: { all: [{ field: "remaining_credits", operator: "lte", value: 2 }] },
      },
    },
  };
}
type Request = {
  operation: string;
  selector: { key: Record<string, unknown> };
  page: { cursor?: string; limit?: number };
};
let automationPages: Record<string, { items: unknown[]; next_cursor: string | null }>;
let automationFailure: BackendError | undefined;
const segmentPage = { items: [segmentRow(20, "Hakkı azalanlar")], next_cursor: null };
const requests = () =>
  call.mock.calls.map(([, request]) => request as Request).filter((request) => request.selector);
const automationReads = () =>
  requests().filter((r) => r.operation === "automation_save_v1" && !r.selector.key.discovery);
let retryAvailable: number;
const queuePage = () => ({
  as_of: "2026-11-04T08:00:00.000000Z",
  items: [],
  next_cursor: null,
  automation_queue_summary: {
    total: retryAvailable,
    pending: 0,
    running: 0,
    retry_wait: 0,
    succeeded: 0,
    failed: retryAvailable,
    cancelled: 0,
    notifications_created: 0,
    followups_created: 0,
    email_delivery: "not_supported",
    retry_available: retryAvailable,
  },
});
const segmentReads = () => requests().filter((r) => r.operation === "segment_save_v1");

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
  automationFailure = undefined;
  retryAvailable = 1;
  automationPages = {
    first: {
      items: [
        automationRow(10, definition(10, id(20)), [
          job(1, { state: "failed", retry_available: true }),
          job(2),
        ]),
        automationRow(11, definition(11, null, false), []),
      ],
      next_cursor: null,
    },
  };
  contexts.length = 0;
  call.mockReset();
  call.mockImplementation(async (_operation: string, request: Request) => {
    if (request.operation === "segment_save_v1") return segmentPage;
    if (automationFailure) throw automationFailure;
    if (request.selector.key.discovery === "jobs") return queuePage();
    return automationPages[request.page.cursor ?? "first"];
  });
});

describe("automationLegacyJobsQuery", () => {
  function nativeJob(n: number, linked: boolean) {
    const item = job(n, {
      created_at: "2026-11-04T08:00:00Z",
      automation_id: id(6),
      automation_version: 1,
      automation_name: "Sentetik otomasyon",
      configuration_creator_person_id: id(7),
      initiator_kind: "automation",
      run_id: linked ? id(8) : null,
    });
    const entity = { type: "outbox_jobs", id: item.id };
    return {
      operation: "automation_save_v1",
      exists: true,
      entity,
      state: item.state,
      versions: [{ entity, version: item.version }],
      current: null,
      automation_job: item,
    };
  }

  it("leaves no empty history page when unread jobs all belong to runs", async () => {
    call
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(1, true)], next_cursor: "next" })
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(2, true)] });

    await expect(client.fetchQuery(automationLegacyJobsQuery(scope))).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(requests().map((request) => request.page.cursor)).toEqual([undefined, "next"]);
    expect(requests().map((request) => request.page.limit)).toEqual([10, 200]);
  });

  it("looks past linked pages before exposing a standalone-job continuation", async () => {
    const first = nativeJob(1, false);
    const last = nativeJob(4, false);
    call
      .mockResolvedValueOnce({ ...queuePage(), items: [first], next_cursor: "linked" })
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(2, true)], next_cursor: "older" })
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(3, true)], next_cursor: "legacy" })
      .mockResolvedValue({ ...queuePage(), items: [last] });

    await expect(client.fetchQuery(automationLegacyJobsQuery(scope))).resolves.toMatchObject({
      items: [first.automation_job],
      nextCursor: "legacy",
    });
    await expect(
      client.fetchQuery(automationLegacyJobsQuery(scope, "legacy")),
    ).resolves.toMatchObject({
      items: [last.automation_job],
      nextCursor: null,
    });
    expect(requests().map((request) => request.page.cursor)).toEqual([
      undefined,
      "linked",
      "older",
      "legacy",
      "legacy",
    ]);
  });

  it("rejects a loop in skipped native pages", async () => {
    call
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(1, true)], next_cursor: "a" })
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(2, true)], next_cursor: "b" })
      .mockResolvedValueOnce({ ...queuePage(), items: [nativeJob(3, true)], next_cursor: "a" });

    await expect(client.fetchQuery(automationLegacyJobsQuery(scope))).rejects.toThrow(
      "AUTOMATION_CURSOR_UNAVAILABLE",
    );
  });
});

describe("useAutomationDirectory", () => {
  it("reads one automation page and the shared first segment page for visible names", async () => {
    const hook = renderHook(() => useAutomationDirectory(scope, { center, active: true }), {
      wrapper,
    });
    expect(hook.result.current.state).toBe("loading");
    expect(hook.result.current.rows).toBeNull();
    await waitFor(() => expect(hook.result.current.state).toBe("success"));
    await waitFor(() =>
      expect(hook.result.current.rows?.[0]?.segment).toEqual({
        kind: "named",
        name: "Hakkı azalanlar",
      }),
    );
    const current = hook.result.current;
    expect(current.rows?.[1]?.segment).toEqual({ kind: "none" });
    expect(current.rows?.[0]?.lastJob).toEqual({
      kind: "job",
      state: "failed",
      tone: "bad",
      at: null,
      retryAvailable: true,
    });
    expect(current.rows?.[1]?.lastJob).toEqual({ kind: "never" });
    expect(current.banner).toEqual({ retryableJobs: 1 });
    expect(current.footer).toEqual({ total: 2, enabled: 1 });
    expect(current.summary.segments).toEqual({ exact: true, value: 1 });
    expect(current.tabCounts).toEqual({ automations: 2, segments: 1, jobs: 1 });
    expect(current.pagination).toEqual({
      index: 0,
      hasPrevious: false,
      hasNext: false,
      hasMultiplePages: false,
      visible: false,
    });
    expect(automationReads()).toHaveLength(1);
    expect(segmentReads()).toHaveLength(1);
    expect(client.getQueryData(automationKeys.automations(scope))).toBeDefined();
    expect(client.getQueryData(segmentPageQuery(scope).queryKey)).toBeDefined();
    expect(automationKeys.segments(scope)).toEqual(segmentPageQuery(scope).queryKey);
  });

  it("reads segments only for the visible tab, also for the Segmentler pill without names", async () => {
    const hidden = renderHook(() => useAutomationDirectory(scope, { center, active: false }), {
      wrapper,
    });
    await waitFor(() => expect(hidden.result.current.state).toBe("success"));
    expect(segmentReads()).toHaveLength(0);
    expect(hidden.result.current.rows?.[0]?.segment).toEqual({ kind: "unresolved" });
    expect(hidden.result.current.summary.segments).toEqual({ exact: false });
    expect(hidden.result.current.tabCounts.segments).toBeNull();
    hidden.unmount();

    client.clear();
    call.mockClear();
    retryAvailable = 0;
    automationPages.first = {
      items: [automationRow(11, definition(11, null), [])],
      next_cursor: null,
    };
    const plain = renderHook(() => useAutomationDirectory(scope, { center, active: true }), {
      wrapper,
    });
    await waitFor(() => expect(plain.result.current.tabCounts.segments).toBe(1));
    expect(segmentReads()).toHaveLength(1);
    expect(plain.result.current.rows?.[0]?.segment).toEqual({ kind: "none" });
    await waitFor(() =>
      expect(plain.result.current.summary.retryableJobs).toEqual({ exact: true, value: 0 }),
    );
    expect(plain.result.current.banner).toBeNull();
    expect(plain.result.current.tabCounts).toEqual({ automations: 1, segments: 1, jobs: null });
  });

  it("passes the Query signal to the native read and aborts it on unmount", async () => {
    let resolve = () => {};
    call.mockImplementation(
      (_operation: string, request: Request) =>
        new Promise((done) => {
          resolve = () => done(automationPages[request.page.cursor ?? "first"]);
        }),
    );
    const hook = renderHook(() => useAutomationDirectory(scope, { center, active: false }), {
      wrapper,
    });
    // The page read and the scope retry summary read each get their own Query signal.
    await waitFor(() => expect(contexts).toHaveLength(2));
    const signals = contexts.map((context) => context!.signal);
    for (const signal of signals) {
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);
    }
    hook.unmount();
    for (const signal of signals) expect(signal.aborted).toBe(true);
    resolve();
  });

  it("starts no read until the center resolves and maps a denied center to forbidden", async () => {
    const pending = renderHook(
      () => useAutomationDirectory(scope, { center: undefined, active: true }),
      { wrapper },
    );
    expect(pending.result.current.state).toBe("loading");
    const denied = renderHook(() => useAutomationDirectory(scope, { center: null, active: true }), {
      wrapper,
    });
    expect(denied.result.current.state).toBe("forbidden");
    expect(denied.result.current.rows).toBeNull();
    await Promise.resolve();
    expect(call).not.toHaveBeenCalled();
  });

  it.each([
    ["PLAN_FEATURE_UNAVAILABLE", "plan-denied"],
    ["FORBIDDEN", "forbidden"],
    ["SERVICE_UNAVAILABLE", "error"],
  ] as const)("maps a native %s read to %s without rows", async (code, state) => {
    automationFailure = new BackendError({ code, retryable: false, trace_id: id(99) });
    const hook = renderHook(() => useAutomationDirectory(scope, { center, active: true }), {
      wrapper,
    });
    await waitFor(() => expect(hook.result.current.state).toBe(state));
    expect(hook.result.current.rows).toBeNull();
    expect(hook.result.current.banner).toBeNull();
    expect(hook.result.current.footer).toBeNull();
    expect(hook.result.current.tabCounts.automations).toBeNull();
    expect(hook.result.current.tabCounts.jobs).toBeNull();
    expect(automationReads()).toHaveLength(1);
    automationFailure = undefined;
    act(() => hook.result.current.onRetry());
    await waitFor(() => expect(hook.result.current.state).toBe("success"));
    expect(automationReads()).toHaveLength(2);
  });

  it("reports an empty first page as empty", async () => {
    automationPages.first = { items: [], next_cursor: null };
    retryAvailable = 0;
    const hook = renderHook(() => useAutomationDirectory(scope, { center, active: true }), {
      wrapper,
    });
    await waitFor(() => expect(hook.result.current.state).toBe("empty"));
    expect(hook.result.current.rows).toEqual([]);
    expect(hook.result.current.footer).toEqual({ total: 0, enabled: 0 });
    expect(hook.result.current.banner).toBeNull();
  });

  it("pages by native cursor and hides totals while more than one page exists", async () => {
    automationPages.first = { ...automationPages.first!, next_cursor: "second" };
    automationPages.second = {
      items: [automationRow(12, definition(12, null), [])],
      next_cursor: null,
    };
    const hook = renderHook(() => useAutomationDirectory(scope, { center, active: true }), {
      wrapper,
    });
    await waitFor(() => expect(hook.result.current.state).toBe("success"));
    expect(hook.result.current.pagination).toMatchObject({
      hasNext: true,
      hasMultiplePages: true,
      visible: true,
    });
    expect(hook.result.current.footer).toBeNull();
    // WF16: the scope queue summary is exact on every directory page, unlike page totals.
    await waitFor(() => expect(hook.result.current.banner).toEqual({ retryableJobs: 1 }));
    act(() => hook.result.current.onPageChange("next"));
    await waitFor(() => expect(hook.result.current.records?.[0]?.id).toBe(id(12)));
    expect(automationReads().at(-1)?.page).toMatchObject({ cursor: "second" });
    expect(hook.result.current.pagination).toEqual({
      index: 1,
      hasPrevious: true,
      hasNext: false,
      hasMultiplePages: true,
      visible: true,
    });
    expect(hook.result.current.footer).toBeNull();
    act(() => hook.result.current.resetPages());
    await waitFor(() => expect(hook.result.current.pagination.index).toBe(0));
    expect(hook.result.current.records?.[0]?.id).toBe(id(10));
  });

  it("rejects a continuation that loops back to a visited cursor", async () => {
    automationPages.first = { ...automationPages.first!, next_cursor: "second" };
    automationPages.second = { items: [], next_cursor: "second" };
    const hook = renderHook(() => useAutomationDirectory(scope, { center, active: true }), {
      wrapper,
    });
    await waitFor(() => expect(hook.result.current.state).toBe("success"));
    act(() => hook.result.current.onPageChange("next"));
    await waitFor(() => expect(hook.result.current.state).toBe("error"));
    expect((hook.result.current.error as Error).message).toBe("AUTOMATION_CURSOR_UNAVAILABLE");
  });

  it("hides a stale retry count after another tab's write and validates once on activation", async () => {
    const hook = renderHook(({ active }) => useAutomationDirectory(scope, { center, active }), {
      wrapper,
      initialProps: { active: true },
    });
    await waitFor(() => expect(hook.result.current.banner).toEqual({ retryableJobs: 1 }));
    hook.rerender({ active: false });
    retryAvailable = 0;
    automationPages.first = {
      items: [
        automationRow(10, definition(10, id(20)), [
          job(1, { state: "pending", version: 2 }),
          job(2),
        ]),
        automationRow(11, definition(11, null, false), []),
      ],
      next_cursor: null,
    };
    await act(async () => {
      await client.invalidateQueries({ queryKey: automationKeys.all(scope), refetchType: "none" });
    });
    expect(hook.result.current.banner).toBeNull();
    expect(hook.result.current.summary.retryableJobs).toEqual({ exact: false });
    expect(automationReads()).toHaveLength(1);
    hook.rerender({ active: true });
    await waitFor(() => expect(automationReads()).toHaveLength(2));
    await waitFor(() =>
      expect(hook.result.current.summary.retryableJobs).toEqual({ exact: true, value: 0 }),
    );
    expect(hook.result.current.banner).toBeNull();
    expect(hook.result.current.rows?.[0]?.lastJob).toMatchObject({
      state: "pending",
      tone: "soft",
    });
  });

  it("ignores page changes while a write holds the lock", async () => {
    automationPages.first = { ...automationPages.first!, next_cursor: "second" };
    const hook = renderHook(
      () => useAutomationDirectory(scope, { center, active: true, locked: true, write: "writing" }),
      { wrapper },
    );
    await waitFor(() => expect(hook.result.current.records).toBeDefined());
    expect(hook.result.current.state).toBe("pending-write");
    act(() => hook.result.current.onPageChange("next"));
    expect(hook.result.current.pagination.index).toBe(0);
    act(() => hook.result.current.onRetry());
    expect(automationReads()).toHaveLength(1);
  });
});

describe("readbackAutomationDirectory", () => {
  it("marks every automation family stale without refetching and reads only the first page", async () => {
    automationPages.first = { ...automationPages.first!, next_cursor: "second" };
    automationPages.second = {
      items: [automationRow(12, definition(12, null), [])],
      next_cursor: null,
    };
    const second = automationKeys.automations(scope, "second");
    const jobs = automationKeys.jobs(scope, "", "all");
    const choices = automationKeys.segmentChoices(scope);
    const discovery = automationKeys.discovery(scope);
    const otherCenter = automationKeys.automations({ ...scope, centerId: id(4) });
    for (const key of [second, jobs, choices, discovery, otherCenter])
      client.setQueryData(key, { cached: true });
    client.setQueryData(automationKeys.automations(scope), { items: [], next_cursor: null });

    const page = await readbackAutomationDirectory(client, scope);

    expect(page.items.map((row) => row.id)).toEqual([id(10), id(11)]);
    expect(automationReads()).toHaveLength(1);
    expect(automationReads()[0]?.page.cursor).toBeUndefined();
    expect(client.getQueryState(automationKeys.automations(scope))?.isInvalidated).toBe(false);
    expect(client.getQueryData(automationKeys.automations(scope))).toEqual(page);
    for (const key of [second, jobs, choices, discovery]) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(client.getQueryData(key)).toEqual({ cached: true });
    }
    expect(client.getQueryState(otherCenter)?.isInvalidated).toBe(false);
  });

  it("propagates a failed readback so the command keeps saved-unread", async () => {
    automationFailure = new BackendError({
      code: "SERVICE_UNAVAILABLE",
      retryable: true,
      trace_id: id(98),
    });
    await expect(readbackAutomationDirectory(client, scope)).rejects.toBe(automationFailure);
    expect(automationReads()).toHaveLength(1);
  });
});

describe("resolveAutomationCenter", () => {
  const workspace = (centers: { id: string; accessible: boolean }[], selected = scope.orgId) =>
    ({
      data: {
        selected: { id: selected },
        centers: centers.map((row) => ({ ...row, name: "Merkez", timezone: "Europe/Istanbul" })),
      },
      isError: false,
    }) as unknown as Parameters<typeof resolveAutomationCenter>[0];
  it("returns the accessible center, null when the resolved org lacks it, undefined while pending", () => {
    expect(
      resolveAutomationCenter(workspace([{ id: scope.centerId, accessible: true }]), scope),
    ).toMatchObject({ id: scope.centerId, timezone: "Europe/Istanbul" });
    expect(
      resolveAutomationCenter(workspace([{ id: scope.centerId, accessible: false }]), scope),
    ).toBeNull();
    expect(resolveAutomationCenter(workspace([]), scope)).toBeNull();
    expect(
      resolveAutomationCenter(workspace([{ id: scope.centerId, accessible: true }], id(9)), scope),
    ).toBeUndefined();
    expect(resolveAutomationCenter({ data: undefined, isError: false }, scope)).toBeUndefined();
  });
  it("keeps the last center through a workspace error only while a write is preserved", () => {
    const failed = { ...workspace([{ id: scope.centerId, accessible: true }]), isError: true };
    expect(resolveAutomationCenter(failed, scope)).toBeUndefined();
    expect(resolveAutomationCenter(failed, scope, true)).toMatchObject({ id: scope.centerId });
  });
});

describe("automationScreenState", () => {
  const base = {
    center,
    status: "success" as const,
    error: null,
    itemCount: 2,
    pageIndex: 0,
  };
  it("lets unresolved write states win over the read", () => {
    for (const write of ["writing", "unknown", "pending"] as const)
      expect(automationScreenState({ ...base, write })).toBe("pending-write");
    expect(automationScreenState({ ...base, write: "saved-unread" })).toBe("saved-unread");
    for (const write of ["ready", "saved", "stale", "rejected"] as const)
      expect(automationScreenState({ ...base, write })).toBe("success");
    expect(automationScreenState({ ...base, locked: true })).toBe("pending-write");
    expect(automationScreenState({ ...base, write: "ready", locked: true })).toBe("success");
  });
  it("maps a denied center before any read result", () => {
    expect(automationScreenState({ ...base, center: null, status: "pending" })).toBe("forbidden");
    expect(automationScreenState({ ...base, center: undefined, status: "pending" })).toBe(
      "loading",
    );
  });
  it("keeps a later empty page distinct from first use", () => {
    expect(automationScreenState({ ...base, itemCount: 0 })).toBe("empty");
    expect(automationScreenState({ ...base, itemCount: 0, pageIndex: 1 })).toBe("success");
    expect(automationScreenState({ ...base, status: "pending", itemCount: undefined })).toBe(
      "loading",
    );
    expect(
      automationScreenState({
        ...base,
        status: "error",
        error: new Error("AUTOMATION_SOURCE_UNAVAILABLE"),
      }),
    ).toBe("error");
  });
});
