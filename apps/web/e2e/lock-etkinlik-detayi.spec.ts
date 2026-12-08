import { origin } from "./auth-fixture.js";
import { mockEventDetail } from "./event-detail-fixture.js";
import { eventId } from "./events-fixture.js";
import { lockShots } from "./lock-shot.js";
import { studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: /o/$orgId/c/$centerId/events/$eventId, mevcut etkinlik detayı fixture'ıyla yalnız okuma.
lockShots("etkinlik-detayi", {
  open: async (page) => {
    const state = await mockEventDetail(page, "normal", { openDetail: false });
    await page.clock.setFixedTime(new Date("2026-11-16T12:00:00Z"));
    await page.goto(`${origin}/o/${I.org}/c/${I.center}/events/${eventId}`);
    await expect(page.getByRole("heading", { name: state.event.name, exact: true })).toBeVisible();
  },
});
