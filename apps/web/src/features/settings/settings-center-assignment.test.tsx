import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RequestManagerSelfAssignCenter } from "@ftksaas/api-contracts";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { BackendError } from "../../lib/backend";
import common from "../../locales/tr/common.json";
import { SettingsCenterAssignment } from "./settings-center-assignment";

const native = vi.hoisted(() => ({
  assign:
    vi.fn<
      (
        operation: "manager_self_assign_center_v1",
        request: RequestManagerSelfAssignCenter,
      ) => Promise<{ primary_id: string }>
    >(),
  receipt: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({ useBlocker: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({
  scopedCommandBackend: () => ({
    write: (run: (client: { call: typeof native.assign }) => Promise<{ primary_id: string }>) =>
      run({ call: native.assign }),
  }),
  scopedBackend: () => ({ call: native.receipt }),
}));
vi.mock("../workspace/workspace-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../workspace/workspace-query")>()),
  refreshWorkspace: native.workspace,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (select: (catalog: typeof common) => string) => select(common) }),
}));

it("retries a lost self-assignment with the original key and only rereads after acknowledgement", async () => {
  const scope = { accountId: "fixture-account", orgId: "fixture-org", centerId: "fixture-center" };
  native.assign.mockRejectedValueOnce(new BackendError()).mockResolvedValueOnce({
    primary_id: "fixture-assignment",
  });
  native.receipt.mockRejectedValue(
    new BackendError({ code: "NOT_FOUND", retryable: false, trace_id: "fixture-trace" }),
  );
  native.workspace.mockRejectedValueOnce(new BackendError()).mockResolvedValueOnce({
    selected: {
      id: scope.orgId,
      self_management_scope: { managed_center_ids: [scope.centerId] },
    },
    centers: [{ id: scope.centerId, accessible: true }],
  });

  function OwnerAssignment() {
    const [locked, setLocked] = useState(false);
    return (
      <SettingsCenterAssignment
        scope={scope}
        locked={locked}
        onLockChange={setLocked}
        onAccessLost={() => false}
      />
    );
  }

  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OwnerAssignment />
    </QueryClientProvider>,
  );
  const assign = screen.getByRole("button", { name: common.settings.teamNative.assignSelf });
  await user.click(assign);
  expect(await screen.findByText(common.events.commandStates.unknown)).toHaveAttribute(
    "role",
    "status",
  );
  expect(assign).toBeEnabled();

  await user.click(assign);
  await waitFor(() => expect(native.assign).toHaveBeenCalledTimes(2));
  const first = native.assign.mock.calls[0]![1];
  const retry = native.assign.mock.calls[1]![1];
  expect(retry).toEqual({ ...first, request_id: expect.any(String) });
  expect(retry.request_id).not.toBe(first.request_id);
  expect(await screen.findByText(common.events.commandStates["saved-unread"])).toBeVisible();
  expect(native.receipt).not.toHaveBeenCalled();

  await user.click(assign);
  await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  expect(assign).toBeEnabled();
  expect(native.assign).toHaveBeenCalledTimes(2);
  expect(native.workspace).toHaveBeenCalledTimes(2);
  expect(native.receipt).not.toHaveBeenCalled();
});
