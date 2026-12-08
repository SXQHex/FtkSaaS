import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockStudio, openStudio, studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: doğrulanmış yönetim merkezinde olmayan sayfa için genel «Sayfa» yer tutucusu.
lockShots("genel-yer-tutucu", {
  open: async (page) => {
    await mockStudio(page);
    await openStudio(page);
    await page.goto(`${origin}/o/${I.org}/c/${I.center}/eksik-sayfa`);
    await expect(page.getByRole("heading", { name: "Sayfa", exact: true })).toBeFocused();
  },
});
