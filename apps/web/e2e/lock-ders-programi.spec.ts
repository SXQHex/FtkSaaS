import type { Locator, Page } from "@playwright/test";
import { origin } from "./auth-fixture.js";
import { event } from "./events-fixture.js";
import { lockScreen, type ColorLock, type FactLock, type Rect, type TokenLock } from "./lock.js";
import { mockSessionDetail } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi (apps/web/docs/remaining-work.md#kabul-kilit-testleri): /o/$orgId/c/$centerId/schedule.
// Beklenen değerler onaylı main görünümünün (source_sha f44d78e2) ölçümünden üretilmiş sabitlerdir;
// kutular paketlenmiş Geist fontuyla ölçülür (remaining-work.md#urun-yazi-tipi), platform fontuna bağlı değildir;
// hedef çizimle farklar (DP-VIS-01..) kilide girmez, test mevcut durumu kilitler. Kabuk (üst çubuk,
// kenar çubuğu, breadcrumb, arama) kilitlenmez; yalnız `main > div > div` içeriği kilitlenir.
// Varyant kurulumu, kutu/renk/token okuması ve karşılaştırmalar ortak e2e/lock.ts içindedir.
// Yalnız okuma: takvim, mevcut auth-schedule fixture'ındaki seans ve etkinlik verisiyle, sabit saatte
// (Çarşamba 18 Kasım 2026 15:00) açılır; yazma, sürükleme ve panel açma yoktur.

const FACTS: Record<string, FactLock> = {
  counts: [
    "bölüm ve öğe sayıları",
    {
      h1: 1,
      h2: 0,
      h3: 0,
      pageHeaderActions: 1,
      cards: 1,
      periodButtons: 2,
      todayButtons: 1,
      selects: 2,
      selectOptions: 4,
      viewRadios: 2,
      columnHeaders: 7,
      todayBadges: 1,
      axisLabels: 24,
      eventItems: 2,
      sessionItems: 1,
      kindEventItems: 1,
      progressbars: 1,
      nowLines: 1,
      footerSpans: 2,
      draftMarks: 1,
      alerts: 0,
      statusRegions: 0,
    },
  ],
  headings: ["başlıklar", [["h1", "Ders programı"]]],
  labels: [
    "başlık, etiket ve düğme metinleri",
    [
      "Ders programı",
      "Seansı sürükleyerek gün ve saatini değiştir, değişiklikleri tek seferde kaydet.",
      "Seans ekle",
      "Bugün",
      "",
      "",
      "Tüm salonlar Ana salon",
      "Tüm salonlar",
      "Ana salon",
      "Tüm eğitmenler Örnek Eğitmen",
      "Tüm eğitmenler",
      "Örnek Eğitmen",
      "Hafta",
      "Gün",
      "16 Kasım 2026 Pzt 16",
      "16",
      "17 Kasım 2026 Sal 17",
      "17",
      "18 Kasım 2026 Çar 18",
      "18",
      "18",
      "19 Kasım 2026 Per 19",
      "19",
      "20 Kasım 2026 Cum 20",
      "20",
      "21 Kasım 2026 Cmt 21",
      "21",
      "22 Kasım 2026 Paz 22",
      "22",
      "09:00 - 10:00 ÖE Tango · Sentetik program seansı Ana salon · 1/12 Örnek Eğitmen Geçmiş",
      "18:00 - 19:00 Etkinlik Tango atölyesi Etkinlik Ana salon",
      "Etkinlik",
      "",
      "",
    ],
  ],
  actions: [
    "bağlantı, düğme ve seçim adları, rolleri, devre dışı durumları",
    [
      { tag: "button", role: null, name: "Seans ekle", href: null, disabled: false, checked: null },
      { tag: "button", role: null, name: "Bugün", href: null, disabled: false, checked: null },
      {
        tag: "button",
        role: null,
        name: "Önceki dönem",
        href: null,
        disabled: false,
        checked: null,
      },
      {
        tag: "button",
        role: null,
        name: "Sonraki dönem",
        href: null,
        disabled: false,
        checked: null,
      },
      { tag: "select", role: null, name: "Salon", href: null, disabled: false, checked: null },
      { tag: "select", role: null, name: "Eğitmen", href: null, disabled: false, checked: null },
      { tag: "button", role: "radio", name: "Hafta", href: null, disabled: false, checked: "true" },
      { tag: "button", role: "radio", name: "Gün", href: null, disabled: false, checked: "false" },
      {
        tag: "div",
        role: "button",
        name: "09:00 - 10:00 ÖE Tango · Sentetik program seansı Ana salon · 1/12 Örnek Eğitmen Geçmiş",
        href: null,
        disabled: false,
        checked: null,
      },
      {
        tag: "div",
        role: "button",
        name: "18:00 - 19:00 Etkinlik Tango atölyesi Etkinlik Ana salon",
        href: null,
        disabled: false,
        checked: null,
      },
      {
        tag: "button",
        role: null,
        name: "İptal edilenler (0)",
        href: null,
        disabled: false,
        checked: null,
      },
    ],
  ],
  selects: [
    "salon ve eğitmen süzgeçleri",
    [
      { name: "Salon", value: "", options: ["Tüm salonlar", "Ana salon"] },
      { name: "Eğitmen", value: "", options: ["Tüm eğitmenler", "Örnek Eğitmen"] },
    ],
  ],
  range: ["tarih aralığı", "16 - 22 Kasım 2026"],
  description: [
    "sayfa açıklaması",
    "Seansı sürükleyerek gün ve saatini değiştir, değişiklikleri tek seferde kaydet.",
  ],
  columns: [
    "gün sütun başlıkları",
    [
      "16 Kasım 2026 Pzt 16",
      "17 Kasım 2026 Sal 17",
      "18 Kasım 2026 Çar 18",
      "19 Kasım 2026 Per 19",
      "20 Kasım 2026 Cum 20",
      "21 Kasım 2026 Cmt 21",
      "22 Kasım 2026 Paz 22",
    ],
  ],
  axis: [
    "saat ekseni etiketleri",
    [
      "00:00",
      "01:00",
      "02:00",
      "03:00",
      "04:00",
      "05:00",
      "06:00",
      "07:00",
      "08:00",
      "09:00",
      "10:00",
      "11:00",
      "12:00",
      "13:00",
      "14:00",
      "15:00",
      "16:00",
      "17:00",
      "18:00",
      "19:00",
      "20:00",
      "21:00",
      "22:00",
      "23:00",
    ],
  ],
  events: [
    "takvim öğeleri (seans ve etkinlik)",
    [
      "09:00 - 10:00 ÖE Tango · Sentetik program seansı Ana salon · 1/12 Örnek Eğitmen Geçmiş",
      "18:00 - 19:00 Etkinlik Tango atölyesi Etkinlik Ana salon",
    ],
  ],
  footer: [
    "alt bilgi metinleri",
    [
      "Alt kenardan çekerek süreyi değiştir. Klavyede Shift + ok tuşları seansı taşır.",
      "Taslak (kaydedilmedi)",
    ],
  ],
  overflow: ["yatay taşma yok", false],
};

// Her satır [ham --token, çözülmüş token] için 4 varyant (açık/koyu x masaüstü/mobil) değeridir; ham ve çözülmüş eşitse tek dizge.
const TOKENS: Record<string, TokenLock> = {
  background: ["oklch(1 0 0)", "oklch(0.145 0 0)", "oklch(1 0 0)", "oklch(0.145 0 0)"],
  foreground: ["oklch(0.145 0 0)", "oklch(0.985 0 0)", "oklch(0.145 0 0)", "oklch(0.985 0 0)"],
  card: ["oklch(1 0 0)", "oklch(0.185 0 0)", "oklch(1 0 0)", "oklch(0.185 0 0)"],
  "card-foreground": [
    "oklch(0.145 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.145 0 0)",
    "oklch(0.985 0 0)",
  ],
  popover: ["oklch(1 0 0)", "oklch(0.205 0 0)", "oklch(1 0 0)", "oklch(0.205 0 0)"],
  "popover-foreground": [
    "oklch(0.145 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.145 0 0)",
    "oklch(0.985 0 0)",
  ],
  primary: ["oklch(0.205 0 0)", "oklch(0.922 0 0)", "oklch(0.205 0 0)", "oklch(0.922 0 0)"],
  "primary-foreground": [
    "oklch(0.985 0 0)",
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.205 0 0)",
  ],
  secondary: ["oklch(0.97 0 0)", "oklch(0.269 0 0)", "oklch(0.97 0 0)", "oklch(0.269 0 0)"],
  "secondary-foreground": [
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
  ],
  muted: ["oklch(0.97 0 0)", "oklch(0.269 0 0)", "oklch(0.97 0 0)", "oklch(0.269 0 0)"],
  "muted-foreground": ["oklch(0.5 0 0)", "oklch(0.708 0 0)", "oklch(0.5 0 0)", "oklch(0.708 0 0)"],
  accent: ["oklch(0.97 0 0)", "oklch(0.269 0 0)", "oklch(0.97 0 0)", "oklch(0.269 0 0)"],
  "accent-foreground": [
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
  ],
  destructive: [
    "oklch(0.577 0.245 27.325)",
    "oklch(0.704 0.191 22.216)",
    "oklch(0.577 0.245 27.325)",
    "oklch(0.704 0.191 22.216)",
  ],
  border: [
    "oklch(0.922 0 0)",
    ["oklch(1 0 0 / 10%)", "oklch(1 0 0 / 0.1)"],
    "oklch(0.922 0 0)",
    ["oklch(1 0 0 / 10%)", "oklch(1 0 0 / 0.1)"],
  ],
  input: ["oklch(0.58 0 0)", "oklch(0.62 0 0)", "oklch(0.58 0 0)", "oklch(0.62 0 0)"],
  ring: ["oklch(0.42 0 0)", "oklch(0.82 0 0)", "oklch(0.42 0 0)", "oklch(0.82 0 0)"],
  sidebar: ["oklch(0.985 0 0)", "oklch(0.175 0 0)", "oklch(0.985 0 0)", "oklch(0.175 0 0)"],
  "sidebar-foreground": [
    "oklch(0.145 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.145 0 0)",
    "oklch(0.985 0 0)",
  ],
  "sidebar-accent": ["oklch(0.94 0 0)", "oklch(0.269 0 0)", "oklch(0.94 0 0)", "oklch(0.269 0 0)"],
  "sidebar-accent-foreground": [
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
    "oklch(0.205 0 0)",
    "oklch(0.985 0 0)",
  ],
  "sidebar-border": [
    "oklch(0.922 0 0)",
    ["oklch(1 0 0 / 10%)", "oklch(1 0 0 / 0.1)"],
    "oklch(0.922 0 0)",
    ["oklch(1 0 0 / 10%)", "oklch(1 0 0 / 0.1)"],
  ],
  success: [
    "oklch(0.52 0.13 150)",
    "oklch(0.74 0.15 150)",
    "oklch(0.52 0.13 150)",
    "oklch(0.74 0.15 150)",
  ],
  now: [
    "oklch(0.577 0.245 27.325)",
    "oklch(0.704 0.191 22.216)",
    "oklch(0.577 0.245 27.325)",
    "oklch(0.704 0.191 22.216)",
  ],
  "control-outline-border": [
    ["light-dark(oklch(0.922 0 0), oklch(1 0 0 / 15%))", "oklch(0.922 0 0)"],
    ["light-dark(oklch(1 0 0 / 10%), oklch(1 0 0 / 15%))", "oklch(1 0 0 / 0.15)"],
    ["light-dark(oklch(0.922 0 0), oklch(1 0 0 / 15%))", "oklch(0.922 0 0)"],
    ["light-dark(oklch(1 0 0 / 10%), oklch(1 0 0 / 15%))", "oklch(1 0 0 / 0.15)"],
  ],
};

const L = {
  container: (p: Page): Locator => p.locator("main > div > div"),
  pageHeader: (p: Page): Locator => p.locator("main header").filter({ has: L.h1(p) }),
  h1: (p: Page): Locator => p.getByRole("heading", { level: 1 }),
  description: (p: Page): Locator => L.pageHeader(p).locator("p"),
  addSession: (p: Page): Locator =>
    L.pageHeader(p).getByRole("button", { name: "Seans ekle", exact: true }),
  card: (p: Page): Locator => p.locator("main [data-slot=card]"),
  today: (p: Page): Locator => L.card(p).getByRole("button", { name: "Bugün", exact: true }),
  periods: (p: Page): Locator =>
    L.card(p).getByRole("navigation", { name: "Takvim dönemleri", exact: true }),
  previous: (p: Page): Locator =>
    L.periods(p).getByRole("button", { name: "Önceki dönem", exact: true }),
  next: (p: Page): Locator =>
    L.periods(p).getByRole("button", { name: "Sonraki dönem", exact: true }),
  range: (p: Page): Locator => L.card(p).getByText("16 - 22 Kasım 2026", { exact: true }),
  room: (p: Page): Locator => L.card(p).getByRole("combobox", { name: "Salon", exact: true }),
  instructor: (p: Page): Locator =>
    L.card(p).getByRole("combobox", { name: "Eğitmen", exact: true }),
  viewGroup: (p: Page): Locator =>
    L.card(p).getByRole("radiogroup", { name: "Takvim görünümü", exact: true }),
  viewWeek: (p: Page): Locator => L.viewGroup(p).getByRole("radio", { name: "Hafta", exact: true }),
  viewDay: (p: Page): Locator => L.viewGroup(p).getByRole("radio", { name: "Gün", exact: true }),
  scroll: (p: Page): Locator => p.getByRole("region", { name: "Program günleri", exact: true }),
  day1: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(0),
  day2: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(1),
  day3: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(2),
  day4: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(3),
  day5: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(4),
  day6: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(5),
  day7: (p: Page): Locator => L.scroll(p).getByRole("columnheader").nth(6),
  todayBadge: (p: Page): Locator => L.day3(p).locator("[data-slot=badge]"),
  axis09: (p: Page): Locator => L.scroll(p).getByText("09:00", { exact: true }),
  axis15: (p: Page): Locator => L.scroll(p).getByText("15:00", { exact: true }),
  sessionItem: (p: Page): Locator =>
    L.scroll(p).getByRole("listitem").filter({ hasText: "Sentetik program seansı" }),
  sessionCard: (p: Page): Locator => L.sessionItem(p).getByRole("button"),
  sessionProgress: (p: Page): Locator =>
    L.sessionItem(p).getByRole("progressbar", { name: "Seans kontenjanı" }),
  eventItem: (p: Page): Locator =>
    L.scroll(p).getByRole("listitem").filter({ hasText: event.name }),
  eventCard: (p: Page): Locator => L.eventItem(p).getByRole("button"),
  eventBadge: (p: Page): Locator => L.eventItem(p).locator("[data-slot=badge]"),
  nowLine: (p: Page): Locator => L.scroll(p).locator(".schedule-now-line"),
  footer: (p: Page): Locator => L.card(p).locator("[data-slot=card-footer]"),
  hint: (p: Page): Locator => L.footer(p).locator("> span").nth(0),
  legend: (p: Page): Locator => L.footer(p).locator("> span").nth(1),
  draftMark: (p: Page): Locator => L.legend(p).locator("[data-slot=badge]"),
} satisfies Record<string, (page: Page) => Locator>;

const DESKTOP: Record<keyof typeof L, Rect> = {
  container: [256, 56, 1184, 869.5],
  pageHeader: [288, 76, 1120, 55],
  h1: [288, 76, 486.06, 30],
  description: [288, 110, 486.06, 21],
  addSession: [1277.91, 95, 130.09, 36],
  card: [288, 147, 1120, 730.5],
  today: [309, 162, 68.52, 32],
  periods: [385.52, 162, 72, 32],
  previous: [385.52, 162, 32, 32],
  next: [425.52, 162, 32, 32],
  range: [473.52, 167.5, 129.98, 21],
  room: [948.12, 162, 152, 32],
  instructor: [1108.12, 162, 152, 32],
  viewGroup: [1268.12, 160, 118.88, 36],
  viewWeek: [1271.12, 163, 60.41, 30],
  viewDay: [1333.53, 163, 50.47, 30],
  scroll: [289, 208, 1118, 628],
  day1: [342, 209, 151.28, 59.39],
  day2: [493.28, 209, 152.3, 59.39],
  day3: [645.58, 209, 152.28, 59.39],
  day4: [797.86, 209, 152.3, 59.39],
  day5: [950.16, 209, 152.28, 59.39],
  day6: [1102.44, 209, 152.28, 59.39],
  day7: [1254.72, 209, 152.28, 59.39],
  todayBadge: [709.22, 233.39, 26, 26],
  axis09: [289, 269.54, 52, 15.7],
  axis15: [289, 605.54, 52, 15.7],
  sessionItem: [342, 276.39, 151.28, 56],
  sessionCard: [344, 276.39, 147.28, 54],
  sessionProgress: [423.31, 319.67, 25.59, 4],
  eventItem: [951.16, 780.39, 151.28, 56],
  eventCard: [953.16, 780.39, 147.28, 54],
  eventBadge: [964.16, 817.88, 55.86, 22],
  nowLine: [646.58, 612.39, 151.28, 2],
  footer: [289, 836, 1118, 40.5],
  hint: [309, 847, 447.5, 19.5],
  legend: [1196.02, 847, 146.98, 19.5],
  draftMark: [1196.02, 851.75, 14, 10],
};
const MOBILE: Record<keyof typeof L, Rect> = {
  container: [0, 56, 390, 1021.5],
  pageHeader: [16, 76, 358, 128],
  h1: [16, 76, 358, 30],
  description: [16, 110, 358, 42],
  addSession: [16, 168, 130.09, 36],
  card: [16, 220, 358, 809.5],
  today: [37, 233, 68.52, 32],
  periods: [113.52, 233, 72, 32],
  previous: [113.52, 233, 32, 32],
  next: [153.52, 233, 32, 32],
  range: [201.52, 238.5, 129.98, 21],
  room: [37, 273, 152, 32],
  instructor: [197, 273, 152, 32],
  viewGroup: [37, 313, 118.88, 36],
  viewWeek: [40, 316, 60.41, 30],
  viewDay: [102.41, 316, 50.47, 30],
  scroll: [17, 361, 356, 572],
  day1: [62, 362, 103, 59.39],
  day2: [165, 362, 104, 59.39],
  day3: [269, 362, 104, 59.39],
  day4: [373, 362, 104, 59.39],
  day5: [477, 362, 104, 59.39],
  day6: [581, 362, 104, 59.39],
  day7: [685, 362, 104, 59.39],
  todayBadge: [308.5, 386.39, 26, 26],
  axis09: [17, 422.54, 44, 15.7],
  axis15: [17, 758.54, 44, 15.7],
  sessionItem: [62, 429.39, 103, 56],
  sessionCard: [64, 429.39, 99, 54],
  sessionProgress: [114.63, 472.67, 8, 4],
  eventItem: [478, 933.39, 103, 56],
  eventCard: [480, 933.39, 99, 54],
  eventBadge: [489, 970.88, 55.86, 22],
  nowLine: [270, 765.39, 103, 2],
  footer: [17, 933, 356, 95.5],
  hint: [37, 944, 316, 39],
  legend: [37, 999, 146.98, 19.5],
  draftMark: [37, 1003.75, 14, 10],
};

// Linux Chromium kutuları CI'daki L02 `[lock-measure] ders-programi <varyant> chromium/linux` günlüğünden
// alındı (PR 577, chromium ve mobile-chromium profilleri aynı); bkz. e2e/lock.ts.
const LINUX_CHROMIUM_DESKTOP: Record<keyof typeof L, Rect> = {
  container: [256, 56, 1184, 869.5],
  pageHeader: [288, 76, 1120, 55],
  h1: [288, 76, 489, 30],
  description: [288, 110, 489, 21],
  addSession: [1278, 95, 130, 36],
  card: [288, 147, 1120, 730.5],
  today: [309, 162, 69, 32],
  periods: [386, 162, 72, 32],
  previous: [386, 162, 32, 32],
  next: [426, 162, 32, 32],
  range: [474, 167.5, 131, 21],
  room: [948, 162, 152, 32],
  instructor: [1108, 162, 152, 32],
  viewGroup: [1268, 160, 119, 36],
  viewWeek: [1271, 163, 61, 30],
  viewDay: [1334, 163, 50, 30],
  scroll: [289, 208, 1118, 628],
  day1: [342, 209, 151.28, 59.39],
  day2: [493.28, 209, 152.3, 59.39],
  day3: [645.58, 209, 152.28, 59.39],
  day4: [797.86, 209, 152.3, 59.39],
  day5: [950.16, 209, 152.28, 59.39],
  day6: [1102.44, 209, 152.28, 59.39],
  day7: [1254.72, 209, 152.28, 59.39],
  todayBadge: [709.22, 233.39, 26, 26],
  axis09: [289, 269.54, 52, 15.7],
  axis15: [289, 605.54, 52, 15.7],
  sessionItem: [342, 276.39, 151.28, 56],
  sessionCard: [344, 276.39, 147.28, 54],
  sessionProgress: [424, 319.67, 25.28, 4],
  eventItem: [951.16, 780.39, 151.28, 56],
  eventCard: [953.16, 780.39, 147.28, 54],
  eventBadge: [964.16, 817.88, 55, 22],
  nowLine: [646.58, 612.39, 151.28, 2],
  footer: [289, 836, 1118, 40.5],
  hint: [309, 847, 443, 19.5],
  legend: [1195, 847, 148, 19.5],
  draftMark: [1195, 851.75, 14, 10],
};

const LINUX_CHROMIUM_MOBILE: Record<keyof typeof L, Rect> = {
  container: [0, 56, 390, 1021.5],
  pageHeader: [16, 76, 358, 128],
  h1: [16, 76, 358, 30],
  description: [16, 110, 358, 42],
  addSession: [16, 168, 130, 36],
  card: [16, 220, 358, 809.5],
  today: [37, 233, 69, 32],
  periods: [114, 233, 72, 32],
  previous: [114, 233, 32, 32],
  next: [154, 233, 32, 32],
  range: [202, 238.5, 131, 21],
  room: [37, 273, 152, 32],
  instructor: [197, 273, 152, 32],
  viewGroup: [37, 313, 119, 36],
  viewWeek: [40, 316, 61, 30],
  viewDay: [103, 316, 50, 30],
  scroll: [17, 361, 356, 572],
  day1: [62, 362, 103, 59.39],
  day2: [165, 362, 104, 59.39],
  day3: [269, 362, 104, 59.39],
  day4: [373, 362, 104, 59.39],
  day5: [477, 362, 104, 59.39],
  day6: [581, 362, 104, 59.39],
  day7: [685, 362, 104, 59.39],
  todayBadge: [308.5, 386.39, 26, 26],
  axis09: [17, 422.54, 44, 15.7],
  axis15: [17, 758.54, 44, 15.7],
  sessionItem: [62, 429.39, 103, 56],
  sessionCard: [64, 429.39, 99, 54],
  sessionProgress: [114.63, 472.67, 8, 4],
  eventItem: [478, 933.39, 103, 56],
  eventCard: [480, 933.39, 99, 54],
  eventBadge: [489, 970.88, 55, 22],
  nowLine: [270, 765.39, 103, 2],
  footer: [17, 933, 356, 95.5],
  hint: [37, 944, 316, 39],
  legend: [37, 999, 148, 19.5],
  draftMark: [37, 1003.75, 14, 10],
};

const COLORS: Record<keyof typeof L, ColorLock> = {
  container: { fg: "token:foreground", bg: "transparent" },
  pageHeader: { fg: "token:foreground", bg: "transparent" },
  h1: { fg: "token:foreground", bg: "transparent" },
  description: { fg: "token:muted-foreground", bg: "transparent" },
  addSession: { fg: "token:primary-foreground", bg: "token:primary", bd: "transparent" },
  card: { fg: "token:foreground", bg: "token:card", bd: "token:border" },
  today: { fg: "token:foreground", bg: "token:background", bd: "token:control-outline-border" },
  periods: { fg: "token:foreground", bg: "transparent" },
  previous: { fg: "token:foreground", bg: "token:background", bd: "token:control-outline-border" },
  next: { fg: "token:foreground", bg: "token:background", bd: "token:control-outline-border" },
  range: { fg: "token:foreground", bg: "transparent" },
  room: { fg: "token:foreground", bg: "transparent", bd: "token:control-outline-border" },
  instructor: { fg: "token:foreground", bg: "transparent", bd: "token:control-outline-border" },
  viewGroup: { fg: "token:foreground", bg: "token:secondary" },
  viewWeek: { fg: "token:foreground", bg: "token:background" },
  viewDay: { fg: "token:muted-foreground", bg: "transparent" },
  scroll: { fg: "token:foreground", bg: "transparent", bd: "token:border" },
  day1: { fg: "token:foreground", bg: "transparent" },
  day2: { fg: "token:foreground", bg: "transparent" },
  day3: { fg: "token:foreground", bg: "transparent" },
  day4: { fg: "token:foreground", bg: "transparent" },
  day5: { fg: "token:foreground", bg: "transparent" },
  day6: { fg: "token:foreground", bg: "transparent" },
  day7: { fg: "token:foreground", bg: "transparent" },
  todayBadge: { fg: "token:primary-foreground", bg: "token:primary", bd: "transparent" },
  axis09: { fg: "token:muted-foreground", bg: "transparent" },
  axis15: { fg: "token:muted-foreground", bg: "transparent" },
  sessionItem: { fg: "token:foreground", bg: "transparent" },
  sessionCard: { fg: "token:muted-foreground", bg: "token:muted", bd: "token:border" },
  sessionProgress: { fg: "token:muted-foreground", bg: "transparent" },
  eventItem: { fg: "token:foreground", bg: "transparent" },
  eventCard: {
    fg: "token:foreground",
    bg: ["oklab(0.9523 0 0)", "oklab(0.22922 0 0)", "oklab(0.9523 0 0)", "oklab(0.22922 0 0)"],
    bd: "token:border",
  },
  eventBadge: { fg: "token:foreground", bg: "transparent", bd: "token:border" },
  nowLine: { fg: "token:foreground", bg: "transparent", bd: "token:now" },
  footer: {
    fg: "token:foreground",
    bg: [
      "oklab(0.97 0 0 / 0.5)",
      "oklab(0.269 0 0 / 0.5)",
      "oklab(0.97 0 0 / 0.5)",
      "oklab(0.269 0 0 / 0.5)",
    ],
    bd: "token:border",
  },
  hint: { fg: "token:muted-foreground", bg: "transparent" },
  legend: { fg: "token:muted-foreground", bg: "transparent" },
  draftMark: { fg: "token:foreground", bg: "transparent", bd: "token:foreground" },
};

// Görünüm alanı/tema lock.ts tarafından ayarlanır; burada yalnız ekran verisi ve hazır beklemesi.
async function openSchedule(page: Page) {
  const native = await mockSessionDetail(page, {
    existing: true,
    allowEditor: true,
    signIn: false,
    openDetail: false,
  });
  const scheduleUrl = `${origin}/o/${I.org}/c/${I.center}/schedule`;
  await native.studio.native.seedSession(scheduleUrl);
  const at = "2026-11-18T12:00:00Z";
  await page.clock.setFixedTime(new Date(at));
  // auth-schedule fixture'ındaki gibi seans haftanın pazartesisi 09:00 (Europe/Istanbul) başlar.
  native.session.starts_at = "2026-11-16T06:00:00Z";
  native.session.ends_at = "2026-11-16T07:00:00Z";
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", (route) => {
    const session = native.session;
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [
            {
              id: session.id,
              type: "session",
              center_id: I.center,
              starts_at: session.starts_at,
              ends_at: session.ends_at,
              title: "Sentetik program seansı",
              resources: [{ kind: "room", id: I.room }],
              capacity: session.capacity,
            },
            {
              id: event.id,
              type: "event",
              center_id: I.center,
              title: event.name,
              starts_at: event.interval.starts_at,
              ends_at: event.interval.ends_at,
              resources: [{ kind: "room", id: I.room }],
            },
          ],
          next_cursor: null,
          as_of: at,
        },
      },
    });
  });
  await page.goto(scheduleUrl);
  await expect(page).toHaveURL(scheduleUrl);
  await expect(
    page.getByRole("heading", { level: 1, name: "Ders programı", exact: true }),
  ).toBeVisible();
  await expect(L.sessionItem(page)).toBeVisible();
  await expect(L.eventItem(page)).toBeVisible();
  await expect(L.nowLine(page)).toHaveCount(1);
  await expect(L.range(page)).toBeVisible();
  // Takvim ilk saate (09:00) iki rAF sonra kendisi kaydırır (event-calendar.tsx scrollToInitialHour).
  // CI mobile-webkit'te ölçüm bu kaydırmadan önce yapılabildi; kutular kaydırma tamamlandıktan sonra okunur.
  await expect
    .poll(
      () =>
        page.evaluate<number>(`Math.max(0, ...Array.from(document.querySelectorAll(
          "[role=region][aria-label='Program günleri'], [role=region][aria-label='Program günleri'] *",
        )).map((e) => e.scrollTop))`),
      { message: "takvim ilk saate kaydırıldı" },
    )
    .toBeGreaterThan(0);
  // An initial scroll can occur before the calendar SDK finishes sizing the
  // hour lanes and weekday columns. Ensure the 09:00 Monday session is in its
  // actual time slot before reading the exact, unchanged geometry lock.
  await expect
    .poll(
      async () => {
        const [axis09, axis10, day, session] = await Promise.all([
          L.axis09(page).boundingBox(),
          L.scroll(page).getByText("10:00", { exact: true }).boundingBox(),
          L.day1(page).boundingBox(),
          L.sessionItem(page).boundingBox(),
        ]);
        return Boolean(
          axis09 &&
          axis10 &&
          day &&
          session &&
          day.x > axis09.x &&
          session.x >= day.x - 1 &&
          session.x < day.x + day.width &&
          session.y >= axis09.y &&
          session.y < axis10.y,
        );
      },
      { message: "takvim seansı pazartesi 09:00 saat hücresinde hazır" },
    )
    .toBe(true);
}

// Tarayıcıda çalışan betik dizgedir: e2e tsconfig'inde DOM tipi yoktur (bkz. layout.ts).
// Metinler textContent ile okunur: WebKit sr-only öğelerde innerText'i boş döndürür.
const PAGE_FACTS_SCRIPT = `(() => {
  const norm = (value) => (value ?? "").replace(/\\s+/g, " ").trim();
  const text = (element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts = [];
    while (walker.nextNode()) parts.push(walker.currentNode.nodeValue);
    return norm(parts.join(" "));
  };
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const wrapper = document.querySelector("main > div > div");
  const pageHeaders = all("main header").filter((element) => element.querySelector("h1"));
  if (pageHeaders.length !== 1) {
    throw new Error(
      "Expected exactly one main header containing an h1; found " + pageHeaders.length,
    );
  }
  const header = pageHeaders[0];
  const card = wrapper.querySelector("[data-slot=card]");
  const scroll = wrapper.querySelector("[role=region][aria-label='Program günleri']");
  const footer = card.querySelector("[data-slot=card-footer]");
  const items = all("[role=listitem]", scroll);
  const columns = all("[role=columnheader]", scroll);
  return {
    counts: {
      h1: all("h1").length,
      h2: all("h2").length,
      h3: all("h3").length,
      pageHeaderActions: all("a,button", header).length,
      cards: all("[data-slot=card]").length,
      periodButtons: all("nav[aria-label='Takvim dönemleri'] button", card).length,
      todayButtons: all("button", card).filter((b) => text(b) === "Bugün").length,
      selects: all("select", card).length,
      selectOptions: all("select option", card).length,
      viewRadios: all("[role=radiogroup] [role=radio]", card).length,
      columnHeaders: columns.length,
      todayBadges: all("[data-slot=badge]", scroll).filter((b) => b.closest("[role=columnheader]")).length,
      axisLabels: all("*", scroll).filter((e) => e.children.length === 0 && /^\\d\\d:\\d\\d$/.test(text(e))).length,
      eventItems: items.length,
      sessionItems: items.filter((e) => e.querySelector("[role=progressbar]")).length,
      kindEventItems: items.filter((e) => e.querySelector("[data-slot=badge]")).length,
      progressbars: all("[role=progressbar]", scroll).length,
      nowLines: all(".schedule-now-line", scroll).length,
      footerSpans: all(":scope > span", footer).length,
      draftMarks: all("[data-slot=badge]", footer).length,
      alerts: all("[role=alert]", wrapper).length,
      statusRegions: all("[role=status]", wrapper).length,
    },
    // sr-only öğeler için WebKit innerText boş döner; başlıklar textContent ile okunur.
    headings: all("main h1, main h2, main h3").map((e) => [e.tagName.toLowerCase(), text(e)]),
    labels: all("h1,p,button,a,select,option,strong,[data-slot=badge],[role=radio],[role=columnheader],[role=listitem]", wrapper).map((e) =>
      text(e).slice(0, 140),
    ),
    actions: all("a, button, select, [role=radio], [role=listitem] [role=button]", wrapper).map((e) => ({
      tag: e.tagName.toLowerCase(),
      role: e.getAttribute("role"),
      name: e.getAttribute("aria-label") ?? text(e),
      href: e.getAttribute("href"),
      disabled: e.disabled ?? false,
      checked: e.getAttribute("aria-checked"),
    })),
    selects: all("select", card).map((s) => ({
      name: s.getAttribute("aria-label"),
      value: s.value,
      options: all("option", s).map(text),
    })),
    range: text(card.querySelector("nav[aria-label='Takvim dönemleri']").nextElementSibling),
    description: text(header.querySelector("p")),
    columns: columns.map(text),
    axis: all("*", scroll).filter((e) => e.children.length === 0 && /^\\d\\d:\\d\\d$/.test(text(e))).map(text),
    events: items.map((e) => text(e)),
    footer: all(":scope > span", footer).map(text),
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
})()`;

lockScreen("ders-programi", {
  open: openSchedule,
  factsScript: PAGE_FACTS_SCRIPT,
  facts: FACTS,
  tokens: TOKENS,
  locators: L,
  rects: {
    "light-1440x900": DESKTOP,
    "dark-1440x900": DESKTOP,
    "light-390x844": MOBILE,
    "dark-390x844": MOBILE,
  },
  linuxChromiumRects: {
    "light-1440x900": LINUX_CHROMIUM_DESKTOP,
    "dark-1440x900": LINUX_CHROMIUM_DESKTOP,
    "light-390x844": LINUX_CHROMIUM_MOBILE,
    "dark-390x844": LINUX_CHROMIUM_MOBILE,
  },
  colors: COLORS,
});
