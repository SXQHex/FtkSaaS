import { authBuildAsset } from "./static-assets.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import { sessionIds as S } from "./session-detail-fixture.js";
import { gotoOverview, mockOverviewSession } from "./overview-fixture.js";
import { selfScope, studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import common from "../src/locales/tr/common.json" with { type: "json" };
async function setup(
  page: Page,
  mode: "normal" | "denied" | "empty" | "past-planned" | "occurred" = "normal",
  staff = false,
) {
  const state = await mockOverviewSession(page);
  await page.clock.setFixedTime(new Date("2026-11-16T12:00:00Z"));
  const past = mode === "past-planned" || mode === "occurred";
  state.session.starts_at = past ? "2026-11-16T10:00:00Z" : "2026-11-16T13:00:00Z";
  state.session.ends_at = past ? "2026-11-16T11:00:00Z" : "2026-11-16T14:00:00Z";
  if (mode === "occurred") {
    state.session.state = "occurred";
    state.session.attendance_state = "closed";
  }
  state.calendarReads.length = 0;
  state.reads.length = 0;
  let denied = mode === "denied";
  const requests: Record<string, unknown>[] = [];
  if (staff) state.studio.self = selfScope("staff");
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
    const r = route.request().postDataJSON();
    requests.push(r);
    if (denied)
      return route.fulfill({
        status: 403,
        json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.role } },
      });
    if (mode === "empty")
      return route.fulfill({
        json: {
          ok: true,
          data: { items: [], next_cursor: null, as_of: "2026-11-16T12:00:00Z" },
          trace_id: I.role,
        },
      });
    return route.fallback();
  });
  await page.route("**/functions/v1/backend-v1/management_work_list_v1", (route) =>
    route.fulfill({
      status: 503,
      json: { ok: false, error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.role } },
    }),
  );
  await gotoOverview(page);
  await expect(page.getByRole("heading", { name: "Bugünün programı", exact: true })).toBeVisible();
  return {
    ...state,
    requests,
    setDenied: (value: boolean) => {
      denied = value;
    },
  };
}
test("authorized staff reads the scoped center day and loses it when native read permission is revoked", async ({
  page,
}) => {
  const state = await setup(page, "normal", true);
  const next = page.getByRole("region", { name: "Sıradaki ders", exact: true });
  await expect(next).toContainText("Sentetik seans");
  expect(state.requests[0]).toMatchObject({ org_id: I.org, center_id: I.center });
  expect(state.requests[0]).not.toHaveProperty("person_id");
  await expect(
    page.getByRole("radio", { name: common.workspace.viewLabels.instructor, exact: true }),
  ).toHaveCount(0);
  state.setDenied(true);
  await page.reload();
  await expect(page.getByText(common.overview.unread, { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Sentetik seans", { exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});
test("daily overview reads the center day and safe native member/package preview without finance scans", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await setup(page);
  const next = page.getByRole("region", { name: "Sıradaki ders", exact: true });
  await expect(next).toContainText("Sentetik seans");
  await expect(next).toContainText("Atanmış salon");
  await expect(next).toContainText("Örnek öğrenci");
  await expect(next).toContainText("Satın alınmış paket, 7 hak kaldı");
  const timeline = page.getByRole("list", { name: "Bugünün dersleri", exact: true });
  await expect(timeline.getByRole("listitem", { name: "Şu an 15:00" })).toBeVisible();
  await expect(timeline.getByText("60 dk sonra", { exact: true })).toBeVisible();
  expect(state.requests[0]).toMatchObject({
    org_id: I.org,
    center_id: I.center,
    interval: { starts_at: "2026-11-15T21:00:00Z", ends_at: "2026-11-16T21:00:00Z" },
  });
  expect(state.reads.filter((operation) => operation === "session_get_v1")).toHaveLength(2);
  expect(state.reads).not.toContain("finance_get_v1");
  expect(state.writes).toHaveLength(0);
  await expect(page.getByRole("heading", { name: "Bekleyen işler", exact: true })).toBeVisible();
  await expect(
    page.getByText("Bekleyen yönetim işleri şu anda okunamıyor.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Bu kapsamda bekleyen yönetim işi yok.", { exact: true }),
  ).toHaveCount(0);
});
test("overview reads the account day when it differs from the center day", async ({ page }) => {
  const state = await mockOverviewSession(page);
  state.studio.native.timeZoneName = "America/New_York";
  await page.clock.setFixedTime(new Date("2026-02-23T22:30:00Z"));
  state.session.starts_at = "2026-02-23T23:00:00Z";
  state.session.ends_at = "2026-02-24T00:00:00Z";
  await gotoOverview(page);

  await expect(page.getByText("23 Şub 2026 Pazartesi", { exact: true })).toBeVisible();
  const next = page.getByRole("region", { name: "Sıradaki ders", exact: true });
  await expect(next).toContainText("18:00");
  expect(state.calendarReads[0]).toMatchObject({
    org_id: I.org,
    center_id: I.center,
    interval: { starts_at: "2026-02-23T05:00:00Z", ends_at: "2026-02-24T05:00:00Z" },
  });
});
test("overview attendance action opens the existing native attendance tab without a writer", async ({
  page,
}) => {
  const state = await setup(page);
  await activate(page.getByRole("button", { name: "Yoklamayı aç", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/sessions/${S.session}\\?tab=attendance$`));
  await expect(page.getByRole("tab", { name: "Yoklama", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel", { name: "Yoklama", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
test("overview add action opens the existing real single-session editor", async ({ page }) => {
  const state = await setup(page);
  await activate(page.getByRole("button", { name: "Ders ekle", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/schedule\\?create=true$`));
  await expect(page.getByRole("dialog", { name: "Tek seans ekle", exact: true })).toBeVisible();
  await expect(page.locator("#schedule-create-class")).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await activate(page.getByRole("dialog").getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(page.getByRole("dialog", { name: "Tek seans ekle", exact: true })).toBeHidden();
});
test("overview program and participant actions retain real scoped targets", async ({ page }) => {
  const state = await setup(page);
  await activate(page.getByRole("link", { name: "Tümünü gör (1)", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/sessions/${S.session}\\?tab=participants$`));
  await expect(page.getByRole("tab", { name: "Katılımcılar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await gotoOverview(page);
  let releaseCalendar!: () => void;
  const calendarChunk = new Promise<void>((resolve) => {
    releaseCalendar = resolve;
  });
  const calendarAsset = authBuildAsset("src/components/event-calendar.tsx");
  await page.route(
    (url) => url.pathname === calendarAsset,
    async (route) => {
      await calendarChunk;
      await route.fallback();
    },
  );
  const loading = page
    .getByRole("progressbar", { name: common.schedule.loading, exact: true })
    .and(page.locator("progress"));
  try {
    await activate(page.getByRole("link", { name: "Programı aç", exact: true }));
    await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/schedule`);
    await expect(page.getByRole("heading", { name: "Ders programı", exact: true })).toBeVisible();
    await expect(loading).toBeVisible();
    await expect(loading).not.toHaveAttribute("value");
    expect((await scanAccessibility(page, "schedule-loading")).violations).toEqual([]);
  } finally {
    releaseCalendar();
  }
  await expect(loading).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: common.schedule.daysScroll, exact: true }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
test("overview denied day remains unread and recovers through explicit source reading", async ({
  page,
}) => {
  const state = await setup(page, "denied");
  await expect(
    page.getByText("Bugünün programı okunamadı.", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Bugün görünür ders yok.", { exact: true })).toHaveCount(0);
  const deniedReadCount = state.requests.length;
  state.setDenied(false);
  await activate(page.getByRole("button", { name: "Yeniden oku", exact: true }));
  await expect(page.getByRole("button", { name: "Sentetik seans", exact: true })).toBeVisible();
  await expect(page.getByText("Bugünün programı okunamadı.", { exact: true })).toHaveCount(0);
  expect(state.requests.length).toBeGreaterThan(deniedReadCount);
  expect(state.requests.at(-1)).toMatchObject({
    org_id: I.org,
    center_id: I.center,
    interval: { starts_at: "2026-11-15T21:00:00Z", ends_at: "2026-11-16T21:00:00Z" },
  });
  expect(state.writes).toHaveLength(0);
});
test("overview actual empty day is distinct from unread and never fabricates a next lesson", async ({
  page,
}) => {
  await setup(page, "empty");
  await expect(page.getByText("Bugün görünür ders yok.", { exact: true })).toBeVisible();
  await expect(page.getByText("Sıradaki ders yok.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Yoklamayı aç", exact: true })).toHaveCount(0);
});
test("overview keeps the provider planned state after the clock has passed", async ({ page }) => {
  await setup(page, "past-planned");
  await expect(page.getByText("Planlandı", { exact: true })).toBeVisible();
  await expect(page.getByText("Tamamlandı", { exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Sentetik seans", exact: true }));
  await expect(page.getByRole("region", { name: "Seçili ders", exact: true })).toContainText(
    "Sentetik seans",
  );
});
test("overview completed session stays readable in both color schemes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await setup(page, "occurred");
  await expect(page.getByText("Tamamlandı", { exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "overview-completed-light")).violations).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  expect((await scanAccessibility(page, "overview-completed-dark")).violations).toEqual([]);
});
