import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BackendError } from "../../lib/backend";
import { useMemberCommand } from "./use-member-command";

vi.mock("@tanstack/react-router", () => ({ useBlocker: vi.fn() }));
const intent = { operation_key: "fixture-key", expected_version: 7, value: "reviewed" };
const acknowledged = { primary_id: "fixture-result" };

function setup() {
  const write = vi.fn(async (_intent: typeof intent) => acknowledged);
  const readReceipt = vi.fn(async (_intent: typeof intent) => {
    throw new BackendError();
  });
  const readResult = vi.fn(async (_intent: typeof intent, _id?: string) => ({ version: 8 }));
  const onRefresh = vi.fn(async () => {});
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const hook = renderHook(
    () =>
      useMemberCommand({ write, readReceipt, readResult, onRefresh, onAccessLost: () => false }),
    { wrapper },
  );
  return { hook, write, readReceipt, readResult, onRefresh };
}

it.each(["readResult", "onRefresh"] as const)(
  "keeps acknowledged intent locked after %s failure and recovers without replay or receipt lookup",
  async (failure) => {
    const state = setup();
    state[failure].mockRejectedValueOnce(new BackendError());
    const { hook, write, readReceipt, readResult, onRefresh } = state;
    await act(async () => {
      await hook.result.current.start(intent);
    });
    expect(hook.result.current.state).toBe("saved-unread");
    expect(hook.result.current.locked).toBe(true);
    await act(async () => {
      hook.result.current.reset();
      await hook.result.current.start({ ...intent, value: "changed" });
    });
    expect(write).toHaveBeenCalledExactlyOnceWith(intent);
    await act(async () => {
      await hook.result.current.readReceipt();
    });
    expect(hook.result.current.state).toBe("saved");
    expect(hook.result.current.locked).toBe(false);
    expect(write).toHaveBeenCalledExactlyOnceWith(intent);
    expect(readReceipt).not.toHaveBeenCalled();
    expect(readResult).toHaveBeenCalledTimes(2);
    expect(readResult).toHaveBeenLastCalledWith(intent, acknowledged.primary_id, undefined);
    expect(onRefresh).toHaveBeenCalledTimes(failure === "onRefresh" ? 2 : 1);
  },
);

it("unknown writer and failed receipt retain the reviewed intent across retry", async () => {
  const { hook, write, readReceipt, readResult } = setup();
  write.mockRejectedValueOnce(new BackendError());
  const input = { ...intent };
  await act(async () => {
    await hook.result.current.start(input);
  });
  input.value = "changed";
  expect(hook.result.current.state).toBe("unknown");
  await act(async () => {
    await hook.result.current.readReceipt();
  });
  expect(hook.result.current.state).toBe("unknown");
  expect(hook.result.current.locked).toBe(true);
  expect(readReceipt).toHaveBeenCalledExactlyOnceWith(intent);
  await act(async () => {
    await hook.result.current.retry();
  });
  expect(write.mock.calls).toEqual([[intent], [intent]]);
  expect(readResult).toHaveBeenCalledExactlyOnceWith(intent, acknowledged.primary_id, undefined);
  expect(hook.result.current.state).toBe("saved");
});
