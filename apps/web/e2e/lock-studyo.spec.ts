import type { Locator, Page } from "@playwright/test";
import { origin } from "./auth-fixture.js";
import { activate } from "./device-input.js";
import { lockShots } from "./lock-shot.js";
import { mockStudio, studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: Eğitmenler (/instructors) ile Salonlar ve dersler (/rooms). Yalnız okuma; hiçbir kilit kayıt yapmaz.
const interval = { starts_at: "2026-12-01T06:00:00Z", ends_at: "2026-12-01T15:00:00Z" };
const referenceDay = "2026-12-31";

async function stabilizeEmptyDate(field: Locator, value: string) {
  await expect(field).toHaveValue("");
  if (process.env.FTK_BROWSER_PROJECT !== "mobile-webkit") return;
  // Native WebKit date placeholders use the host clock, outside page.clock.
  await field.evaluate((input, date) => {
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected a native date field");
    input.value = date;
  }, value);
  await expect(field).toHaveValue(value);
}

type StudioPage = "instructors" | "rooms";

async function openStudioPage(page: Page, path: StudioPage, section: string, heading: string) {
  const state = await mockStudio(page);
  state.roomEffects = { count: 0, truncated: false, items: [] };
  state.closures.push(
    {
      id: "019a7b00-0000-7000-8000-000000000050",
      state: "active",
      resource: { kind: "person", id: I.instructor },
      interval,
    },
    {
      id: "019a7b00-0000-7000-8000-000000000051",
      state: "active",
      resource: { kind: "room", id: I.room },
      interval,
    },
  );
  await page.clock.setFixedTime(new Date("2026-11-18T08:00:00Z"));
  const url = `${origin}/o/${I.org}/c/${I.center}/${path}?section=${section}`;
  await state.native.seedSession(url);
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 2, name: heading, exact: true })).toBeVisible();
}

const button = (name: string | RegExp) => async (page: Page) => {
  await activate(page.getByRole("button", { name, exact: true }));
};
const row = (grid: string) => async (page: Page) => {
  await activate(page.getByRole("grid", { name: grid, exact: true }).getByRole("button").first());
};

// Sayfalar: [kilit adı, sayfa, sekme, kart başlığı, dolu görünümü kanıtlayan metin, koyu tema].
for (const [screen, path, section, heading, ready, dark] of [
  ["egitmenler", "instructors", "instructors", "Eğitmenler", "Örnek Eğitmen", true],
  ["egitmen-uygunluk", "instructors", "availability", "Haftalık uygunluk", "Pazartesi", false],
  ["egitmen-izinler", "instructors", "closures", "İzinler", "1 güncel izin, 0 geçmiş", false],
  ["egitmen-anlasmalar", "instructors", "agreements", "Eğitmen anlaşmaları", "Seans başı", false],
  ["dersler-salonlar", "rooms", "resources", "Ders türleri", "Başlangıç grubu", true],
  ["salon-uygunlugu", "rooms", "availability", "Haftalık uygunluk", "Pazartesi", false],
  ["calisma-tatiller", "rooms", "closures", "Tatiller", "Ana salon", false],
] as const)
  lockShots(screen, {
    dark,
    open: async (page) => {
      await openStudioPage(page, path, section, heading);
      await expect(
        page.getByRole("tabpanel").getByText(ready, { exact: true }).first(),
      ).toBeVisible();
      await expect(page.getByRole("progressbar")).toHaveCount(path === "rooms" ? 1 : 0);
    },
  });

// Paneller: [kilit adı, sayfa, sekme, kart başlığı, açan eylem, panel başlığı].
for (const [screen, path, section, heading, open, title] of [
  [
    "egitmen-ekle",
    "instructors",
    "instructors",
    "Eğitmenler",
    button("Eğitmen ekle"),
    "Eğitmen ekle",
  ],
  [
    "egitmen-ayrinti",
    "instructors",
    "instructors",
    "Eğitmenler",
    row("Eğitmenler"),
    "Örnek Eğitmen",
  ],
  ["izin-ekle", "instructors", "closures", "İzinler", button("İzin ekle"), "İzin ekle"],
  ["izin-ayrinti", "instructors", "closures", "İzinler", row("İzinler"), "İzin ayrıntısı"],
  [
    "anlasma-surumu",
    "instructors",
    "agreements",
    "Eğitmen anlaşmaları",
    row("Eğitmen anlaşmaları"),
    "Örnek Eğitmen",
  ],
  [
    "ders-turu-ekle",
    "rooms",
    "resources",
    "Ders türleri",
    button("Ders türü ekle"),
    "Ders türü ekle",
  ],
  [
    "ders-turu-ayrinti",
    "rooms",
    "resources",
    "Ders türleri",
    row("Ders türleri"),
    "Başlangıç grubu",
  ],
  ["salon-ekle", "rooms", "resources", "Salonlar", button("Salon ekle"), "Salon ekle"],
  ["salon-ayrinti", "rooms", "resources", "Salonlar", row("Salonlar"), "Ana salon"],
  ["tatil-ekle", "rooms", "closures", "Tatiller", button("Tatil ekle"), "Tatil ekle"],
  ["tatil-ayrinti", "rooms", "closures", "Tatiller", row("Tatiller"), "Tatil ayrıntısı"],
] as const)
  lockShots(screen, {
    fullPage: false,
    open: async (page) => {
      await openStudioPage(page, path, section, heading);
      await open(page);
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      await expect(dialog).toBeVisible();
      if (screen === "izin-ekle" || screen === "tatil-ekle") {
        await stabilizeEmptyDate(dialog.locator("input[type=date]#closure-from"), referenceDay);
        await stabilizeEmptyDate(dialog.locator("input[type=date]#closure-to"), referenceDay);
      } else if (screen === "anlasma-surumu") {
        await stabilizeEmptyDate(
          dialog.locator("input[type=datetime-local]#agreement-from"),
          `${referenceDay}T12:30`,
        );
      }
      if (screen.endsWith("ayrinti") && section === "closures")
        await expect(dialog.getByRole("button", { name: /seans/ })).toBeVisible();
    },
  });

lockShots("egitmen-rol-kaldir", {
  fullPage: false,
  open: async (page) => {
    await openStudioPage(page, "instructors", "instructors", "Eğitmenler");
    await row("Eğitmenler")(page);
    await button("Eğitmen rolünü kaldır")(page);
    await expect(page.getByRole("button", { name: "Rolü kaldır", exact: true })).toBeEnabled();
  },
});

lockShots("yeni-donem", {
  fullPage: false,
  open: async (page) => {
    await openStudioPage(page, "instructors", "availability", "Haftalık uygunluk");
    await button("Dönem işlemleri")(page);
    await activate(page.getByRole("menuitem", { name: "Yeni dönem", exact: true }));
    await expect(page.getByRole("dialog", { name: "Yeni dönem", exact: true })).toBeVisible();
    await stabilizeEmptyDate(
      page.locator("input[type=date]#availability-valid-until"),
      referenceDay,
    );
  },
});
