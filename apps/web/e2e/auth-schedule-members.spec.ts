import { authBuildAsset } from "./static-assets.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import { sessionIds as S } from "./session-detail-fixture.js";
import { gotoSchedule, mockScheduleSession } from "./overview-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import common from "../src/i18n/common.ts";

const uid = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`;
async function setup(page: Page) {
  const state = await mockScheduleSession(page);
  await page.clock.setFixedTime(new Date("2026-11-16T12:00:00Z"));
  state.session.starts_at = "2026-11-16T13:00:00Z";
  state.session.ends_at = "2026-11-16T14:00:00Z";
  return state;
}
async function openSession(page: Page) {
  await activate(page.getByRole("button", { name: /Sentetik seans/ }));
  return page.getByRole("dialog");
}

test("the earlier first page address opens the schedule, whose session shows members with rights", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 950 });
  const state = await setup(page);
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/overview`);
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/schedule`);
  await expect(page.getByRole("button", { name: /^Bekleyen işler/ })).toHaveCount(0);
  const panel = await openSession(page);
  const members = panel.getByRole("listitem").filter({ hasText: "Örnek öğrenci" });
  await expect(members).toContainText("Satın alınmış paket, 7 hak kaldı");
  await expect(panel.getByRole("button", { name: /^Tümünü gör/ })).toHaveCount(0);
  expect((await scanAccessibility(page, "schedule-session-members")).violations).toEqual([]);
  expect(state.reads).not.toContain("finance_get_v1");
  await activate(panel.getByRole("button", { name: "Yoklamayı aç", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/sessions/${S.session}\\?tab=attendance$`));
  await expect(page.getByRole("tabpanel", { name: "Yoklama", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});
test("the session panel lists three members and leads to all of them", async ({ page }) => {
  await setup(page);
  await page.route("**/functions/v1/backend-v1/reservation_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: ["cancelled", "active", "completed", "active", "active"].map((state, index) => ({
            id: uid(20 + index),
            session_id: S.session,
            person_id: uid(40 + index),
            person_display_name: `Üye ${index}`,
            mode: "flexible",
            state,
            version: 1,
          })),
          next_cursor: null,
          as_of: "2026-11-16T12:00:00Z",
        },
      },
    }),
  );
  await gotoSchedule(page);
  const panel = await openSession(page);
  await expect(panel.getByText(/^Üye \d$/)).toHaveText(["Üye 1", "Üye 2", "Üye 3"]);
  await activate(panel.getByRole("button", { name: "Tümünü gör (4)", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/sessions/${S.session}\\?tab=participants$`));
  await expect(page.getByRole("tab", { name: "Katılımcılar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
test("the schedule announces its calendar while it loads", async ({ page }) => {
  await setup(page);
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
    await gotoSchedule(page);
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
});
