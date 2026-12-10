import type { Locator, Page } from "@playwright/test";
import type { ManagementWorkView } from "@ftksaas/api-contracts";
import { origin } from "./auth-fixture.js";
import { lockScreen, type ColorLock, type FactLock, type Rect, type TokenLock } from "./lock.js";
import { mockSessionDetail, sessionIds as S } from "./session-detail-fixture.js";
import { studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi (apps/web/docs/remaining-work.md#kabul-kilit-testleri): /o/$orgId/c/$centerId/overview.
// Beklenen değerler onaylı main görünümünün (source_sha f44d78e2) ölçümünden üretilmiş sabitlerdir;
// kutular paketlenmiş Geist fontuyla ölçülür (remaining-work.md#urun-yazi-tipi), platform fontuna bağlı değildir;
// hedef çizimle farklar (GB-VIS-01..06) kilide girmez, test mevcut durumu kilitler. Kabuk (üst çubuk,
// kenar çubuğu, breadcrumb, arama) kilitlenmez; yalnız `main > div > div` içeriği kilitlenir.
// Varyant kurulumu, kutu/renk/token okuması ve karşılaştırmalar ortak e2e/lock.ts içindedir.

const FACTS: Record<string, FactLock> = {
  counts: [
    "bölüm ve öğe sayıları",
    {
      h1: 1,
      pageHeaderActions: 2,
      timelineRows: 2,
      timelineNowMarkers: 1,
      timelineLessonRows: 1,
      nextDlRows: 3,
      nextParticipantRows: 1,
      nextSeeAllLinks: 1,
      nextFooterActions: 2,
      workRows: 3,
      workButtons: 6,
      workBadges: 3,
      cards: 3,
      h2: 3,
      h3: 1,
    },
  ],
  headings: [
    "başlıklar",
    [
      ["h1", "Bugünün programı"],
      ["h2", "Bugünün dersleri"],
      ["h2", "Sentetik seans"],
      ["h3", "Kayıtlı üyeler"],
      ["h2", "Bekleyen işler"],
    ],
  ],
  labels: [
    "başlık, etiket ve düğme metinleri",
    [
      "Bugünün programı",
      "Pazartesi, 16 Kasım",
      "Programı aç",
      "Ders ekle",
      "Bugünün dersleri",
      "15:00",
      "15:00",
      "16:00",
      "17:00",
      "Sentetik seans",
      "Örnek Eğitmen, Atanmış salon",
      "60 dk sonra",
      "Sentetik seans",
      "Eğitmen",
      "Örnek Eğitmen",
      "Salon",
      "Atanmış salon",
      "Kontenjan",
      "1 / 12, 11 yer boş",
      "Kayıtlı üyeler",
      "Satın alınmış paket, 7 hak kaldı",
      "Tümünü gör (1)",
      "Seansı aç",
      "Yoklamayı aç",
      "Bekleyen işler",
      "Seçili merkezde 3 yetkili bekleyen iş",
      "Ders yoklaması",
      "Bekliyor",
      "İşi aç",
      "CRM takibi · Örnek üye · Son tarih: 16.11.2026 16:00",
      "Bekliyor",
      "İşi aç",
      "Başvuru incelemesi",
      "Bekliyor",
      "İşi aç",
      "Sayfa 1",
      "",
      "",
      "İş listesini yeniden oku",
    ],
  ],
  actions: [
    "bağlantı ve düğme adları, adresleri, devre dışı durumları",
    [
      { tag: "a", name: "Programı aç", href: "/o/<id3>/c/<id4>/schedule", disabled: false },
      { tag: "button", name: "Ders ekle", href: null, disabled: false },
      { tag: "button", name: "Sentetik seans", href: null, disabled: false },
      {
        tag: "a",
        name: "Tümünü gör (1)",
        href: "/o/<id3>/c/<id4>/sessions/<id85>?tab=participants",
        disabled: false,
      },
      {
        tag: "a",
        name: "Seansı aç",
        href: "/o/<id3>/c/<id4>/sessions/<id85>?tab=participants",
        disabled: false,
      },
      { tag: "button", name: "Yoklamayı aç", href: null, disabled: false },
      { tag: "button", name: "İşi aç", href: null, disabled: false },
      { tag: "button", name: "İşi aç", href: null, disabled: false },
      { tag: "button", name: "İşi aç", href: null, disabled: false },
      { tag: "button", name: "Önceki", href: null, disabled: true },
      { tag: "button", name: "Sonraki", href: null, disabled: false },
      { tag: "button", name: "İş listesini yeniden oku", href: null, disabled: false },
    ],
  ],
  dl: [
    "Sıradaki ders ayrıntı satırları",
    [
      { label: "Eğitmen", value: "Örnek Eğitmen" },
      { label: "Salon", value: "Atanmış salon" },
      { label: "Kontenjan", value: "1 / 12, 11 yer boş" },
    ],
  ],
  dateLine: ["tarih satırı", "Pazartesi, 16 Kasım"],
  timeline: [
    "zaman çizelgesi satırları",
    [
      { aria: "Şu an 15:00", text: "15:00" },
      {
        aria: null,
        text: "16:00 17:00 Sentetik seans Örnek Eğitmen, Atanmış salon 1 / 12 60 dk sonra",
      },
    ],
  ],
  badges: ["rozetler", ["15:00", "60 dk sonra", "Bekliyor", "Bekliyor", "Bekliyor"]],
  work: [
    "Bekleyen işler satırları",
    [
      "Açık ders yoklaması Ders yoklaması Bekliyor İşi aç",
      "Merkez takip kaydı CRM takibi · Örnek üye · Son tarih: 16.11.2026 16:00 Bekliyor İşi aç",
      "Bekleyen örnek başvuru Başvuru incelemesi Bekliyor İşi aç",
    ],
  ],
  workStatus: ["Bekleyen işler durum satırı", "Seçili merkezde 3 yetkili bekleyen iş"],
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
  dateLine: (p: Page): Locator => L.pageHeader(p).locator("p"),
  openSchedule: (p: Page): Locator => p.getByRole("link", { name: "Programı aç", exact: true }),
  addLesson: (p: Page): Locator => p.getByRole("button", { name: "Ders ekle", exact: true }),
  timelineCard: (p: Page): Locator => card(p, "Bugünün dersleri"),
  timelineH2: (p: Page): Locator => L.timelineCard(p).getByRole("heading", { level: 2 }),
  timelineList: (p: Page): Locator =>
    p.getByRole("list", { name: "Bugünün dersleri", exact: true }),
  nowRow: (p: Page): Locator => L.timelineList(p).getByRole("listitem").nth(0),
  nowRule: (p: Page): Locator => L.nowRow(p).locator("hr"),
  nowBadge: (p: Page): Locator => L.nowRow(p).locator("[data-slot=badge]"),
  nowTime: (p: Page): Locator => L.nowRow(p).locator("time"),
  lessonRow: (p: Page): Locator => L.timelineList(p).getByRole("listitem").nth(1),
  lessonTitle: (p: Page): Locator => L.lessonRow(p).getByRole("button", { name: "Sentetik seans" }),
  lessonBadge: (p: Page): Locator => L.lessonRow(p).locator("[data-slot=badge]"),
  lessonProgress: (p: Page): Locator =>
    p.getByRole("progressbar", { name: "Sentetik seans kontenjanı" }),
  nextCard: (p: Page): Locator => p.getByRole("region", { name: "Sıradaki ders", exact: true }),
  nextH2: (p: Page): Locator => L.nextCard(p).getByRole("heading", { level: 2 }),
  nextDl: (p: Page): Locator => L.nextCard(p).locator("dl"),
  nextH3: (p: Page): Locator => L.nextCard(p).getByRole("heading", { level: 3 }),
  participantRow: (p: Page): Locator => L.nextCard(p).getByRole("list").getByRole("listitem"),
  seeAll: (p: Page): Locator => L.nextCard(p).getByRole("link", { name: /^Tümünü gör/ }),
  nextFooter: (p: Page): Locator => L.nextCard(p).locator("[data-slot=card-footer]"),
  openSession: (p: Page): Locator => L.nextFooter(p).getByRole("link", { name: "Seansı aç" }),
  openAttendance: (p: Page): Locator =>
    L.nextFooter(p).getByRole("button", { name: "Yoklamayı aç" }),
  workCard: (p: Page): Locator => card(p, "Bekleyen işler"),
  workH2: (p: Page): Locator => L.workCard(p).getByRole("heading", { level: 2 }),
  workStatus: (p: Page): Locator => L.workCard(p).getByRole("status"),
  workList: (p: Page): Locator => L.workCard(p).locator("[data-slot=item-group]"),
  workRow1: (p: Page): Locator => L.workList(p).getByRole("listitem").nth(0),
  workRow2: (p: Page): Locator => L.workList(p).getByRole("listitem").nth(1),
  workRow3: (p: Page): Locator => L.workList(p).getByRole("listitem").nth(2),
  workOpen1: (p: Page): Locator => L.workRow1(p).getByRole("button", { name: "İşi aç" }),
  workOpen2: (p: Page): Locator => L.workRow2(p).getByRole("button", { name: "İşi aç" }),
  workOpen3: (p: Page): Locator => L.workRow3(p).getByRole("button", { name: "İşi aç" }),
  workFooter: (p: Page): Locator => L.workCard(p).locator("[data-slot=card-footer]"),
  workPrev: (p: Page): Locator => L.workCard(p).getByRole("button", { name: "Önceki" }),
  workNext: (p: Page): Locator => L.workCard(p).getByRole("button", { name: "Sonraki" }),
  workReload: (p: Page): Locator =>
    L.workCard(p).getByRole("button", { name: "İş listesini yeniden oku" }),
} satisfies Record<string, (page: Page) => Locator>;

function card(page: Page, heading: string) {
  return page
    .locator("[data-slot=card]")
    .filter({ has: page.getByRole("heading", { level: 2, name: heading, exact: true }) });
}

// Kutular masaüstü (1440x900) ve mobil (390x844) için tek tablodur; açık/koyu varyantlar aynı kutuyu ±1 px ile doğrular.
const DESKTOP: Record<keyof typeof L, Rect> = {
  container: [256, 56, 1184, 939.64],
  pageHeader: [288, 76, 1120, 55],
  h1: [288, 76, 203.73, 30],
  dateLine: [288, 110, 203.73, 21],
  openSchedule: [1167.94, 95, 112.48, 36],
  addLesson: [1288.42, 95, 119.58, 36],
  timelineCard: [288, 147, 744, 89.5],
  timelineH2: [308, 147, 130.23, 24],
  timelineList: [289, 148, 742, 87.5],
  nowRow: [289, 160, 742, 1],
  nowRule: [289, 160, 742, 1],
  nowBadge: [321, 151, 45.64, 18],
  nowTime: [327, 152, 33.64, 16],
  lessonRow: [289, 161, 742, 74.5],
  lessonTitle: [389, 177, 97.89, 21],
  lessonBadge: [911, 187.25, 100, 22],
  lessonProgress: [779, 207.25, 120, 4],
  nextCard: [1056, 147, 352, 359.89],
  nextH2: [1077, 164, 310, 22.39],
  nextDl: [1077, 223.39, 310, 79],
  nextH3: [1077, 326.39, 310, 19.5],
  participantRow: [1077, 361.89, 310, 42],
  seeAll: [1077, 415.89, 92.31, 21],
  nextFooter: [1057, 452.89, 350, 53],
  openSession: [1077, 463.89, 89.44, 32],
  openAttendance: [1275.72, 463.89, 111.28, 32],
  workCard: [288, 522.89, 1120, 424.75],
  workH2: [309, 539.89, 1078, 24],
  workStatus: [309, 599.89, 1078, 20],
  workList: [309, 631.89, 1078, 233.75],
  workRow1: [309, 631.89, 1078, 71.25],
  workRow2: [309, 713.14, 1078, 71.25],
  workRow3: [309, 794.39, 1078, 71.25],
  workOpen1: [1327.02, 651.52, 59.98, 32],
  workOpen2: [1327.02, 732.77, 59.98, 32],
  workOpen3: [1327.02, 814.02, 59.98, 32],
  workFooter: [289, 879.64, 1118, 67],
  workPrev: [1128.8, 902.64, 32, 32],
  workNext: [1164.8, 902.64, 32, 32],
  workReload: [1204.8, 900.64, 182.2, 36],
};
const MOBILE: Record<keyof typeof L, Rect> = {
  container: [0, 56, 390, 1187.14],
  pageHeader: [16, 76, 358, 107],
  h1: [16, 76, 203.73, 30],
  dateLine: [16, 110, 203.73, 21],
  openSchedule: [16, 147, 112.48, 36],
  addLesson: [136.48, 147, 119.58, 36],
  timelineCard: [16, 199, 358, 131.5],
  timelineH2: [36, 199, 130.23, 24],
  timelineList: [17, 200, 356, 129.5],
  nowRow: [17, 212, 356, 1],
  nowRule: [17, 212, 356, 1],
  nowBadge: [49, 203, 45.64, 18],
  nowTime: [55, 204, 33.64, 16],
  lessonRow: [17, 213, 356, 116.5],
  lessonTitle: [109, 229, 97.89, 21],
  lessonBadge: [241, 289.5, 100, 22],
  lessonProgress: [109, 309.5, 120, 4],
  nextCard: [16, 354.5, 358, 359.89],
  nextH2: [37, 371.5, 316, 22.39],
  nextDl: [37, 430.89, 316, 79],
  nextH3: [37, 533.89, 316, 19.5],
  participantRow: [37, 569.39, 316, 42],
  seeAll: [37, 623.39, 92.31, 21],
  nextFooter: [17, 660.39, 356, 53],
  openSession: [37, 671.39, 89.44, 32],
  openAttendance: [241.72, 671.39, 111.28, 32],
  workCard: [16, 730.39, 358, 464.75],
  workH2: [37, 747.39, 316, 24],
  workStatus: [37, 827.39, 316, 20],
  workList: [37, 859.39, 316, 253.75],
  workRow1: [37, 859.39, 316, 71.25],
  workRow2: [37, 940.64, 316, 91.25],
  workRow3: [37, 1041.89, 316, 71.25],
  workOpen1: [293.02, 879.02, 59.98, 32],
  workOpen2: [293.02, 970.27, 59.98, 32],
  workOpen3: [293.02, 1061.52, 59.98, 32],
  workFooter: [17, 1127.14, 356, 67],
  workPrev: [94.8, 1150.14, 32, 32],
  workNext: [130.8, 1150.14, 32, 32],
  workReload: [170.8, 1148.14, 182.2, 36],
};

// Linux Chromium metin ilerlemelerini tam piksele yuvarlar (bkz. lock.ts); yalnız farklı ölçülen kutular
// burada yeniden yazılır. Mobilde iş listesinin alt bilgisi iki satıra sarılır.
const LINUX_CHROMIUM_DESKTOP: Record<keyof typeof L, Rect> = {
  ...DESKTOP,
  timelineH2: [308, 147, 134, 24],
  nowBadge: [321, 151, 44, 18],
  nowTime: [327, 152, 32, 16],
  lessonTitle: [389, 177, 100, 21],
  workOpen1: [1326, 651.52, 61, 32],
  workOpen2: [1326, 732.77, 61, 32],
  workOpen3: [1326, 814.02, 61, 32],
  workPrev: [1124, 902.64, 32, 32],
  workNext: [1160, 902.64, 32, 32],
  workReload: [1200, 900.64, 187, 36],
};
const LINUX_CHROMIUM_MOBILE: Record<keyof typeof L, Rect> = {
  ...MOBILE,
  container: [0, 56, 390, 1219.14],
  timelineH2: [36, 199, 134, 24],
  nowBadge: [49, 203, 44, 18],
  nowTime: [55, 204, 32, 16],
  lessonTitle: [109, 229, 100, 21],
  workCard: [16, 730.39, 358, 496.75],
  workOpen1: [292, 879.02, 61, 32],
  workOpen2: [292, 970.27, 61, 32],
  workOpen3: [292, 1061.52, 61, 32],
  workFooter: [17, 1127.14, 356, 99],
  workPrev: [37, 1182.14, 32, 32],
  workNext: [73, 1182.14, 32, 32],
  workReload: [113, 1180.14, 187, 36],
};

const COLORS: Record<keyof typeof L, ColorLock> = {
  container: { fg: "token:foreground", bg: "transparent" },
  pageHeader: { fg: "token:foreground", bg: "transparent" },
  h1: { fg: "token:foreground", bg: "transparent" },
  dateLine: { fg: "token:muted-foreground", bg: "transparent" },
  openSchedule: {
    fg: "token:foreground",
    bg: "token:background",
    bd: "token:control-outline-border",
  },
  addLesson: { fg: "token:primary-foreground", bg: "token:primary" },
  timelineCard: { fg: "token:card-foreground", bg: "token:card", bd: "token:border" },
  timelineH2: { fg: "token:foreground", bg: "transparent" },
  timelineList: { fg: "token:foreground", bg: "transparent" },
  nowRow: { fg: "token:foreground", bg: "transparent" },
  nowRule: {
    fg: ["oklch(0.145 0 0)", "oklch(0.985 0 0)", "oklch(0.145 0 0)", "oklch(0.985 0 0)"],
    bg: "token:now",
  },
  nowBadge: { fg: "token:now", bg: "token:card" },
  nowTime: { fg: "token:now", bg: "transparent" },
  lessonRow: { fg: "token:secondary-foreground", bg: "token:secondary" },
  lessonTitle: { fg: "token:primary", bg: "transparent" },
  lessonBadge: { fg: "token:primary-foreground", bg: "token:primary" },
  lessonProgress: {
    fg: ["oklch(0.5 0 0)", "oklch(0.708 0 0)", "oklch(0.5 0 0)", "oklch(0.708 0 0)"],
    bg: "transparent",
  },
  nextCard: { fg: "token:card-foreground", bg: "token:card", bd: "token:border" },
  nextH2: { fg: "token:foreground", bg: "transparent" },
  nextDl: { fg: "token:foreground", bg: "transparent" },
  nextH3: { fg: "token:muted-foreground", bg: "transparent" },
  participantRow: { fg: "token:foreground", bg: "transparent" },
  seeAll: { fg: "token:muted-foreground", bg: "transparent" },
  nextFooter: {
    fg: "token:foreground",
    bg: [
      "oklab(0.97 0 0 / 0.5)",
      "oklab(0.269 0 0 / 0.5)",
      "oklab(0.97 0 0 / 0.5)",
      "oklab(0.269 0 0 / 0.5)",
    ],
    bd: "token:border",
  },
  openSession: {
    fg: "token:foreground",
    bg: "token:background",
    bd: "token:control-outline-border",
  },
  openAttendance: { fg: "token:primary-foreground", bg: "token:primary" },
  workCard: { fg: "token:card-foreground", bg: "token:card", bd: "token:border" },
  workH2: { fg: "token:foreground", bg: "transparent" },
  workStatus: { fg: "token:muted-foreground", bg: "transparent" },
  workList: { fg: "token:foreground", bg: "transparent" },
  workRow1: { fg: "token:foreground", bg: "transparent" },
  workRow2: { fg: "token:foreground", bg: "transparent" },
  workRow3: { fg: "token:foreground", bg: "transparent" },
  workOpen1: {
    fg: "token:foreground",
    bg: "token:background",
    bd: ["oklch(0.58 0 0)", "oklch(0.62 0 0)", "oklch(0.58 0 0)", "oklch(0.62 0 0)"],
  },
  workOpen2: {
    fg: "token:foreground",
    bg: "token:background",
    bd: ["oklch(0.58 0 0)", "oklch(0.62 0 0)", "oklch(0.58 0 0)", "oklch(0.62 0 0)"],
  },
  workOpen3: {
    fg: "token:foreground",
    bg: "token:background",
    bd: ["oklch(0.58 0 0)", "oklch(0.62 0 0)", "oklch(0.58 0 0)", "oklch(0.62 0 0)"],
  },
  workFooter: {
    fg: "token:foreground",
    bg: [
      "oklab(0.97 0 0 / 0.5)",
      "oklab(0.269 0 0 / 0.5)",
      "oklab(0.97 0 0 / 0.5)",
      "oklab(0.269 0 0 / 0.5)",
    ],
    bd: "token:border",
  },
  workPrev: { fg: "token:foreground", bg: "transparent", bd: "transparent" },
  workNext: { fg: "token:foreground", bg: "transparent", bd: "transparent" },
  workReload: {
    fg: "token:foreground",
    bg: "token:background",
    bd: ["oklch(0.58 0 0)", "oklch(0.62 0 0)", "oklch(0.58 0 0)", "oklch(0.62 0 0)"],
  },
};

// Görünüm alanı/tema lock.ts tarafından ayarlanır; burada yalnız ekran verisi ve hazır beklemesi.
async function openOverview(page: Page) {
  const native = await mockSessionDetail(page, { existing: true, allowEditor: true });
  const at = "2026-11-16T12:00:00Z";
  await page.clock.setFixedTime(new Date(at));
  native.session.starts_at = "2026-11-16T13:00:00Z";
  native.session.ends_at = "2026-11-16T14:00:00Z";
  const activityId = "019ab7b0-0000-7000-8000-000000000790";
  const applicationId = "019ab7b0-0000-7000-8000-000000000791";
  const task = { created_at: at, person_id: null, person_name: null, due_at: null };
  const tasks: ManagementWorkView[] = [
    {
      ...task,
      id: S.session,
      kind: "lesson_attendance",
      title: "Açık ders yoklaması",
      version: native.session.version,
      target: { operation: "session_get_v1", session_id: S.session },
    },
    {
      ...task,
      id: activityId,
      kind: "crm_followup",
      title: "Merkez takip kaydı",
      version: 2,
      person_id: I.self,
      person_name: "Örnek üye",
      due_at: "2026-11-16T13:00:00Z",
      target: {
        operation: "management_state_get_v1",
        selector: {
          operation: "crm_activity_save_v1",
          key: { activity_id: activityId, person_id: I.self },
        },
      },
    },
    {
      ...task,
      id: applicationId,
      kind: "application_review",
      title: "Bekleyen örnek başvuru",
      version: 2,
      target: {
        operation: "management_state_get_v1",
        selector: {
          operation: "public_application_review_v1",
          key: { application_id: applicationId },
        },
      },
    },
  ];
  await page.route("**/functions/v1/backend-v1/management_work_list_v1", (route) => {
    const request = route.request().postDataJSON() as { page: { cursor?: string } };
    const items = request.page.cursor ? [] : tasks;
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items,
          next_cursor: request.page.cursor ? null : "second",
          as_of: at,
          summary: {
            total: 3,
            lesson_request: 0,
            lesson_attendance: 1,
            event_attendance: 0,
            crm_followup: 1,
            application_review: 1,
          },
        },
      },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/overview`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Bugünün programı", exact: true }),
  ).toBeVisible();
  await expect(L.nextCard(page).getByText("Örnek öğrenci")).toBeVisible();
  await expect(page.getByText("Merkez takip kaydı", { exact: true })).toBeVisible();
  await expect(page.getByText("Seçili merkezde 3 yetkili bekleyen iş")).toBeVisible();
}

// Tarayıcıda çalışan betik dizgedir: e2e tsconfig'inde DOM tipi yoktur (bkz. layout.ts).
const PAGE_FACTS_SCRIPT = `(() => {
  const norm = (value) => (value ?? "").replace(/\\s+/g, " ").trim();
  const inner = (element) => norm(element.innerText);
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const wrapper = document.querySelector("main > div > div");
  const timeline = document.querySelector("[role=list][aria-label='Bugünün dersleri']");
  const next = document.querySelector("[role=region][aria-label='Sıradaki ders']");
  const work = all("[data-slot=card]").find((c) => c.querySelector("h2")?.textContent === "Bekleyen işler");
  const pageHeaders = all("main header").filter((element) => element.querySelector("h1"));
  if (pageHeaders.length !== 1) {
    throw new Error(
      "Expected exactly one main header containing an h1; found " + pageHeaders.length,
    );
  }
  const header = pageHeaders[0];
  return {
    counts: {
      h1: all("h1").length,
      pageHeaderActions: all("a,button", header).length,
      timelineRows: timeline ? all(":scope > [role=listitem]", timeline).length : null,
      timelineNowMarkers: timeline ? all("[role=listitem][aria-label^='Şu an']", timeline).length : null,
      timelineLessonRows: timeline
        ? all(":scope > [role=listitem]:not([aria-label^='Şu an'])", timeline).length
        : null,
      nextDlRows: next ? all("dl > dt", next).length : null,
      nextParticipantRows: next ? all("[role=list] > [role=listitem]", next).length : null,
      nextSeeAllLinks: next ? all("a", next).filter((a) => /^Tümünü gör/.test(inner(a))).length : null,
      nextFooterActions: next
        ? all("[data-slot=card-footer] a, [data-slot=card-footer] button", next).length
        : null,
      workRows: work ? all("[role=listitem]", work).length : null,
      workButtons: work ? all("button, a", work).length : null,
      workBadges: work ? all("[data-slot=badge]", work).length : null,
      cards: all("[data-slot=card]").length,
      h2: all("h2").length,
      h3: all("h3").length,
    },
    // sr-only h2 için WebKit innerText boş döner; başlıklar textContent ile okunur.
    headings: all("main h1, main h2, main h3").map((e) => [e.tagName.toLowerCase(), norm(e.textContent)]),
    labels: all("h1,h2,h3,p,dt,dd,time,button,a,[data-slot=badge]", wrapper).map((e) =>
      norm(e.textContent).slice(0, 140),
    ),
    actions: all("a, button", wrapper).map((e) => ({
      tag: e.tagName.toLowerCase(),
      name: e.getAttribute("aria-label") ?? inner(e),
      href: e.getAttribute("href")?.replace(/019a7b00-0000-7000-8000-0*(\\d+)/g, "<id$1>") ?? null,
      disabled: e.disabled ?? false,
    })),
    dl: all("main dl dt").map((dt) => ({ label: inner(dt), value: inner(dt.nextElementSibling) })),
    dateLine: inner(header.querySelector("p")),
    timeline: timeline
      ? all(":scope > [role=listitem]", timeline).map((e) => ({ aria: e.getAttribute("aria-label"), text: inner(e) }))
      : [],
    badges: all("main [data-slot=badge]").map(inner),
    work: work ? all("[role=listitem]", work).map(inner) : [],
    workStatus: work ? inner(work.querySelector("[role=status]")) : null,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
})()`;

lockScreen("genel-bakis", {
  open: openOverview,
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
