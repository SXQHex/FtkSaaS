import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockStudio, openStudio } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: Yardım → Durum ekranları (/help?view=states), 12 durum kartı.
lockShots("durum-ekranlari", {
  open: async (page) => {
    await mockStudio(page);
    await openStudio(page);
    await page.goto(`${origin}/help?view=states`);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Durum ekranları", exact: true })).toBeVisible();
    await expect(main.locator("[data-state-example]")).toHaveCount(12);
  },
});
