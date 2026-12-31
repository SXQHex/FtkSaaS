import { backendReads } from "./opening-reads.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import {
  defaultStaffPermissions,
  mockStudio,
  selfScope,
  studioIds as I,
} from "./studio-fixture.js";
import { clickWorkspaceLink, openWorkspaceNavigation, origin } from "./auth-fixture.js";
import common from "../src/i18n/common.ts";

test("staff person.manage permits creation only while the native grant is active, including an already open form", async ({
  page,
}) => {
  const native = await mockStudio(page);
  // Without the invitation grant the panel only saves the person.
  native.self = selfScope(
    "staff",
    defaultStaffPermissions.filter((permission) => permission !== "invite.student"),
  );
  const state = { granted: false, attempts: 0 };
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1)!,
      r = route.request().postDataJSON();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.role } });
    if (op === "people_list_v1")
      return send({
        items: native.people.filter((person) => person.id !== I.instructor),
        next_cursor: null,
        as_of: "2026-11-18T08:00:00Z",
      });
    if (op === "person_create_v1") {
      expect(r).toMatchObject({ org_id: I.org, center_id: I.center });
      expect(r).not.toHaveProperty("person_id");
      state.attempts++;
      if (!state.granted)
        return route.fulfill({
          status: 403,
          json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.role } },
        });
    }
    return route.fallback();
  });
  await page.goto(`${origin}/login`);
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/overview`);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await clickWorkspaceLink(page, "Üyeler");
  const open = async (name: string) => {
    await activate(page.getByRole("button", { name: "Üye davet et", exact: true }));
    const dialog = page.getByRole("dialog");
    await dialog.locator("#people-name").fill(name);
    await dialog.locator("#people-email").fill("staff-created@example.invalid");
    return dialog;
  };
  let form = await open("İzin öncesi kişi");
  await activate(form.getByRole("button", { name: "Kişiyi oluştur", exact: true }));
  await expect(form.getByText(common.people.writeRejected, { exact: true })).toBeVisible();
  expect(native.effects).toEqual([]);
  await activate(form.getByRole("button", { name: "Vazgeç", exact: true }));

  // The paired manager UI test applies/revokes this native permission; this actor only consumes its live outcome.
  state.granted = true;
  form = await open("İzinli personel kaydı");
  await activate(form.getByRole("button", { name: "Kişiyi oluştur", exact: true }));
  await expect(form.locator("#people-name")).toHaveAttribute("readonly", "");
  expect(
    native.people.filter((person) => person.display_name === "İzinli personel kaydı"),
  ).toHaveLength(1);
  await activate(form.getByRole("button", { name: "Vazgeç", exact: true }));
  form = await open("Geri alınan izinle taslak");
  state.granted = false;
  await activate(form.getByRole("button", { name: "Kişiyi oluştur", exact: true }));
  await expect(form.getByText(common.people.writeRejected, { exact: true })).toBeVisible();
  expect(
    native.people.filter((person) => person.display_name === "Geri alınan izinle taslak"),
  ).toHaveLength(0);
  expect(native.effects).toEqual(["person_create_v1", "student_activate_v1"]);
  expect(state.attempts).toBe(3);
  await activate(form.getByRole("button", { name: "Vazgeç", exact: true }));
});

test("staff open only their permitted sections and lose one after its permission is closed", async ({
  page,
}) => {
  const native = await mockStudio(page);
  native.self = selfScope("staff");
  const ownRoleReads: unknown[] = [];
  page.on("request", (request) => {
    for (const read of backendReads(request))
      if (read.operation === "roles_list_v1") ownRoleReads.push(read.request);
  });
  await page.goto(`${origin}/login`);
  await page.getByLabel("E-posta", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("Parola", { exact: true }).fill("Fixture123");
  await activate(page.getByRole("button", { name: "Giriş yap", exact: true }));
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/overview`);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await openWorkspaceNavigation(page);
  const section = (path: string) =>
    page.getByRole("navigation", { name: "Ana menü", exact: true }).locator(`a[href$='/${path}']`);
  for (const path of ["overview", "schedule", "events", "people", "leads", "requests", "products"])
    await expect(section(path)).toBeVisible();
  for (const path of [
    "automation",
    "finance",
    "earnings",
    "reports",
    "instructors",
    "rooms",
    "documents",
    "audit",
    "settings",
  ])
    await expect(section(path)).toHaveCount(0);

  native.self = selfScope(
    "staff",
    defaultStaffPermissions.filter((permission) => !permission.startsWith("crm.")),
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  await openWorkspaceNavigation(page);
  await expect(section("people")).toBeVisible();
  await expect(section("leads")).toHaveCount(0);
  expect(ownRoleReads).toEqual([]);
});
