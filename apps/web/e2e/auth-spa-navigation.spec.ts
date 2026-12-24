import { activate, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { mockStudio, openStudio } from "./studio-fixture.js";
import { clickWorkspaceLink, mockNative, openWorkspaceNavigation, origin } from "./auth-fixture.js";

test("sidebar navigation preserves the document, panel and cached studio reads", async ({
  page,
}, info) => {
  const reads: Record<string, number> = {};
  const managementReads: Record<string, number> = {};
  const phases: { name: string; durationMs: number; accountReads: number }[] = [];
  let phaseStarted = performance.now();
  let previousAccounts = 0;
  const recordPhase = (name: string) => {
    const accounts = reads.account_get_v1 ?? 0;
    phases.push({
      name,
      durationMs: performance.now() - phaseStarted,
      accountReads: accounts - previousAccounts,
    });
    previousAccounts = accounts;
    phaseStarted = performance.now();
  };
  let documents = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    if (request.url().includes("/functions/v1/backend-v1/")) {
      const operation = new URL(request.url()).pathname.split("/").at(-1)!;
      reads[operation] = (reads[operation] ?? 0) + 1;
      if (operation === "management_state_get_v1" && request.method() === "POST") {
        const { operation: selector } = request.postDataJSON() as { operation: string };
        managementReads[selector] = (managementReads[selector] ?? 0) + 1;
      }
    }
  });
  await mockStudio(page);
  await openStudio(page);
  const expectMobileMenuClosed = async () => {
    if (hasTouchInput(page))
      await expect(page.getByRole("navigation", { name: "Ana menü", exact: true })).toBeHidden();
  };
  await expectMobileMenuClosed();
  recordPhase("login-and-studio");
  const lifetime = await page.evaluate("window.__spaLifetime = performance.timeOrigin");
  const before = { ...reads };
  const beforeManagement = { ...managementReads };
  expect(before.organizations_list_v1).toBe(1);
  expect(before.roles_list_v1).toBeUndefined();
  const initialDocuments = documents;
  const toolbar = await page.locator(".workspace-topbar").elementHandle();
  const expectSameToolbar = async () => {
    expect(
      await toolbar.evaluate(
        (node) => node === node.ownerDocument.querySelector(".workspace-topbar"),
      ),
    ).toBe(true);
  };
  await clickWorkspaceLink(page, "Üyeler");
  await expect(page.getByRole("heading", { name: "Üyeler", exact: true })).toBeVisible();
  await expectSameToolbar();
  await expectMobileMenuClosed();
  recordPhase("members");
  expect(reads.centers_list_v1 ?? 0).toBe(before.centers_list_v1 ?? 0);
  await clickWorkspaceLink(page, "Stüdyo");
  await expect(page.getByRole("button", { name: /Örnek Eğitmen/ })).toBeVisible();
  await expectSameToolbar();
  await expectMobileMenuClosed();
  recordPhase("studio");
  let releaseAuthority!: () => void;
  const authorityGate = new Promise<void>((resolve) => {
    releaseAuthority = resolve;
  });
  const authorityRead = "**/functions/v1/backend-v1/organizations_list_v1";
  await page.route(
    authorityRead,
    async (route) => {
      await authorityGate;
      await route.fallback();
    },
    { times: 1 },
  );
  const verifyingAuthority = page.waitForRequest(authorityRead);
  const back = page.goBack();
  try {
    await verifyingAuthority;
    await expect(page.locator("main").getByRole("progressbar")).toBeVisible();
    await expect(page.locator(".workspace-topbar")).toBeVisible();
    await expectSameToolbar();
  } finally {
    releaseAuthority();
    await back;
  }
  await expect(page.getByRole("heading", { name: "Üyeler", exact: true })).toBeVisible();
  await expectSameToolbar();
  recordPhase("back-to-members");
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Stüdyo", exact: true })).toBeVisible();
  await expectSameToolbar();
  recordPhase("forward-to-studio");
  await info.attach("navigation-read-counts", {
    body: JSON.stringify({
      before,
      after: reads,
      beforeManagement,
      afterManagement: managementReads,
      phases,
      documents: documents - initialDocuments,
    }),
    contentType: "application/json",
  });
  expect(await page.evaluate("window.__spaLifetime")).toBe(lifetime);
  expect(await page.evaluate("performance.timeOrigin")).toBe(lifetime);
  expect(documents).toBe(initialDocuments);
  const { person_merge_preview_v1: mergeReads, ...cachedReads } = managementReads;
  expect(mergeReads).toBe(1);
  expect(cachedReads).toEqual(beforeManagement);
  expect(reads.subscription_get_v1).toBe(1);
  expect(reads.account_get_v1).toBe(before.account_get_v1);
});

test("cold sidebar navigation keeps the panel while code loads and limits waiting to the table", async ({
  page,
}) => {
  await page.clock.install();
  await mockStudio(page);
  await openStudio(page);
  const studioURL = page.url();
  const documentLifetime = await page.evaluate(() => performance.timeOrigin);
  const menu = await openWorkspaceNavigation(page);
  const members = menu.getByRole("link", { name: "Üyeler", exact: true });
  const toolbar = await page.locator(".workspace-topbar").elementHandle();
  const sidebar = hasTouchInput(page) ? undefined : await menu.elementHandle();
  const expectSamePanel = async () => {
    await expect(page.locator(".workspace-topbar")).toBeVisible();
    expect(
      await toolbar.evaluate(
        (node) => node === node.ownerDocument.querySelector(".workspace-topbar"),
      ),
    ).toBe(true);
    if (sidebar) {
      await expect(menu).toBeVisible();
      expect(
        await sidebar.evaluate(
          (node) => node === node.ownerDocument.querySelector('nav[aria-label="Ana menü"]'),
        ),
      ).toBe(true);
    } else {
      await expect(menu).toBeHidden();
    }
  };

  let releaseCode!: () => void;
  const routeCodeGate = new Promise<void>((resolve) => {
    releaseCode = resolve;
  });
  let releaseTable!: () => void;
  const tableGate = new Promise<void>((resolve) => {
    releaseTable = resolve;
  });
  const isMembersSourceComponent = (url: URL) =>
    url.pathname.endsWith("/o.$orgId.c.$centerId.people.tsx") &&
    url.searchParams.get("tsr-split") === "component";
  const isPackagedMembersRoute = (url: URL) =>
    /\/assets\/o\._orgId\.c\._centerId\.people-[\w-]+\.js$/.test(url.pathname);
  let componentRequested = false;
  await page.route(
    (url) => isMembersSourceComponent(url) || isPackagedMembersRoute(url),
    async (route) => {
      const asset = isPackagedMembersRoute(new URL(route.request().url()))
        ? await route.fetch()
        : undefined;
      // A production build gives the page and its error boundary the same filename prefix.
      if (!asset || /\bexport\s*\{[^}]*\bas\s+component\b/.test(await asset.text())) {
        componentRequested = true;
        await routeCodeGate;
      }
      if (asset) await route.fulfill({ response: asset });
      else await route.fallback();
    },
  );
  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    await tableGate;
    await route.fallback();
  });
  const speculativeReads: string[] = [];
  let activated = false;
  let documents = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    const { pathname } = new URL(request.url());
    if (!activated && (pathname.startsWith("/auth/v1/") || pathname.startsWith("/functions/v1/")))
      speculativeReads.push(pathname);
  });

  try {
    if (!hasTouchInput(page)) {
      await members.hover();
      await expect.poll(() => componentRequested).toBe(true);
      await expect(page).toHaveURL(studioURL);
      expect(speculativeReads).toEqual([]);
    }
    activated = true;
    await activate(members);
    await expect.poll(() => componentRequested).toBe(true);
    // Keep the module unresolved past the router's pending threshold.
    await page.clock.runFor(1_200);
    const previousHeading = page.locator("main h1").filter({ hasText: /^Stüdyo$/ });
    await expect(previousHeading).toBeVisible();
    expect(await previousHeading.evaluate((node) => !!node.closest("[inert]"))).toBe(true);
    await expectSamePanel();

    releaseCode();
    await expect(page.getByRole("heading", { name: "Üyeler", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Üye ara", exact: true })).toBeVisible();
    await expect(
      page
        .getByRole("grid", { name: "Üyeler", exact: true })
        .getByRole("progressbar", { name: "Üyeler yükleniyor…", exact: true }),
    ).toBeVisible();
    await expectSamePanel();

    releaseTable();
    await expect(page.getByRole("row", { name: /Örnek Eğitmen/ })).toBeVisible();
    expect(documents).toBe(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentLifetime);
  } finally {
    releaseCode();
    releaseTable();
  }
});

test("auth links use SPA history while modified clicks retain native new-tab navigation", async ({
  page,
  context,
}) => {
  await mockNative(page);
  await page.goto(`${origin}/login`);
  const lifetime = await page.evaluate("window.__spaLifetime = performance.timeOrigin");
  const forgot = page.getByRole("link", { name: "Parolamı unuttum", exact: true });
  if (!hasTouchInput(page)) {
    const popupPromise = context.waitForEvent("page");
    await forgot.click({ modifiers: ["ControlOrMeta"] });
    const popup = await popupPromise;
    await popup.waitForURL(`${origin}/forgot-password`);
    await popup.close();
  }
  await activate(forgot);
  await expect(
    page.getByRole("heading", { name: "Parolanı mı unuttun?", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Hesabına giriş yap", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate("window.__spaLifetime")).toBe(lifetime);
  expect(await page.evaluate("performance.timeOrigin")).toBe(lifetime);
});
