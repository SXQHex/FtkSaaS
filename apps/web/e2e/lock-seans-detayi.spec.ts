import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockSessionDetail, sessionIds as S } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: /o/$orgId/c/$centerId/sessions/$sessionId, mevcut seans detayı fixture'ıyla yalnız okuma.
lockShots("seans-detayi", {
  dark: true,
  open: async (page) => {
    const now = new Date("2026-11-18T12:00:00Z");
    await page.clock.setFixedTime(now);
    await mockSessionDetail(page, { existing: true, openDetail: false, now });
    await page.goto(`${origin}/o/${I.org}/c/${I.center}/sessions/${S.session}`);
    await expect(page.getByRole("heading", { name: "Sentetik seans", exact: true })).toBeVisible();
    await expect(page.getByRole("grid", { name: "Katılımcılar", exact: true })).toBeVisible();
  },
});
