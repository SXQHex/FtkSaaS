import { origin } from "./auth-fixture.js";
import { mockEvents } from "./events-fixture.js";
import { lockShots } from "./lock-shot.js";
import { studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: /o/$orgId/c/$centerId/events, mevcut etkinlik fixture'ıyla yalnız okuma.
lockShots("etkinlikler", {
  open: async (page) => {
    await mockEvents(page, "normal", { openList: false });
    await page.clock.setFixedTime(new Date("2026-11-16T12:00:00Z"));
    await page.goto(`${origin}/o/${I.org}/c/${I.center}/events`);
    await expect(page.getByRole("heading", { name: "Etkinlikler", exact: true })).toBeVisible();
    await expect(page.getByRole("row", { name: /Tango atölyesi/ })).toBeVisible();
  },
});
