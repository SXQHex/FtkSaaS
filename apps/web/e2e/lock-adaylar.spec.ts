import { mockLeads } from "./leads-fixture.js";
import { lockShots } from "./lock-shot.js";
import { expect } from "./test.js";

// Kabul kilidi: /o/$orgId/c/$centerId/leads, mevcut aday fixture'ıyla varsayılan görünüm (saat fixture'da sabit).
lockShots("adaylar", {
  dark: true,
  open: async (page) => {
    await mockLeads(page);
    await expect(page.getByRole("heading", { name: "Adaylar", exact: true })).toBeVisible();
  },
});
