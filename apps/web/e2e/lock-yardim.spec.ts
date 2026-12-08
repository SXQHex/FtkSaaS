import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockStudio, openStudio } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: /help, bütün yanıtlar kapalı.
lockShots("yardim", {
  open: async (page) => {
    await mockStudio(page);
    await openStudio(page);
    await page.goto(`${origin}/help`);
    await expect(page.getByRole("heading", { name: "Yardım", exact: true })).toBeVisible();
  },
});
