import { expect, type Page } from "@playwright/test";
import { origin } from "./auth-fixture.js";
import { mockSessionDetail } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

const scheduleUrl = `${origin}/o/${I.org}/c/${I.center}/schedule`;

/** Schedule scenarios need an isolated authorized session, not a login or an
 * unrelated session-detail navigation before their actual starting route. */
export async function mockScheduleSession(page: Page) {
  const state = await mockSessionDetail(page, {
    existing: true,
    allowEditor: true,
    signIn: false,
    openDetail: false,
  });
  await state.studio.native.seedSession(scheduleUrl);
  return state;
}

export async function gotoSchedule(page: Page) {
  await page.goto(scheduleUrl);
  await expect(page).toHaveURL(scheduleUrl);
}
