import { activate, closeWithDevice, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import {
  closeWorkspaceNavigation,
  openWorkspaceNavigation,
  openWorkspaceSearch,
  restoreAuthState,
  mockNative,
  origin,
} from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { assertLayoutFit, readLayoutFit } from "./layout.js";
import { mockStudio, openStudio, selfScope } from "./studio-fixture.js";
import type { SuccessOrganizationsList, SuccessCentersList } from "@ftksaas/api-contracts";
const org = "019a7b00-0000-7000-8000-000000000003",
  center = "019a7b00-0000-7000-8000-000000000004",
  person = "019a7b00-0000-7000-8000-000000000005";

// These members are read in the browser. The E2E runner compiles with Node libraries.
type HitTarget = {
  closest(selectors: string): HitTarget | null;
};

type WorkspacePopover = {
  getAnimations(): readonly { pending: boolean; playState: string }[];
  contains(target: HitTarget): boolean;
  ownerDocument: {
    documentElement: { clientWidth: number; clientHeight: number };
    elementFromPoint(x: number, y: number): HitTarget | null;
  };
};

const shellViewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 400, height: 844 },
  { width: 320, height: 844 },
];

test("command palette reaches appearance, switches the saved theme and signs out", async ({
  page,
}) => {
  const { native } = await mockStudio(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openStudio(page);
  const input = page.getByPlaceholder("Sayfa adı ara…");
  await openWorkspaceSearch(page);
  await input.fill("Temayı değiştir");
  await activate(page.getByRole("menuitem", { name: "Temayı değiştir", exact: true }));
  await expect(page).toHaveURL(`${origin}/account?org=${org}&center=${center}#account-appearance`);
  const appearance = page.locator("#account-appearance");
  await expect(appearance.getByRole("radiogroup", { name: "Tema", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Temayı değiştir", exact: true })).toBeEnabled();
  await openWorkspaceSearch(page);
  await input.fill("Temayı değiştir");
  await activate(page.getByRole("menuitem", { name: "Temayı değiştir", exact: true }));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(native.settingsPatches).toEqual([{ theme: "dark" }]);
  await openWorkspaceSearch(page);
  await input.fill("Çıkış yap");
  await activate(page.getByRole("menuitem", { name: "Çıkış yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/login`);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
});
async function openReadyWorkspace(page: Page, colorScheme: "light" | "dark") {
  await mockNative(page);
  await page.setViewportSize(shellViewports[0]!);
  await page.emulateMedia({ colorScheme });
  await page.route("**/functions/v1/backend-v1/organizations_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          items: [
            {
              id: org,
              name: "Fixture Studio",
              state: "active",
              access_mode: "normal",
              version: 1,
              self_context: { person_id: person, subscriber_number: null, centers: [] },
              ...selfScope("owner", undefined, [center]),
            },
          ],
          next_cursor: null,
          as_of: "2026-11-14T06:00:00Z",
        },
        trace_id: org,
      } satisfies SuccessOrganizationsList,
    }),
  );
  await page.route("**/functions/v1/backend-v1/centers_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          items: [
            {
              id: center,
              name: "Fixture Center",
              timezone: "Europe/Istanbul",
              state: "active",
              accessible: true,
              version: 1,
            },
          ],
          next_cursor: null,
          as_of: "2026-11-14T06:00:00Z",
        },
        trace_id: org,
      } satisfies SuccessCentersList,
    }),
  );
  await page.goto(`${origin}/login`);
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/o/${org}/c/${center}/overview`);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await expect(page.getByRole("button", { name: /Fixture Studio Fixture Center/ })).toContainText(
    "Fixture Studio",
  );
  await expect(page.getByRole("button", { name: /Fixture Account Stüdyo sahibi/ })).toContainText(
    "Stüdyo sahibi",
  );
  await expect(page.locator("main")).toHaveCount(1);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`ready workspace sidebar and responsive layout ${colorScheme}`, async ({ page }) => {
    await openReadyWorkspace(page, colorScheme);
    const rail = page.locator('[data-slot="sidebar-rail"]');
    await expect(rail).toBeVisible();
    expect((await rail.boundingBox())?.width).toBeGreaterThanOrEqual(24);
    await activate(rail);
    await expect(page.locator('[data-slot="sidebar"][data-state="collapsed"]')).toBeVisible();
    // The rail moves with the sidebar width when the collapsed state is applied.
    await expect
      .poll(() =>
        page.evaluate(`new Promise(resolve => requestAnimationFrame(() => {
          const sidebar = document.querySelector('[data-slot="sidebar"]');
          resolve(sidebar?.getAnimations({ subtree: true }).filter(animation =>
            ["width", "left", "right"].includes(animation.transitionProperty) &&
            (animation.playState === "running" || animation.pending)
          ).length ?? 0);
        }))`),
      )
      .toBe(0);
    await activate(rail);
    await expect(page.locator('[data-slot="sidebar"][data-state="expanded"]')).toBeVisible();
    for (const viewport of shellViewports) {
      await page.setViewportSize(viewport);
      expect(
        (await scanAccessibility(page, `workspace-${viewport.width}-${colorScheme}`)).violations,
      ).toEqual([]);
      assertLayoutFit(await readLayoutFit(page));
      await page.screenshot({ path: `.tmp/v67-shell-app-${viewport.width}-${colorScheme}.png` });
    }
  });
  test(`ready workspace sidebar and mobile navigation ${colorScheme}`, async ({ page }) => {
    await openReadyWorkspace(page, colorScheme);
    await page.setViewportSize({ width: 390, height: 844 });
    const toggle = page.getByRole("button", { name: "Menüyü aç veya kapat", exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await activate(toggle, "Enter");
    const dialog = page.getByRole("dialog", { name: "Ana menü", exact: true });
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole("button", { name: "Menüyü kapat", exact: true });
    await expect(close).toBeFocused();
    if (!hasTouchInput(page)) {
      await expect(close).toHaveCSS("box-shadow", /^(?!none$).+/);
    }
    expect((await scanAccessibility(page, "workspace-mobile-drawer")).violations).toEqual([]);
    await closeWithDevice(close);
    await expect(dialog).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await activate(toggle);
    const studioPicker = dialog.getByRole("button", { name: /Fixture Studio Fixture Center/ });
    const studioMenu = page.getByRole("menu", { name: /Fixture Studio Fixture Center/ });
    await activate(studioPicker);
    await expect(studioMenu).toBeVisible();
    if (hasTouchInput(page)) {
      // Wait for the popover to settle before hit-testing the document outside it.
      const popover = page.locator('[data-slot="dropdown-menu-content"]');
      await expect
        .poll(() =>
          popover.evaluate((element: WorkspacePopover) =>
            element
              .getAnimations()
              .some((animation) => animation.pending || animation.playState === "running"),
          ),
        )
        .toBe(false);
      const outside = await popover.evaluate((element: WorkspacePopover) => {
        const { ownerDocument } = element;
        const { clientWidth, clientHeight } = ownerDocument.documentElement;
        return [0.85, 0.15]
          .flatMap((x) =>
            [0.5, 0.75, 0.25].map((y) => ({ x: clientWidth * x, y: clientHeight * y })),
          )
          .find(({ x, y }) => {
            const hit = ownerDocument.elementFromPoint(x, y);
            return hit && !element.contains(hit) && !hit.closest("button, a, input, [inert]");
          });
      });
      expect(outside).toBeDefined();
      await page.touchscreen.tap(outside!.x, outside!.y);
    } else {
      await closeWithDevice(studioPicker);
    }
    await expect(studioMenu).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0);
    await expect(studioPicker).toBeFocused();
    await closeWithDevice(close);
    await expect(dialog).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });
  test(`ready workspace account reflow ${colorScheme}`, async ({ page }) => {
    await openReadyWorkspace(page, colorScheme);
    await page.setViewportSize({ width: 640, height: 1000 });
    await page.addStyleTag({
      content:
        "html{zoom:2} *{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-bottom:2em!important}",
    });
    expect(await page.evaluate("document.documentElement.scrollWidth>innerWidth")).toBe(false);
    expect((await scanAccessibility(page, "workspace-account-reflow")).violations).toEqual([]);
  });
}

test("Starter self management opens the native owner navigation and removes it after scope revocation", async ({
  page,
}) => {
  await mockStudio(page);
  let scope: { owner: boolean; org_manager: boolean; managed_center_ids: string[] } | null = {
    owner: true,
    org_manager: false,
    managed_center_ids: [center],
  };
  await page.route("**/functions/v1/backend-v1/organizations_list_v1", (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      include_self_management_scope: true,
      include_self_center_permissions: true,
    });
    return route.fulfill({
      json: {
        ok: true,
        data: {
          items: [
            {
              id: org,
              name: "Fixture Studio",
              state: "active",
              access_mode: "normal",
              version: 1,
              self_context: { person_id: person, subscriber_number: null, centers: [] },
              self_management_scope: scope,
            },
          ],
          next_cursor: null,
          as_of: "2026-11-18T06:00:00Z",
        },
        trace_id: org,
      } satisfies SuccessOrganizationsList,
    });
  });
  await page.route("**/functions/v1/backend-v1/subscription_get_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          state: "active",
          plan: "starter",
          period_start: null,
          period_end: null,
          grace_until: null,
          cancel_at_period_end: false,
          pending_change: null,
          limits: { entries: [] },
          usage: { entries: [] },
        },
        trace_id: org,
      },
    }),
  );
  await page.goto(`${origin}/login`);
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/o/${org}/c/${center}/overview`);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await openWorkspaceNavigation(page);
  const studio = page.locator("nav a[href$='/studio']");
  await expect(studio).toBeVisible();
  await expect(page.getByRole("button", { name: /Stüdyo sahibi/ })).toBeVisible();
  await expect(
    page.locator("nav a[href$='/events'], nav a[href$='/earnings'], nav a[href$='/automation']"),
  ).toHaveCount(0);
  for (const path of ["leads", "finance", "reports"]) {
    await expect(page.locator(`nav a[href$='/${path}']`)).toBeVisible();
  }
  await closeWorkspaceNavigation(page);
  await openWorkspaceSearch(page);
  const palette = page.getByRole("dialog", { name: "Sayfalarda ara", exact: true });
  await palette.getByPlaceholder("Sayfa adı ara…").fill("Otomasyon");
  await expect(palette.getByRole("menuitem", { name: "Otomasyon", exact: true })).toHaveCount(0);
  await closeWithDevice(palette.getByRole("button", { name: "Kapat", exact: true }));
  scope = null;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  await openWorkspaceNavigation(page);
  await expect(studio).toHaveCount(0);
  await closeWorkspaceNavigation(page);
  await openWorkspaceSearch(page);
  await palette.getByPlaceholder("Sayfa adı ara…").fill("Politikalar");
  await expect(palette.getByText("Eşleşen sayfa yok.", { exact: true })).toBeVisible();
  await expect(palette.getByRole("menuitem", { name: "Politikalar", exact: true })).toHaveCount(0);
  await palette.getByPlaceholder("Sayfa adı ara…").clear();
  await closeWithDevice(palette.getByRole("button", { name: "Kapat", exact: true }));
  await expect(palette).toBeHidden();
});

test("workspace entry offers authorized studios and keeps the selected center on the next screen", async ({
  page,
}) => {
  await mockNative(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const closedOrg = "019a7b00-0000-7000-8000-000000000015";
  const otherCenter = "019a7b00-0000-7000-8000-000000000016";
  const unreadableCenter = "019a7b00-0000-7000-8000-000000000017";
  const orgReads: string[] = [];
  const inboxReads: unknown[] = [];
  const listed = { version: 1, state: "active" as const };
  const pagination = { next_cursor: null, as_of: "2026-11-14T06:00:00Z" };
  await page.route("**/functions/v1/backend-v1/organizations_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        trace_id: org,
        data: {
          ...pagination,
          items: [
            {
              ...listed,
              id: org,
              name: "Açık stüdyo",
              access_mode: "normal",
              self_context: { person_id: person, subscriber_number: null, centers: [] },
              ...selfScope("owner", undefined, [center, otherCenter]),
            },
            { ...listed, id: closedOrg, name: "Askıdaki stüdyo", access_mode: "closed" },
          ],
        },
      } satisfies SuccessOrganizationsList,
    }),
  );
  await page.route("**/functions/v1/backend-v1/centers_list_v1", (route) => {
    const request = route.request().postDataJSON() as { org_id: string };
    orgReads.push(request.org_id);
    return route.fulfill({
      json: {
        ok: true,
        trace_id: org,
        data: {
          ...pagination,
          items: [
            { id: center, name: "İlk merkez", accessible: true },
            { id: otherCenter, name: "Seçilen merkez", accessible: true },
            { id: unreadableCenter, name: "Yetkisiz merkez", accessible: false },
          ].map((item) => ({ ...listed, timezone: "Europe/Istanbul", ...item })),
        },
      } satisfies SuccessCentersList,
    });
  });
  await page.route("**/functions/v1/backend-v1/notifications_list_v1", (route) => {
    inboxReads.push(route.request().postDataJSON());
    return route.fulfill({
      json: { ok: true, trace_id: org, data: { ...pagination, items: [] } },
    });
  });
  await page.goto(`${origin}/login`);
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  const studioHeading = page.getByRole("heading", { name: "Hangi stüdyoyla devam edeceksin?" });
  await expect(studioHeading).toBeFocused();
  await expect(page).toHaveURL(`${origin}/account/workspace`);
  await expect(page.getByRole("radio", { name: /Askıdaki stüdyo/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Devam et", exact: true })).toBeDisabled();
  const studio = page.getByRole("radio", { name: "Açık stüdyo", exact: true });
  await activate(studio, "Space");
  await expect(studio).toBeChecked();
  await activate(page.getByRole("button", { name: "Devam et", exact: true }));
  await expect(page.getByRole("heading", { name: "Çalışacağın merkezi seç" })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Yetkisiz merkez" })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Stüdyo seçimine dön" }));
  await expect(studioHeading).toBeFocused();
  await expect(studio).toBeChecked();
  await activate(page.getByRole("button", { name: "Devam et", exact: true }));
  const selected = page.getByRole("radio", { name: "Seçilen merkez", exact: true });
  await activate(selected, "Space");
  expect((await scanAccessibility(page, "workspace-entry-center")).violations).toEqual([]);
  assertLayoutFit(await readLayoutFit(page));
  await activate(page.getByRole("button", { name: "Merkezi aç" }), "Enter");
  await expect(page).toHaveURL(`${origin}/o/${org}/c/${otherCenter}/overview`);
  await page.goto(`${origin}/account?org=${org}&center=${otherCenter}&personal=true`);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeFocused();
  await activate(page.getByRole("button", { name: "Menüyü aç veya kapat" }));
  await expect(page.getByRole("button", { name: /Açık stüdyo Seçilen merkez/ })).toBeVisible();
  const links = await page
    .locator("a")
    .evaluateAll((items) => items.map((item) => item.getAttribute("href")));
  expect(links.some((href) => href?.startsWith(`/o/${org}/c/${otherCenter}/`))).toBe(true);
  expect(orgReads).toContain(org);
  expect(orgReads).not.toContain(closedOrg);

  const inboxHref = `/inbox?org=${org}&center=${otherCenter}`;
  const sidebarInbox = page
    .getByRole("navigation", { name: "Ana menü" })
    .getByRole("link", { name: "Gelen kutusu", exact: true });
  await page.evaluate("document.documentElement.dataset.inboxNavigationProbe='management'");
  await activate(sidebarInbox, "Enter");
  await expect(page).toHaveURL(`${origin}${inboxHref}`);
  await expect(page.getByRole("searchbox", { name: "İletilerde ara" })).toBeEnabled();
  await expect(page.locator("html")).toHaveAttribute("data-inbox-navigation-probe", "management");
  await expect
    .poll(() => inboxReads)
    .toContainEqual(expect.objectContaining({ org_id: org, center_id: otherCenter }));
  await expect(page.getByRole("link", { name: "Bildirimler", exact: true })).toHaveAttribute(
    "href",
    inboxHref,
  );
  await page.reload();
  await expect(page.getByRole("searchbox", { name: "İletilerde ara" })).toBeEnabled();
  await activate(page.getByRole("button", { name: "Menüyü aç veya kapat" }));
  await expect(page.getByRole("button", { name: /Açık stüdyo Seçilen merkez/ })).toBeVisible();
  await expect(sidebarInbox).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Ders programı", exact: true })).toHaveAttribute(
    "href",
    `/o/${org}/c/${otherCenter}/schedule`,
  );

  const accountHref = `/account?org=${org}&center=${otherCenter}`;
  await activate(page.locator('[data-slot="sidebar-footer"]').getByRole("button"));
  await activate(page.getByRole("menuitem", { name: "Hesabım", exact: true }));
  await expect(page).toHaveURL(`${origin}${accountHref}`);
  await expect(page.getByRole("tab", { name: "Profil", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Çalışacağın merkezi seç" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("tab", { name: "Profil", exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Menüyü aç veya kapat" }));
  await expect(page.getByRole("button", { name: /Açık stüdyo Seçilen merkez/ })).toBeVisible();

  const scopedReports = page.getByRole("tab", { name: "Özet", exact: true });
  await activate(page.getByRole("link", { name: "Raporlar", exact: true }), "Enter");
  await expect(page).toHaveURL(`${origin}/reports`);
  await expect(scopedReports).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`${origin}${accountHref}`);
  await expect(page.getByRole("tab", { name: "Profil", exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(`${origin}/reports`);
  await expect(scopedReports).toBeVisible();
  await page.reload({ waitUntil: "commit" });
  await expect(page).toHaveURL(`${origin}/reports`);
  await expect(scopedReports).toBeVisible();
  await activate(page.getByRole("button", { name: "Menüyü aç veya kapat" }));
  await expect(page.getByRole("button", { name: /Açık stüdyo Seçilen merkez/ })).toBeVisible();
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  await page.goto("/reports");
  await expect(
    page.getByText("Devam etmek için organizasyon ve merkez seç.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Özet", exact: true })).toHaveCount(0);
});

test("workspace entry rereads a selected center and rejects a removed studio address", async ({
  page,
}) => {
  await mockNative(page);
  const removedStudio = "019a7b00-0000-7000-8000-000000000015";
  const secondCenter = "019a7b00-0000-7000-8000-000000000016";
  const pagination = { next_cursor: null, as_of: "2026-11-14T06:00:00Z" };
  const active = { version: 1, state: "active" as const };
  let secondCenterAccessible = true;
  const centerReads: string[] = [];
  await page.route("**/functions/v1/backend-v1/organizations_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        trace_id: org,
        data: {
          ...pagination,
          items: [{ ...active, id: org, name: "Açık stüdyo", access_mode: "normal" }],
        },
      } satisfies SuccessOrganizationsList,
    }),
  );
  await page.route("**/functions/v1/backend-v1/centers_list_v1", (route) => {
    const request = route.request().postDataJSON() as { org_id: string };
    centerReads.push(request.org_id);
    return route.fulfill({
      json: {
        ok: true,
        trace_id: org,
        data: {
          ...pagination,
          items: [
            { id: center, name: "Açık merkez", accessible: true },
            { id: secondCenter, name: "Kaldırılacak merkez", accessible: secondCenterAccessible },
          ].map((item) => ({ ...active, timezone: "Europe/Istanbul", ...item })),
        },
      } satisfies SuccessCentersList,
    });
  });
  await page.goto("/login");
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/account/workspace?org=${org}`);
  const selected = page.getByRole("radio", { name: "Kaldırılacak merkez", exact: true });
  await activate(selected, "Space");
  await expect(selected).toBeChecked();
  secondCenterAccessible = false;
  const open = page.getByRole("button", { name: "Merkezi aç", exact: true });
  await activate(open, "Enter");
  await expect(selected).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Açık merkez", exact: true })).toBeVisible();
  await expect(open).toBeDisabled();
  await expect(page).toHaveURL(`${origin}/account/workspace?org=${org}`);
  await page.goto(`/account?org=${removedStudio}&center=${secondCenter}`);
  await expect(page.getByRole("heading", { name: "Erişimin yok", exact: true })).toBeFocused();
  // The opening asks for the addressed centers together with the account; without that
  // organization in the actor's own list the answer is never used.
  expect(centerReads.filter((id) => id === removedStudio)).toHaveLength(1);
  for (const name of ["Açık merkez", "Kaldırılacak merkez"])
    await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await activate(page.getByRole("link", { name: "Girişe dön", exact: true }));
  await expect(page).toHaveURL(`${origin}/login`);
});

for (const { role, centers, destination } of [
  { role: "owner", centers: [center], destination: `/o/${org}/c/${center}/overview` },
  {
    role: "instructor",
    centers: [center],
    destination: `/instructor/today?org=${org}&center=${center}`,
  },
  {
    role: "student",
    centers: [center],
    destination: `/member/classes?org=${org}&center=${center}`,
  },
] as const)
  test(`opening the app as ${role} with ${centers.length} centers leads to ${destination.split("?")[0]?.split("/").at(-1)}`, async ({
    page,
  }) => {
    await mockStudio(page);
    const pagination = { next_cursor: null, as_of: "2026-11-14T06:00:00Z" };
    if (role === "student") {
      await page.route("**/functions/v1/backend-v1/calendar_get_v1", async (route) => {
        expect(route.request().postDataJSON()).toMatchObject({
          org_id: org,
          center_id: center,
          member_discovery: true,
        });
        await route.fulfill({
          json: { ok: true, trace_id: org, data: { ...pagination, items: [] } },
        });
      });
    }
    await page.route("**/functions/v1/backend-v1/organizations_list_v1", (route) =>
      route.fulfill({
        json: {
          ok: true,
          trace_id: org,
          data: {
            ...pagination,
            items: [
              {
                id: org,
                name: "Fixture Studio",
                state: "active",
                access_mode: "normal",
                version: 1,
                self_context: {
                  person_id: person,
                  subscriber_number: null,
                  centers: [
                    {
                      center_id: center,
                      instructor: role === "instructor",
                      student: role === "student",
                      assistant: false,
                    },
                  ],
                },
                ...(role === "owner" ? selfScope("owner", undefined, [...centers]) : {}),
              },
            ],
          },
        } satisfies SuccessOrganizationsList,
      }),
    );
    await page.route("**/functions/v1/backend-v1/centers_list_v1", (route) =>
      route.fulfill({
        json: {
          ok: true,
          trace_id: org,
          data: {
            ...pagination,
            items: centers.map((id) => ({
              id,
              name: "Fixture Center",
              timezone: "Europe/Istanbul",
              state: "active" as const,
              accessible: true,
              version: 1,
            })),
          },
        } satisfies SuccessCentersList,
      }),
    );
    await restoreAuthState(page);
    const visited: string[] = [];
    page.on("framenavigated", (frame) => visited.push(new URL(frame.url()).pathname));
    await page.goto(`${origin}/`);
    await expect(page).toHaveURL(`${origin}${destination}`);
    await expect(page.locator("main")).toBeVisible();
    expect(visited).not.toContain("/account");
  });
