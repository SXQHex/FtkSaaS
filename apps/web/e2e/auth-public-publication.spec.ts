import { activate, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { origin } from "./auth-fixture.js";
import { mockPublicCalendar, publicCalendarId, publicForm } from "./public-calendar-fixture.js";
const closed = "Bu sayfa şu an yayında değil";
test("unavailable route reads only anonymous source and retains center scope across refresh", async ({
  page,
}) => {
  const f = await mockPublicCalendar(page);
  f.packet.items = [];
  f.packet.next_cursor = null;
  f.packet.publication_state = "unavailable";
  f.packet.organization_profile = {
    name: "Sentetik kapalı yayın profili",
    description: "Sentetik yayın dışı açıklama",
    contact: { phone: "+90 212 000 00 01", email: null },
  };
  await page.goto(`/public/test-studio/unavailable?center_id=${publicCalendarId}`);
  await expect(page.getByRole("heading", { name: closed, exact: true })).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByText("Sentetik kapalı yayın profili", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Sentetik yayın dışı açıklama", { exact: true })).toHaveCount(0);
  await expect(page.getByText("+90 212 000 00 01", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "FtkSaaS", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Program", exact: true })).toHaveCount(1);
  await expect(
    page.getByText("Ders programı ve başvuru formu şu anda kapalı.", { exact: false }),
  ).toBeVisible();
  expect(f.calls[0]).toMatchObject({
    slug: "test-studio",
    center_id: publicCalendarId,
    mode: "context",
    page: {},
  });
  expect(f.calls[0]).not.toHaveProperty("include_disciplines");
  expect(f.calls[0]).not.toHaveProperty("interval");
  await expect(
    page
      .getByRole("navigation", { name: "Sayfa menüsü", exact: true })
      .getByRole("link", { name: "Program", exact: true }),
  ).toHaveAttribute("href", `/public/test-studio/calendar?center_id=${publicCalendarId}`);
  await page.reload();
  await expect(page.getByRole("heading", { name: closed, exact: true })).toBeVisible();
  expect(f.calls).toHaveLength(2);
  const applyHref = `/public/test-studio/apply?center_id=${publicCalendarId}`;
  const menu = page.getByRole("navigation", { name: "Sayfa menüsü", exact: true });
  const apply = menu.getByRole("link", { name: "Başvur", exact: true });
  await expect(menu.getByRole("link")).toHaveText(["Program", "Başvur"]);
  await expect(menu.locator("svg")).toHaveCount(0);
  await expect(apply).toHaveAttribute("href", applyHref);
  if (hasTouchInput(page)) {
    await activate(menu.getByRole("link", { name: "Program", exact: true }));
    await expect(page).toHaveURL(
      `${origin}/public/test-studio/calendar?center_id=${publicCalendarId}`,
    );
    await expect.poll(() => f.calls.length).toBe(3);
    await expect(page.getByRole("heading", { name: closed, exact: true })).toBeVisible();
  } else {
    await menu.getByRole("link", { name: "Program", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(apply).toBeFocused();
  }
  await activate(apply, "Enter");
  await expect(page).toHaveURL(`${origin}${applyHref}`);
  await expect.poll(() => f.calls.length).toBe(hasTouchInput(page) ? 4 : 3);
  await expect(page.getByRole("heading", { name: closed, exact: true })).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
  expect(f.calls.at(-1)).toMatchObject({
    slug: "test-studio",
    center_id: publicCalendarId,
    mode: "context",
  });
});
test("a current closed address shows its published profile and contact across the visitor routes", async ({
  page,
}) => {
  const f = await mockPublicCalendar(page);
  const centerEmail = "merhaba@ornek.test";
  const organizationEmail = "organizasyon@ornek.test";
  const base = "/public/test-studio";
  const scope = `?center_id=${publicCalendarId}`;
  f.packet.items = [];
  f.packet.next_cursor = null;
  f.packet.publication_state = "unavailable";
  f.packet.organization_profile = {
    name: "Örnek Dans Stüdyosu",
    contact: { phone: "+90 212 000 00 01", email: organizationEmail },
  };
  f.packet.center_profile = {
    name: "Merkez şube",
    contact: { phone: "+90 212 000 00 00", email: centerEmail },
  };

  const banner = page.getByRole("banner");
  const menu = banner.getByRole("navigation", { name: "Sayfa menüsü" });
  const program = menu.getByRole("link", { name: "Program", exact: true });
  const apply = menu.getByRole("link", { name: "Başvur", exact: true });
  const closedHeading = page.getByRole("heading", { name: closed, exact: true });
  const publishedDescription = page.getByText(
    `Ders programı ve başvuru formu geçici olarak kapalı. ${centerEmail} adresinden bize ulaşabilirsin.`,
    { exact: true },
  );
  const assertPublishedProfile = async () => {
    await expect(closedHeading).toBeVisible();
    await expect(banner.getByText("Örnek Dans Stüdyosu", { exact: true })).toBeVisible();
    await expect(
      banner.getByText("Merkez şube · +90 212 000 00 00", { exact: true }),
    ).toBeVisible();
    await expect(publishedDescription).toBeVisible();
    await expect(banner.getByText("+90 212 000 00 01")).toHaveCount(0);
    await expect(page.getByText(organizationEmail)).toHaveCount(0);
    await expect(page.getByRole("form")).toHaveCount(0);
  };

  await page.goto(`${base}/unavailable${scope}`);
  await assertPublishedProfile();
  await expect(program).toHaveAttribute("href", `${base}/calendar${scope}`);
  await page.goto(`${base}/calendar${scope}`);
  await assertPublishedProfile();
  expect(f.calls.at(-1)).toMatchObject({
    slug: "test-studio",
    center_id: publicCalendarId,
    include_details: true,
  });

  await expect(apply).toHaveAttribute("href", `${base}/apply${scope}`);
  await page.goto(`${base}/apply${scope}`);
  await assertPublishedProfile();
  expect(f.calls.at(-1)).toMatchObject({ mode: "context", center_id: publicCalendarId });

  await page.goto(`${base}/apply${scope}&event=${publicCalendarId}`);
  await expect(closedHeading).toBeVisible();
  await expect(banner.getByRole("link", { name: "FtkSaaS", exact: true })).toBeVisible();
  await expect(publishedDescription).toHaveCount(0);
  expect(f.calls.at(-1)).toMatchObject({ mode: "event", center_id: publicCalendarId });

  f.packet.organization_profile = null;
  f.packet.center_profile = null;
  await page.goto(`${base}/unavailable${scope}`);
  await expect(closedHeading).toBeVisible();
  await expect(banner.getByRole("link", { name: "FtkSaaS", exact: true })).toBeVisible();
  await expect(banner.getByText("Örnek Dans Stüdyosu")).toHaveCount(0);
  await expect(page.getByText(centerEmail)).toHaveCount(0);
});
test("source refresh distinguishes an available empty program from a closed publication and exposes the actual calendar target", async ({
  page,
}) => {
  const f = await mockPublicCalendar(page);
  f.packet.items = [];
  f.packet.next_cursor = null;
  f.packet.publication_state = "unavailable";
  f.packet.organization_profile = null;
  await page.goto(`/public/test-studio/unavailable?center_id=${publicCalendarId}`);
  await expect(page.getByRole("heading", { name: closed, exact: true })).toBeVisible();
  f.packet.publication_state = "available";
  f.packet.organization_profile = {
    name: "Örnek Stüdyo",
    contact: { phone: "+90 212 000 00 01", email: null },
  };
  f.packet.center_profile = {
    name: "Örnek Merkez",
    contact: { phone: "+90 212 000 00 02", email: null },
  };
  f.packet.application = { state: "open", form: publicForm };
  await page.reload();
  await expect(page.getByRole("heading", { name: "Program yayında.", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: closed, exact: true })).toHaveCount(0);
  const header = page.getByRole("banner");
  const centerContact = header.getByText("Örnek Merkez · +90 212 000 00 02", { exact: true });
  await expect(header.getByText("Örnek Stüdyo", { exact: true })).toBeVisible();
  await expect(centerContact).toBeVisible();
  await expect(header.getByText("+90 212 000 00 01", { exact: false })).toHaveCount(0);
  expect(f.calls.at(-1)).toMatchObject({
    slug: "test-studio",
    center_id: publicCalendarId,
    mode: "context",
    page: {},
  });
  await activate(page.getByRole("main").getByRole("link", { name: "Program", exact: true }));
  await expect(page.getByRole("heading", { name: "Ders programı", exact: true })).toBeVisible();
  await expect(header.getByText("Örnek Stüdyo", { exact: true })).toBeVisible();
  await expect(header.getByText("Örnek Merkez · +90 212 000 00 02", { exact: true })).toBeVisible();
  await expect(header.getByText("+90 212 000 00 01", { exact: false })).toHaveCount(0);
  const menu = header.getByRole("navigation", { name: "Sayfa menüsü", exact: true });
  await expect(menu.getByRole("link")).toHaveText(["Program", "Başvur"]);
  await expect(menu.getByRole("link", { name: "Başvur", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 750 });
  await expect(menu).toHaveCSS("flex-direction", "column");
  await expect(menu).toHaveCSS("height", "56px");
  await expect(
    header.getByText("Örnek Merkez · +90 212 000 00 02", { exact: true }),
  ).toBeInViewport();
  await expect(menu.getByRole("link", { name: "Program", exact: true })).toBeInViewport();
  await expect(menu.getByRole("link", { name: "Başvur", exact: true })).toBeInViewport();
  expect(await page.evaluate<number>("document.documentElement.scrollWidth")).toBe(320);
  await expect(
    page.getByText("Bu aralıkta yayınlanan bir içerik yok.", { exact: true }),
  ).toBeVisible();
});
test("transport errors never masquerade as closed publication and retry reads current source", async ({
  page,
}) => {
  const f = await mockPublicCalendar(page, "error");
  await page.goto("/public/test-studio/unavailable");
  await expect(page.getByText("Yayın durumu okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: closed, exact: true })).toHaveCount(0);
  f.recover();
  f.packet.items = [];
  f.packet.next_cursor = null;
  f.packet.publication_state = "unavailable";
  await page.reload();
  await expect(page.getByRole("heading", { name: closed, exact: true })).toBeVisible();
  f.setFailure(true);
  await page.reload();
  await expect(page.getByText("Yayın durumu okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: closed, exact: true })).toHaveCount(0);
});
test("invalid public payload fails closed without declaring the publication unavailable", async ({
  page,
}) => {
  const f = await mockPublicCalendar(page, "malformed");
  await page.goto("/public/test-studio/unavailable");
  await expect(page.getByText("Yayın durumu okunamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: closed, exact: true })).toHaveCount(0);
  expect(f.calls).toHaveLength(1);
});
