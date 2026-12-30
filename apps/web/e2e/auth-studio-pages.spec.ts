import { clickWorkspaceLink } from "./auth-fixture.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import { backendReads } from "./opening-reads.js";
import { mockStudio, openStudio, studioIds } from "./studio-fixture.js";

const pages = {
  Eğitmenler: ["Eğitmenler", "Uygunluk", "İzinler", "Anlaşmalar"],
  "Salonlar ve dersler": ["Dersler ve salonlar", "Salon uygunluğu", "Çalışma günleri ve tatiller"],
} as const;

async function openStudioRooms(page: import("@playwright/test").Page) {
  await clickWorkspaceLink(page, "Salonlar ve dersler");
}

test("Instructors and rooms pages show their own tabs, fit the screen and stay accessible", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const state = await mockStudio(page);
  await openStudio(page);
  for (const [width, colorScheme] of [
    [1440, "light"],
    [320, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const [name, tabs] of Object.entries(pages)) {
      await clickWorkspaceLink(page, name);
      await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
      await expect(page.getByRole("tab")).toHaveText([...tabs]);
      await expect(page.getByRole("progressbar")).toHaveCount(name === "Eğitmenler" ? 0 : 1);
      for (const tab of tabs) {
        await activate(page.getByRole("tab", { name: tab, exact: true }));
        await expect(page.getByRole("tabpanel", { name: tab, exact: true })).toBeVisible();
        expect(
          await page.evaluate("document.documentElement.scrollWidth > innerWidth"),
          `${tab} at ${width}`,
        ).toBe(false);
        expect((await scanAccessibility(page, `${tab}-${width}`)).violations).toEqual([]);
      }
    }
  }
  expect(state.writes).toHaveLength(0);
});

test("Each new page offers only its own availability choices and the room's planned work", async ({
  page,
}) => {
  const state = await mockStudio(page);
  // Without an active instructor the setup step stays open and links to the other page.
  state.roles[0]!.active = false;
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  await activate(page.getByRole("tab", { name: "Uygunluk", exact: true }));
  const choices = page.locator("#availability-instructor option");
  await expect(choices).toHaveText(["Seç", "Örnek Eğitmen"]);
  await expect(page.locator("#availability-instructor")).toHaveValue("");
  await openStudioRooms(page);
  const rooms = page.getByRole("grid", { name: "Salonlar", exact: true });
  await expect(
    rooms.getByRole("columnheader", { name: "Planlı işlem", exact: true }),
  ).toBeVisible();
  await activate(page.getByRole("link", { name: "Tamamla", exact: true }));
  await expect(page.getByRole("tab", { name: "Uygunluk", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await openStudioRooms(page);
  await activate(page.getByRole("tab", { name: "Salon uygunluğu", exact: true }));
  await expect(choices).toHaveText(["Seç", "Ana salon"]);
  // The first active resource opens by itself.
  await expect(page.locator("#availability-instructor")).toHaveValue(`room:${studioIds.room}`);
  await expect(page.getByRole("button", { name: "Dönem işlemleri", exact: true })).toBeVisible();
});

test("Instructors and rooms pages share their reads and repeat only the unread list", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const reads: string[] = [];
  page.on("request", (request) => {
    for (const { operation, request: body } of backendReads(request))
      reads.push(
        operation === "management_state_get_v1"
          ? (body as { operation: string }).operation
          : operation,
      );
  });
  const count = (operation: string) => reads.filter((name) => name === operation).length;
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  await expect(page.getByRole("grid", { name: "Eğitmenler", exact: true })).toBeVisible();
  expect(count("role_assign_v1")).toBe(1);
  expect(count("availability_exception_save_v1")).toBe(0);
  expect(count("instructor_agreements_list_v1")).toBe(0);

  await activate(page.getByRole("tab", { name: "İzinler", exact: true }));
  await expect.poll(() => count("availability_exception_save_v1")).toBe(1);
  expect(count("instructor_agreements_list_v1")).toBe(0);

  state.failedReads.add("instructor_agreements_list_v1");
  await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
  const agreements = page.getByRole("tabpanel");
  const retry = agreements.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(agreements).not.toContainText("Anlaşma yok");
  await expect(page.getByRole("alert")).toHaveCount(0);
  state.failedReads.delete("instructor_agreements_list_v1");
  const failed = count("instructor_agreements_list_v1");
  await activate(retry);
  await expect(retry).toHaveCount(0);
  await expect(agreements.getByRole("row")).toHaveCount(2);
  expect(count("instructor_agreements_list_v1")).toBe(failed + 1);
  expect(count("availability_exception_save_v1")).toBe(1);
  expect(count("role_assign_v1")).toBe(1);

  // The other page shares the records and the closure list it needs is already read.
  await openStudioRooms(page);
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await expect(page.getByRole("button", { name: "Ana salon", exact: true })).toBeVisible();
  await activate(page.getByRole("tab", { name: "Çalışma günleri ve tatiller", exact: true }));
  await expect(page.getByRole("grid", { name: "Tatiller", exact: true })).toBeVisible();
  expect(count("availability_exception_save_v1")).toBe(1);
  expect(count("role_assign_v1")).toBe(1);
});

test("Leaves and studio closures are listed and added on their own pages", async ({ page }) => {
  const state = await mockStudio(page);
  const interval = { starts_at: "2030-06-01T10:00:00Z", ends_at: "2030-06-01T14:00:00Z" };
  state.closures.push(
    {
      id: "019a7b00-0000-7000-8000-000000000050",
      state: "active",
      resource: { kind: "person", id: studioIds.instructor },
      interval,
    },
    {
      id: "019a7b00-0000-7000-8000-000000000051",
      state: "active",
      resource: { kind: "room", id: studioIds.room },
      interval,
    },
  );
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  await activate(page.getByRole("tab", { name: "İzinler", exact: true }));
  const leaves = page.getByRole("grid", { name: "İzinler", exact: true });
  await expect(leaves.getByText("Örnek Eğitmen", { exact: true })).toBeVisible();
  await expect(leaves.getByRole("row")).toHaveCount(2);
  await activate(page.getByRole("button", { name: "İzin ekle", exact: true }));
  const dialog = page.getByRole("dialog", { name: "İzin ekle", exact: true });
  await expect(dialog.getByRole("radio", { name: "Salon", exact: true })).toHaveCount(0);
  await dialog.locator('[name="target"]').selectOption(studioIds.instructor);
  await dialog.locator('[name="from"]').fill("2030-07-01");
  await dialog.locator('[name="to"]').fill("2030-07-02");
  await dialog.locator('[name="reason"]').selectOption({ label: "Yıllık izin" });
  await activate(dialog.getByRole("button", { name: "İzni kaydet", exact: true }));
  await activate(
    page.getByRole("alertdialog").getByRole("button", { name: "İzni kaydet", exact: true }),
  );
  await expect(dialog).toHaveCount(0);
  expect(state.writes.at(-1)!.payload).toMatchObject({
    resource: { kind: "person", id: studioIds.instructor },
  });
  await expect(leaves.getByRole("row")).toHaveCount(3);
  await openStudioRooms(page);
  await activate(page.getByRole("tab", { name: "Çalışma günleri ve tatiller", exact: true }));
  const closures = page.getByRole("grid", { name: "Tatiller", exact: true });
  await expect(closures.getByText("Ana salon", { exact: true })).toBeVisible();
  await expect(closures.getByRole("row")).toHaveCount(2);
});

test("Leave and agreements lists share one instructor filter", async ({ page }) => {
  const state = await mockStudio(page);
  const other = "019a7b00-0000-7000-8000-000000000052";
  state.people.push({
    ...structuredClone(state.people[0]!),
    id: other,
    display_name: "İkinci Eğitmen",
  });
  state.roles.push({ ...structuredClone(state.roles[0]!), id: other, personId: other });
  state.closures.push(
    ...[studioIds.instructor, other].map((id, index) => ({
      id: `019a7b00-0000-7000-8000-00000000006${index}`,
      state: "active" as const,
      resource: { kind: "person" as const, id },
      interval: { starts_at: "2030-07-01T00:00:00Z", ends_at: "2030-07-02T00:00:00Z" },
    })),
  );
  await openStudio(page);
  await activate(page.getByRole("tab", { name: "İzinler", exact: true }));
  const leaves = page.getByRole("grid", { name: "İzinler", exact: true });
  await expect(leaves.getByRole("row")).toHaveCount(3);
  const filter = page.getByRole("combobox", { name: "Eğitmen", exact: true });
  await filter.selectOption({ label: "İkinci Eğitmen" });
  await expect(leaves.getByRole("row")).toHaveCount(2);
  await expect(leaves.getByText("İkinci Eğitmen", { exact: true })).toBeVisible();
  await expect(page.getByText("1 güncel izin, 0 geçmiş", { exact: true })).toBeVisible();
  await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
  await expect(filter).toHaveValue(other);
  const agreements = page.getByRole("grid", { name: "Eğitmen anlaşmaları", exact: true });
  await expect(agreements.getByRole("row")).toHaveCount(2);
  await expect(agreements.getByText("Anlaşma yok", { exact: true })).toBeVisible();
  await filter.selectOption({ label: "Tüm eğitmenler" });
  await expect(agreements.getByRole("row")).toHaveCount(3);
});

test("A record made for one accepted offer is told apart and cannot take a new version", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const original = state.agreements[0]!;
  state.agreements.push({
    ...structuredClone(original),
    id: "019a7b00-0000-7000-8000-000000000071",
    session_only: true,
  });
  await openStudio(page);
  await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
  const agreements = page.getByRole("grid", { name: "Eğitmen anlaşmaları", exact: true });
  const offerRow = agreements.getByRole("row").filter({ hasText: "Yalnız teklif seansları" });
  await expect(offerRow).toHaveCount(1);
  await expect(agreements).not.toContainText("Anlaşma yok");
  await activate(offerRow.getByRole("button"));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/yeni sürümü yayımlanamaz/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Yeni sürümü yayınla", exact: true }),
  ).toBeDisabled();
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await activate(page.getByRole("button", { name: "Anlaşma hazırla", exact: true }));
  await dialog.locator("#agreement-person").selectOption(studioIds.instructor);
  // Only the new chain choice and the real agreement remain.
  await expect(dialog.locator("#agreement-predecessor option")).toHaveCount(2);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  state.agreements.splice(state.agreements.indexOf(original), 1);
  await page.reload();
  await expect(agreements.getByText("Anlaşma yok", { exact: true })).toBeVisible();
  await expect(offerRow).toHaveCount(1);
});

test("An unread center keeps the work days editor and its own retry reachable", async ({
  page,
}) => {
  await mockStudio(page);
  await page.route("**/functions/v1/backend-v1/settings_get_v1", (route) =>
    route.fulfill({
      json: {
        ok: false,
        error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: studioIds.role },
      },
    }),
  );
  await openStudio(page);
  await openStudioRooms(page);
  await activate(page.getByRole("tab", { name: "Çalışma günleri ve tatiller", exact: true }));
  await activate(page.getByRole("button", { name: "Merkez çalışma saatleri", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Merkez çalışma saatleri", exact: true });
  await expect(dialog.getByRole("alert").getByRole("button")).toBeVisible();
});

test("A saved address of the earlier single page opens the page that owns its section", async ({
  page,
}) => {
  await mockStudio(page);
  await openStudio(page);
  const base = new URL(page.url()).pathname.replace(/instructors$/, "");
  for (const [section, path] of [
    ["", "instructors"],
    ["?section=agreements", "instructors?section=agreements"],
    ["?section=resources", "rooms?section=resources"],
    ["?section=closures", "rooms?section=closures"],
  ] as const) {
    await page.goto(`${base}studio${section}`);
    await expect(page).toHaveURL(new RegExp(`${base}${path.replace("?", "\\?")}$`));
  }
});
