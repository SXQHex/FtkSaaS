import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, it, vi } from "vitest";
import type { ManagementWorkView } from "@ftksaas/api-contracts";
import { i18n } from "../../i18n";
import { BackendError } from "../../lib/backend";
import { OverviewWorkList } from "./overview-work-list";

const call = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
}));
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call, read: call }) }));

const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const at = "2026-11-16T12:00:00Z";
const task: ManagementWorkView = {
  id: id(4),
  kind: "lesson_attendance",
  title: "Açık ders yoklaması",
  version: 2,
  created_at: at,
  person_id: null,
  person_name: null,
  due_at: null,
  target: { operation: "session_get_v1", session_id: id(4) },
};
const summary = {
  total: 3,
  lesson_request: 0,
  lesson_attendance: 3,
  event_attendance: 0,
  crm_followup: 0,
  application_review: 0,
};
const emptySummary = { ...summary, total: 0, lesson_attendance: 0 };
const onAccessLost = vi.fn(() => false);
const onLockChange = vi.fn();
function renderWork() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <OverviewWorkList
          scope={scope}
          timezone="Europe/Istanbul"
          onLockChange={onLockChange}
          onAccessLost={onAccessLost}
        />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  call.mockReset();
  navigate.mockReset();
  onAccessLost.mockClear();
  onLockChange.mockClear();
});

const line = () => screen.findByRole("button", { name: /^Bekleyen işler/ });

it("shows the server totals in one line, pages the list and opens attendance on its own page", async () => {
  call.mockImplementation(async (_operation: string, request: { page: { cursor?: string } }) => ({
    items: request.page.cursor ? [] : [task],
    next_cursor: request.page.cursor ? null : "second",
    as_of: at,
    summary: { ...summary, total: 4, crm_followup: 1 },
  }));
  renderWork();
  expect(await line()).toHaveTextContent("Bekleyen işler4Ders yoklaması 3 · CRM takibi 1");
  await userEvent.click(await line());
  expect(await screen.findByText(task.title)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Önceki sayfa" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Sonraki sayfa" }));
  expect(await screen.findByText("Bu sayfada bekleyen iş yok.")).toBeVisible();
  expect(screen.queryByText("Bekleyen iş kalmadı.")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Önceki sayfa" }));
  await userEvent.click(await screen.findByRole("button", { name: /Açık ders yoklaması/ }));
  expect(navigate).toHaveBeenCalledExactlyOnceWith({
    to: "/o/$orgId/c/$centerId/sessions/$sessionId",
    params: { orgId: scope.orgId, centerId: scope.centerId, sessionId: task.id },
    search: { tab: "attendance" },
  });
  expect(call).toHaveBeenCalledWith(
    "management_work_list_v1",
    expect.objectContaining({
      org_id: scope.orgId,
      center_id: scope.centerId,
      kind: "all",
      page: { limit: 20, sort: "created_at_asc", cursor: "second" },
    }),
    expect.any(AbortSignal),
  );
  expect(call.mock.calls.every(([operation]) => operation === "management_work_list_v1")).toBe(
    true,
  );
});

it("takes no space without work or permission", async () => {
  call.mockResolvedValue({ items: [], next_cursor: null, as_of: at, summary: emptySummary });
  const { container, unmount } = renderWork();
  await waitFor(() => expect(container).toBeEmptyDOMElement());
  unmount();
  const denied = new BackendError({ code: "FORBIDDEN", retryable: false, trace_id: id(9) });
  call.mockRejectedValue(denied);
  const refused = renderWork();
  await waitFor(() => expect(refused.container).toBeEmptyDOMElement());
  expect(onAccessLost).toHaveBeenCalledWith(denied);
});

it("offers a retry when the first read fails", async () => {
  call.mockRejectedValueOnce(Error("WORK_SOURCE_UNAVAILABLE"));
  renderWork();
  expect(await screen.findByRole("status")).toHaveTextContent("Bekleyen işler okunamadı");
  call.mockResolvedValue({ items: [task], next_cursor: null, as_of: at, summary });
  await userEvent.click(screen.getByRole("button"));
  expect(await line()).toHaveTextContent("Ders yoklaması 3");
});
