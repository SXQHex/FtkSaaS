import { test, expect } from "./test.js";
import { prepareApplication } from "./public-application-fixture.js";
test("public application preserves full form but cannot collect or submit without published target and consent", async ({
  page,
}) => {
  await prepareApplication(page, "unavailable");
  const mutations: string[] = [];
  await page.route("**/api/public/application", async (route) => {
    mutations.push(route.request().url());
    await route.abort();
  });
  await page.route("**/auth/v1/**", () => {
    throw new Error("Anonymous form must not initialize Auth");
  });
  await page.route("**/functions/v1/backend-v1/**", () => {
    throw new Error("Anonymous form must not use native management API");
  });
  await page.goto("/public/test-studio/apply");
  await expect(page.getByRole("heading", { name: "Başvur", exact: true })).toBeVisible();
  await expect(
    page.getByText("Başvuru formu henüz kullanılamıyor.", { exact: true }),
  ).toBeVisible();
  for (const label of ["Ad soyad (zorunlu)", "E-posta", "Telefon", "Ne ilgini çekiyor?", "Mesaj"])
    await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
  await expect(page.getByRole("checkbox")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Başvuruyu gönder", exact: true })).toBeDisabled();
  await expect(
    page
      .getByRole("navigation", { name: "Sayfa menüsü", exact: true })
      .getByRole("link", { name: "Program", exact: true }),
  ).toHaveAttribute("href", "/public/test-studio/calendar");
  expect(mutations).toHaveLength(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Başvuruyu gönder", exact: true })).toBeDisabled();
});

test("a closed application shows its published contact and leaves the program link available", async ({
  page,
}) => {
  const fixture = await prepareApplication(page, "closed");
  fixture.packet.organization_profile = {
    name: "Örnek Stüdyo",
    contact: { phone: "+90 212 000 00 00", email: "merhaba@ornek.test" },
  };
  await page.goto("/public/test-studio/apply");
  await expect(page.getByRole("heading", { name: "Başvur", exact: true })).toBeVisible();
  await expect(page.getByText("Başvurular şu an kapalı.", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "Bize +90 212 000 00 00 numarasından ya da merhaba@ornek.test adresinden ulaşabilirsin.",
      { exact: true },
    ),
  ).toBeVisible();
  const menu = page.getByRole("navigation", { name: "Sayfa menüsü" });
  await expect(menu.getByRole("link", { name: "Başvur", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(menu.getByRole("link", { name: "Program", exact: true })).toHaveAttribute(
    "href",
    "/public/test-studio/calendar",
  );
  await expect(page.getByRole("form")).toHaveCount(0);
  expect(fixture.mutations).toHaveLength(0);
});

test("the interest selector reads published disciplines from a scoped calendar request", async ({
  page,
}) => {
  const fixture = await prepareApplication(page);
  const centerId = "019ab7b0-0000-7000-8000-000000000001";
  await page.route("**/api/public/calendar", async (route) => {
    const request = route.request().postDataJSON() as { mode?: string; center_id?: string };
    if (request.mode !== "context") {
      await route.fallback();
      return;
    }
    expect(request.center_id).toBe(centerId);
    expect(request).not.toHaveProperty("include_disciplines");
    await route.fulfill({
      json: {
        ok: true,
        trace_id: centerId,
        data: {
          ...fixture.packet,
          items: [],
          organization_profile: { name: "Örnek Stüdyo" },
        },
      },
    });
  });
  await page.goto(`/public/test-studio/apply?center_id=${centerId}`);
  const interest = page.getByRole("combobox", { name: "Ne ilgini çekiyor?" });
  await expect(interest).toHaveValue("");
  await expect(interest.getByRole("option")).toHaveText(["Tango", "Vals", "Henüz bilmiyor"]);
  expect(fixture.calls).toHaveLength(1);
  expect(fixture.calls[0]).toMatchObject({
    slug: "test-studio",
    center_id: centerId,
    page: { limit: 1 },
    include_disciplines: true,
  });
  expect(fixture.mutations).toHaveLength(0);
});
