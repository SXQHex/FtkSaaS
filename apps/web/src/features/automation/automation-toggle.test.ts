import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationDefinition } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import type { AutomationRecord } from "./automation";
import { automationKeys, automationPageQuery } from "./automation-query";
import {
  automationToggleError,
  automationToggleMessage,
  useAutomationToggle,
} from "./automation-toggle";

vi.mock("@tanstack/react-router", () => ({ useBlocker: vi.fn() }));
const call = vi.hoisted(() => vi.fn());
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call }) }));

const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const automationId = id(10);
const definition = (enabled: boolean): AutomationDefinition => ({
  name: "Borç hatırlatması",
  segment_id: null,
  trigger: { kind: "student_inactive", offset_days: 14 },
  action: { kind: "create_followup", channel: "in_app", template_key: "Üyeyle görüş" },
  execution_center_ids: [scope.centerId],
  enabled,
});
type Request = Record<string, unknown> & {
  operation: string;
  operation_key?: string;
  key?: string;
  selector?: { key: Record<string, unknown> };
};
let server: { version: number; enabled: boolean };
let writeFailure: BackendError | undefined;
let readFailures: number;
let writes: Request[];
let statusReads: Request[];
function row() {
  const entity = { type: "automations", id: automationId };
  return {
    operation: "automation_save_v1",
    exists: true,
    entity,
    state: "active",
    versions: [{ entity, version: server.version }],
    current: {
      operation: "automation_save_v1",
      values: {
        automation_id: automationId,
        scope: { kind: "center", center_id: scope.centerId },
        definition: definition(server.enabled),
        recent_jobs: [],
      },
    },
  };
}
const record = (): AutomationRecord => ({
  id: automationId,
  version: 4,
  state: "active",
  definition: definition(false),
  jobs: [],
});
const reads = () =>
  call.mock.calls.filter(([operation]) => operation === "management_state_get_v1").length;

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  server = { version: 4, enabled: false };
  writeFailure = undefined;
  readFailures = 0;
  writes = [];
  statusReads = [];
  call.mockReset();
  call.mockImplementation(async (operation: string, request: Request) => {
    if (operation === "management_state_get_v1") {
      if (request.selector?.key.automation_id && readFailures > 0 && writes.length) {
        readFailures--;
        throw new BackendError({ code: "SERVICE_UNAVAILABLE", retryable: true, trace_id: id(97) });
      }
      return { items: [row()], next_cursor: null };
    }
    if (operation === "automation_save_v1") {
      writes.push(request);
      const applied = !writeFailure || writeFailure.code === "TRANSPORT_ERROR";
      if (applied) {
        server.version++;
        server.enabled = (request.definition as AutomationDefinition).enabled;
      }
      if (writeFailure) throw writeFailure;
      return {
        operation_id: id(90),
        primary_id: automationId,
        version: server.version,
        related: [],
      };
    }
    if (operation === "operation_status_get_v1") {
      statusReads.push(request);
      return {
        operation: request.operation,
        key: request.key,
        status: "succeeded",
        result_available: true,
        result_reference: { type: "automations", id: automationId },
      };
    }
    throw Error(`unexpected ${operation}`);
  });
});

function render(onAccessLost: (cause: unknown) => boolean = vi.fn(() => false), onSaved = vi.fn()) {
  return {
    onAccessLost,
    onSaved,
    hook: renderHook(() => useAutomationToggle(scope, { onAccessLost, onSaved }), { wrapper }),
  };
}

describe("useAutomationToggle", () => {
  it("applies immediately with the read version, reads back and reports a toast", async () => {
    const { hook, onSaved } = render();
    act(() => hook.result.current.toggle(record(), true));
    expect(hook.result.current.displayEnabled(automationId, false)).toBe(true);
    expect(hook.result.current.displayEnabled(id(11), false)).toBe(false);
    expect(hook.result.current.locked).toBe(true);
    await waitFor(() =>
      expect(hook.result.current.toast).toEqual({
        id: automationId,
        name: "Borç hatırlatması",
        enabled: true,
      }),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      automation_id: automationId,
      expected_version: 4,
      definition: definition(true),
    });
    expect(writes[0]).not.toHaveProperty("retry_job");
    expect(statusReads).toHaveLength(0);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(automationKeys.automations(scope))).toMatchObject({
      items: [{ id: automationId, version: 5, definition: { enabled: true } }],
    });
    expect(hook.result.current).toMatchObject({ target: null, error: null, locked: false });
    expect(hook.result.current.command.state).toBe("saved");
    expect(hook.result.current.displayEnabled(automationId, true)).toBe(true);

    // The next user intent must use the authoritative refreshed record, not
    // the pre-write version or the previous operation key.
    const refreshed = client
      .getQueryData(automationPageQuery(scope, undefined).queryKey)
      ?.items.find((item) => item.id === automationId);
    expect(refreshed).toBeDefined();
    act(() => hook.result.current.toggle(refreshed!, false));
    await waitFor(() =>
      expect(hook.result.current.toast).toEqual({
        id: automationId,
        name: "Borç hatırlatması",
        enabled: false,
      }),
    );
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ expected_version: 5, definition: definition(false) });
    expect(writes[1]!.operation_key).not.toBe(writes[0]!.operation_key);
    expect(statusReads).toHaveLength(0);
    expect(onSaved).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(automationKeys.automations(scope))).toMatchObject({
      items: [{ id: automationId, version: 6, definition: { enabled: false } }],
    });
    expect(hook.result.current.locked).toBe(false);
  });

  it("rolls back without writing when the preflight read shows a newer version", async () => {
    server.version = 5;
    const { hook } = render();
    act(() => hook.result.current.toggle(record(), true));
    await waitFor(() =>
      expect(hook.result.current.error).toEqual({ kind: "conflict", code: "VERSION_CONFLICT" }),
    );
    expect(writes).toHaveLength(0);
    expect(hook.result.current.displayEnabled(automationId, false)).toBe(false);
    expect(hook.result.current.locked).toBe(false);
    act(() => hook.result.current.dismiss());
    expect(hook.result.current.error).toBeNull();
  });

  it.each([
    ["FORBIDDEN", { kind: "forbidden", code: "FORBIDDEN" }],
    ["PLAN_FEATURE_UNAVAILABLE", { kind: "plan", code: "PLAN_FEATURE_UNAVAILABLE" }],
    ["VERSION_CONFLICT", { kind: "conflict", code: "VERSION_CONFLICT" }],
    ["INVALID_STATE_TRANSITION", { kind: "invalid", code: "INVALID_STATE_TRANSITION" }],
  ] as const)("rolls back a native %s rejection with its error", async (code, expected) => {
    writeFailure = new BackendError({ code, retryable: false, trace_id: id(96) });
    const { hook, onSaved } = render();
    act(() => hook.result.current.toggle(record(), true));
    await waitFor(() => expect(hook.result.current.error).toEqual(expected));
    expect(writes).toHaveLength(1);
    expect(hook.result.current.target).toBeNull();
    expect(hook.result.current.displayEnabled(automationId, false)).toBe(false);
    expect(hook.result.current.toast).toBeNull();
    expect(hook.result.current.locked).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    writeFailure = undefined;
    server = { version: 4, enabled: false };
    act(() => hook.result.current.toggle(record(), true));
    await waitFor(() => expect(hook.result.current.toast).not.toBeNull());
    expect(hook.result.current.error).toBeNull();
    expect(writes).toHaveLength(2);
  });

  it("recovers a lost ACK with the same operation key and never writes twice", async () => {
    // A lost response: BackendError without a native body is TRANSPORT_ERROR, retryable.
    writeFailure = new BackendError();
    const { hook } = render();
    act(() => hook.result.current.toggle(record(), true));
    await waitFor(() => expect(hook.result.current.command.state).toBe("unknown"));
    expect(hook.result.current.locked).toBe(true);
    expect(hook.result.current.displayEnabled(automationId, false)).toBe(true);
    expect(hook.result.current.error).toBeNull();
    act(() => hook.result.current.toggle(record(), false));
    expect(writes).toHaveLength(1);
    await act(async () => {
      await hook.result.current.command.readReceipt();
    });
    await waitFor(() => expect(hook.result.current.toast?.enabled).toBe(true));
    expect(statusReads).toHaveLength(1);
    expect(statusReads[0]).toMatchObject({
      operation: "automation_save_v1",
      key: writes[0]!.operation_key,
    });
    expect(writes).toHaveLength(1);
    expect(hook.result.current.locked).toBe(false);
    expect(client.getQueryData(automationKeys.automations(scope))).toMatchObject({
      items: [{ id: automationId, version: 5, definition: { enabled: true } }],
    });
  });

  it("keeps saved-unread locked after an ACK until the readback succeeds", async () => {
    readFailures = 1;
    const { hook, onSaved } = render();
    act(() => hook.result.current.toggle(record(), true));
    await waitFor(() => expect(hook.result.current.command.state).toBe("saved-unread"));
    expect(hook.result.current.locked).toBe(true);
    expect(hook.result.current.displayEnabled(automationId, false)).toBe(true);
    expect(hook.result.current.error).toBeNull();
    const before = reads();
    await act(async () => {
      await hook.result.current.command.retry();
    });
    await waitFor(() => expect(hook.result.current.toast?.enabled).toBe(true));
    expect(writes).toHaveLength(1);
    expect(reads()).toBeGreaterThan(before);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(statusReads).toHaveLength(0);
    expect(hook.result.current.locked).toBe(false);
    expect(client.getQueryData(automationKeys.automations(scope))).toMatchObject({
      items: [{ id: automationId, version: 5, definition: { enabled: true } }],
    });
  });

  it("hands access loss to the screen without a toggle error", async () => {
    writeFailure = new BackendError({ code: "AUTH_REQUIRED", retryable: false, trace_id: id(94) });
    const onAccessLost = vi.fn(
      (cause: unknown) => cause instanceof BackendError && cause.code === "AUTH_REQUIRED",
    );
    const { hook } = render(onAccessLost);
    act(() => hook.result.current.toggle(record(), true));
    await waitFor(() => expect(onAccessLost).toHaveBeenCalled());
    await waitFor(() => expect(hook.result.current.target).toBeNull());
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.displayEnabled(automationId, false)).toBe(false);
  });

  it("ignores a no-op toggle", () => {
    const { hook } = render();
    act(() => hook.result.current.toggle(record(), false));
    expect(hook.result.current.target).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("automation toggle errors", () => {
  it("maps codes and plain errors to error kinds", () => {
    type Code = NonNullable<ConstructorParameters<typeof BackendError>[0]>["code"];
    const error = (code: Code) => new BackendError({ code, retryable: false, trace_id: id(93) });
    expect(automationToggleError(error("PREVIEW_STALE")).kind).toBe("conflict");
    expect(automationToggleError(error("BILLING_OPERATION_RESTRICTED")).kind).toBe("plan");
    expect(automationToggleError(Error("AUTOMATION_ACTION_UNAVAILABLE")).kind).toBe("invalid");
    expect(automationToggleError(error("SERVICE_UNAVAILABLE"))).toEqual({
      kind: "rejected",
      code: "SERVICE_UNAVAILABLE",
    });
    expect(automationToggleError(undefined)).toEqual({ kind: "rejected", code: "" });
  });
  it("uses the existing automation and schedule copy", () => {
    const t = ((select: (value: unknown) => unknown) => {
      const keys: string[] = [];
      const proxy: unknown = new Proxy(
        {},
        {
          get: (_target, key) => {
            keys.push(String(key));
            return proxy;
          },
        },
      );
      select(proxy);
      return keys.join(".");
    }) as unknown as Parameters<typeof automationToggleMessage>[1];
    expect(automationToggleMessage({ kind: "invalid", code: "VALIDATION_FAILED" }, t)).toBe(
      "automation.invalid",
    );
    expect(automationToggleMessage({ kind: "conflict", code: "VERSION_CONFLICT" }, t)).toBe(
      "schedule.stale",
    );
    expect(automationToggleMessage({ kind: "plan", code: "PLAN_FEATURE_UNAVAILABLE" }, t)).toBe(
      "schedule.errors.plan",
    );
    expect(automationToggleMessage({ kind: "forbidden", code: "FORBIDDEN" }, t)).toBe(
      "schedule.rejected",
    );
  });
});
