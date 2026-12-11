import { expect, type Page } from "@playwright/test";
import { origin } from "./auth-fixture.js";
import { mockSessionDetail } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

const overviewUrl = `${origin}/o/${I.org}/c/${I.center}/overview`;

/** Overview scenarios need an isolated authorized session, not a login or an
 * unrelated session-detail navigation before their actual starting route. */
export async function mockOverviewSession(page: Page) {
  const state = await mockSessionDetail(page, {
    existing: true,
    allowEditor: true,
    signIn: false,
    openDetail: false,
  });
  await state.studio.native.seedSession(overviewUrl);
  return state;
}

export async function gotoOverview(page: Page) {
  await page.goto(overviewUrl);
  await expect(page).toHaveURL(overviewUrl);
}
