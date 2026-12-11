import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, it, vi } from "vitest";
import type { ManagementWorkView } from "@ftksaas/api-contracts";
import { OverviewView } from "@/components/overview-view";
import { i18n } from "../../i18n";
import { BackendError } from "../../lib/backend";
import { useOverviewWork } from "./use-overview-work";

const call = vi.hoisted(() => vi.fn());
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
const props: ComponentProps<typeof OverviewView> = {
  date: "Pazartesi, 16 Kasım",
  now: "15:00",
  clockIndex: 0,
  lessons: [],
  participants: null,
  participantCount: null,
  onSelect: vi.fn(),
  scheduleHref: "/schedule",
  onAdd: vi.fn(),
  onAttendance: vi.fn(),
};

function WorkView() {
  const work = useOverviewWork({
    scope,
    enabled: true,
    timezone: "Europe/Istanbul",
    onLockChange,
    onAccessLost,
  });
  return (
    <OverviewView
      {...props}
      tasks={work.tasks}
      taskNotice={work.notice}
      taskPagination={work.pagination}
      taskEmptyMessage={work.emptyMessage}
    />
  );
}

function renderWork() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <WorkView />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  call.mockReset();
  onAccessLost.mockClear();
  onLockChange.mockClear();
});

it("uses authoritative queue totals even on an empty cursor page and navigates back without a writer", async () => {
  call.mockImplementation(async (_operation: string, request: { page: { cursor?: string } }) => ({
    items: request.page.cursor ? [] : [task],
    next_cursor: request.page.cursor ? null : "second",
    as_of: at,
    summary,
  }));
  renderWork();
  expect(await screen.findByText(task.title)).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Seçili merkezde 3 yetkili bekleyen iş");
  const previous = screen.getByRole("button", { name: "Önceki" });
  const next = screen.getByRole("button", { name: "Sonraki" });
  expect(previous).toBeDisabled();
  await userEvent.click(next);
  expect(await screen.findByText("Bu sayfada bekleyen yönetim işi yok.")).toBeVisible();
  expect(screen.queryByText("Bu kapsamda bekleyen yönetim işi yok.")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Seçili merkezde 3 yetkili bekleyen iş");
  expect(next).toBeDisabled();
  await userEvent.click(previous);
  expect(await screen.findByText(task.title)).toBeVisible();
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

it("hides the old queue after denial and only shows a true empty scope after a successful read", async () => {
  call.mockResolvedValue({ items: [task], next_cursor: null, as_of: at, summary });
  renderWork();
  expect(await screen.findByText(task.title)).toBeVisible();
  const denied = new BackendError({ code: "FORBIDDEN", retryable: false, trace_id: id(9) });
  call.mockRejectedValue(denied);
  await userEvent.click(screen.getByRole("button", { name: "İş listesini yeniden oku" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("İş kaynağı okunamadı");
  expect(screen.queryByText(task.title)).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.queryByText("Bu kapsamda bekleyen yönetim işi yok.")).not.toBeInTheDocument();
  expect(onAccessLost).toHaveBeenCalledWith(denied);
  call.mockResolvedValue({ items: [], next_cursor: null, as_of: at, summary: emptySummary });
  await waitFor(() =>
    expect(
      screen.getAllByRole("button", { name: "İş listesini yeniden oku" }).at(-1),
    ).toBeEnabled(),
  );
  await userEvent.click(
    screen.getAllByRole("button", { name: "İş listesini yeniden oku" }).at(-1)!,
  );
  expect(await screen.findByText("Bu kapsamda bekleyen yönetim işi yok.")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Seçili merkezde 0 yetkili bekleyen iş");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(call.mock.calls.every(([operation]) => operation === "management_work_list_v1")).toBe(
    true,
  );
});

it("distinguishes unread day data from a successfully read empty day without offering attendance", () => {
  const { rerender } = render(
    <I18nextProvider i18n={i18n}>
      <OverviewView {...props} lessons={null} />
    </I18nextProvider>,
  );
  expect(screen.getAllByText("Bugünün programı okunamadı.").length).toBeGreaterThan(0);
  expect(screen.queryByText("Bugün görünür ders yok.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Yoklamayı aç" })).not.toBeInTheDocument();
  rerender(
    <I18nextProvider i18n={i18n}>
      <OverviewView {...props} lessons={[]} />
    </I18nextProvider>,
  );
  expect(screen.getByText("Bugün görünür ders yok.")).toBeVisible();
  expect(screen.getByText("Sıradaki ders yok.")).toBeVisible();
  expect(screen.queryByText("Bugünün programı okunamadı.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Yoklamayı aç" })).not.toBeInTheDocument();
});
