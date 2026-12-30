import common from "../src/locales/tr/common.json" with { type: "json" };
import { scanAccessibility } from "./accessibility.js";
import { clickWorkspaceLink, openWorkspaceNavigation, origin } from "./auth-fixture.js";
import { activate } from "./device-input.js";
import { backendReads } from "./opening-reads.js";
import { mockSettingsCompletion } from "./settings-native-fixture.js";
import { mockStudio, openStudio, selfScope, studioIds as I } from "./studio-fixture.js";
import { expect, test } from "./test.js";

const base = `${origin}/o/${I.org}/c/${I.center}`;
const pages = common.settings.pages;

test("Organization and center settings open on their own pages and save only their own scope", async ({
  page,
}) => {
  const f = await mockSettingsCompletion(page, { billingOwner: true });
  const heading = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
  await clickWorkspaceLink(page, common.workspace.links.organization);
  await expect(heading(pages.organization.title)).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    // The group is the last one in a menu taller than the window.
    await page.reload();
    await expect(heading(pages.organization.title)).toBeVisible();
    await expect(
      page.getByRole("link", { name: common.workspace.links.organization, exact: true }),
    ).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByRole("tab")).toHaveText([
    "Genel",
    "Rezervasyon",
    "Politikalar",
    "Bildirimler",
    "Şablonlar",
    "Yayın",
    pages.organization.lifecycle,
    "Geçmiş",
  ]);
  await expect(page.getByRole("textbox", { name: "Şube", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Marka", exact: true })).toBeVisible();

  await clickWorkspaceLink(page, common.workspace.links.centerSettings);
  await expect(heading(pages.center.title)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Marka", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Stüdyo adı", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Disiplin ekle", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Disiplinler", exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Adres", exact: true }).fill("Merkez adresi");
  await activate(page.getByRole("button", { name: common.settings.save, exact: true }));
  const review = page.getByRole("dialog");
  await activate(review.getByRole("checkbox"), "Space");
  await activate(
    review.getByRole("button", { name: "Onaylanan değişiklikleri uygula", exact: true }),
  );
  await expect.poll(() => f.writes.length).toBe(1);
  expect(f.writes[0]!.r).toMatchObject({ scope: "center", center_id: I.center });
});

test("Center settings say which values come from the organization", async ({ page }) => {
  const f = await mockSettingsCompletion(page, { startUrl: null });
  Object.assign(f.state.values.center, {
    lesson_reminders_enabled: true,
    lesson_reminder_hours: 24,
    package_reminders_enabled: false,
    package_reminder_days: 7,
  });
  f.state.overridden = ["package_reminders_enabled"];
  f.state.durationSource = { kind: "organization_copy", organization_version: 1 };
  const { fields, valueSource } = common.settings;
  const duration = page.getByRole("spinbutton", { name: fields["ay-program-sure"], exact: true });
  const reminder = (key: "ay-h-ders" | "ay-h-paket") =>
    page.getByRole("switch", { name: fields[key], exact: true });

  await page.goto(`${base}/center-settings`);
  await expect(duration).toHaveAccessibleDescription(new RegExp(valueSource.organizationCopy));
  await page.goto(`${base}/center-settings?section=bildirim`);
  await expect(reminder("ay-h-ders")).toHaveAccessibleDescription(valueSource.organization);
  await expect(reminder("ay-h-paket")).toHaveAccessibleDescription(
    `${fields["ay-h-paket"]}: ${valueSource.center} ${fields["ay-h-paket-n"]}: ${valueSource.organization}`,
  );

  await page.goto(`${base}/organization`);
  await expect(duration).toBeVisible();
  await expect(page.getByText(valueSource.organizationCopy)).toHaveCount(0);

  // An unsaved value has no saved source yet.
  await page.goto(`${base}/center-settings`);
  await expect(page.getByText(valueSource.organizationCopy)).toBeVisible();
  await duration.fill("75");
  await expect(duration).not.toHaveAccessibleDescription(new RegExp(valueSource.organizationCopy));
});

test("Plan and team pages read only what they show", async ({ page }) => {
  await mockSettingsCompletion(page, { billingOwner: true, startUrl: null });
  const reads: string[] = [];
  page.on("request", (request) => {
    reads.push(...backendReads(request).map(({ operation }) => operation));
  });
  await page.goto(`${base}/plan`);
  await expect(
    page.getByText(common.settings.cards["plan-0"].title, { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await clickWorkspaceLink(page, common.workspace.links.team);
  await expect(
    page.getByRole("heading", { level: 1, name: pages.team.title, exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Sentetik yönetici", { exact: true })).toBeVisible();
  for (const unused of ["settings_history_get_v1", "policies_get_v1", "disciplines_list_v1"])
    expect(reads).not.toContain(unused);
});

test("The new settings pages fit a phone and stay accessible", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSettingsCompletion(page, { billingOwner: true, startUrl: `${base}/organization` });
  for (const key of ["organization", "plan", "team", "center"] as const) {
    if (key !== "organization")
      await clickWorkspaceLink(
        page,
        common.workspace.links[key === "center" ? "centerSettings" : key],
      );
    await expect(
      page.getByRole("heading", { level: 1, name: pages[key].title, exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      key,
    ).toBe(true);
    expect((await scanAccessibility(page, `settings-page-${key}`)).violations).toEqual([]);
  }
});

test("Each role sees only the settings it can change", async ({ page }) => {
  const state = await mockStudio(page);
  state.self = selfScope("center_manager");
  await openStudio(page);
  await openWorkspaceNavigation(page);
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  await expect(link(common.workspace.links.centerSettings)).toBeVisible();
  await expect(link(common.workspace.links.team)).toBeVisible();
  await expect(link(common.workspace.links.organization)).toHaveCount(0);
  await expect(link(common.workspace.links.plan)).toHaveCount(0);

  // Without an organization role the rooms page lists only what this center has opened.
  const organizationReads: unknown[] = [];
  page.on("request", (request) => {
    organizationReads.push(
      ...backendReads(request).filter(
        (read) =>
          read.operation === "disciplines_list_v1" &&
          !(read.request as { center_id?: string }).center_id,
      ),
    );
  });
  await clickWorkspaceLink(page, common.workspace.links.rooms);
  const disciplines = page.getByRole("grid", { name: "Disiplinler", exact: true });
  await expect(disciplines.getByRole("button")).toHaveCount(1);
  await expect(
    page.getByRole("link", { name: common.studio.centerDisciplines.organizationLink }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ders türü ekle", exact: true })).toBeEnabled();
  expect(organizationReads).toEqual([]);

  await page.goto(`${base}/organization`);
  await expect(page.getByText(common.settings.disciplineStatus.unavailable)).toBeVisible();
});

test("An owner without a center role keeps organization, plan and team", async ({ page }) => {
  await mockSettingsCompletion(page, {
    billingOwner: true,
    ownerWithoutCenterManagement: true,
  });
  await openWorkspaceNavigation(page);
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  await expect(link(common.workspace.links.organization)).toBeVisible();
  await expect(link(common.workspace.links.plan)).toBeVisible();
  await expect(link(common.workspace.links.team)).toBeVisible();
  await expect(link(common.workspace.links.centerSettings)).toHaveCount(0);
});

test("Old settings addresses open the page that now owns their section", async ({ page }) => {
  await mockSettingsCompletion(page, { startUrl: null });
  for (const [old, next] of [
    ["settings", "center-settings"],
    ["settings?section=yayin", "center-settings?section=yayin"],
    ["settings?section=salonlar", "rooms"],
    ["settings?section=ekip", "team"],
    ["settings?section=plan", "plan"],
    ["settings?section=organizasyon", "organization?section=organizasyon"],
  ] as const) {
    await page.goto(`${base}/${old}`);
    await expect(page, old).toHaveURL(
      new RegExp(`/${next.replace("?", "\\?")}(\\?section=\\w+)?$`),
    );
  }
});

test("An old settings address opens the organization's page without a center role", async ({
  page,
}) => {
  await mockSettingsCompletion(page, {
    billingOwner: true,
    ownerWithoutCenterManagement: true,
    startUrl: `${base}/settings?section=politika`,
  });
  await expect(page).toHaveURL(`${base}/organization?section=politika`);
  await expect(page.getByRole("tab", { name: "Politikalar", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("A center policy still offers the disciplines", async ({ page }) => {
  await mockSettingsCompletion(page, { startUrl: null });
  await page.route("**/functions/v1/backend-v1/policies_get_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: [
          {
            key: "negative_valuation",
            scope: { kind: "center", center_id: I.center },
            value: {
              kind: "valuation",
              discipline_id: I.discipline,
              format: "group",
              amount_minor: "10000",
              currency: "TRY",
            },
            effective_at: "2026-11-16T12:00:00Z",
            mandatory: false,
            version: 1,
          },
        ],
      },
    }),
  );
  await page.goto(`${base}/center-settings?section=politika`);
  await activate(page.getByRole("button", { name: "Düzenle", exact: true }));
  const discipline = page.getByRole("dialog").getByRole("combobox", { name: "Disiplin" });
  await expect(discipline.getByRole("option", { name: "Tango", exact: true })).toHaveCount(1);
});
