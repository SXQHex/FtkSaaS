import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockPublicCalendar, publicCalendarId } from "./public-calendar-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: /public/$slug/unavailable, yayımlanmış profil bilgileriyle kapalı yayın (XREQ-087).
lockShots("yayinda-olmayan", {
  open: async (page) => {
    const f = await mockPublicCalendar(page);
    f.packet.items = [];
    f.packet.next_cursor = null;
    f.packet.publication_state = "unavailable";
    await page.goto(`${origin}/public/test-studio/unavailable?center_id=${publicCalendarId}`);
    await expect(
      page.getByRole("heading", { name: "Bu sayfa şu an yayında değil", exact: true }),
    ).toBeVisible();
  },
});
