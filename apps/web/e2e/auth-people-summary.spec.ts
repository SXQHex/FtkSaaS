import { returnToStalePage } from "./stale-return.js";
import { activate, closeWithDevice, hasTouchInput } from "./device-input.js";
import { test, expect } from "./test.js";
import { mockStudio, openStudio, studioIds as I } from "./studio-fixture.js";
import { openWorkspaceSearch, origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import type {
  MemberPageSummary,
  RequestPeopleList,
  SuccessPeopleList,
} from "@ftksaas/api-contracts";

test("command palette opens the existing invitation form without creating a person", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await openWorkspaceSearch(page);
  const input = page.getByPlaceholder("Sayfa adı ara…");
  await input.fill("Üye davet et");
  await expect(page.getByRole("menuitem", { name: "Üye davet et", exact: true })).toBeVisible();
  if (hasTouchInput(page)) {
    await activate(page.getByRole("menuitem", { name: "Üye davet et", exact: true }));
  } else {
    await input.press("ArrowDown");
    await input.press("Enter");
  }
  const invite = page.getByRole("dialog", { name: "Üye davet et", exact: true });
  await expect(invite.getByRole("textbox", { name: /Ad soyad/ })).toBeFocused();
  await closeWithDevice(invite.getByRole("button", { name: /^(Close|Kapat|Vazgeç)$/ }).first());
  await expect(invite).toHaveCount(0);
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/people`);
  expect(state.writes).toEqual([]);
});

test("command palette searches active members through the selected center and opens the native result", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const requests: RequestPeopleList[] = [];
  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    const request = route.request().postDataJSON() as RequestPeopleList;
    if (!request.query) return route.fallback();
    requests.push(request);
    expect(request).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      student_status: "active",
    });
    if (request.query === "1002")
      return route.fulfill({
        status: 403,
        json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.org } },
      });
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.org,
        data: {
          items: [
            {
              id: I.instructor,
              display_name: "Sentetik Üye",
              relationships: [{ kind: "student", center_id: I.center, state: "active" }],
            },
          ],
          next_cursor: null,
          as_of: "2026-11-15T00:00:00Z",
        },
      } satisfies SuccessPeopleList,
    });
  });
  await openStudio(page);
  await openWorkspaceSearch(page);
  const palette = page.getByRole("dialog", { name: "Sayfalarda ara", exact: true });
  const input = palette.getByPlaceholder("Sayfa adı ara…");
  expect(requests).toHaveLength(0);
  await input.fill("1001");
  const member = palette.getByRole("menuitem", { name: "Sentetik Üye", exact: true });
  await expect(member).toBeVisible();
  await input.fill("1002");
  await expect(member).toHaveCount(0);
  await expect(palette.getByText("Üye araması tamamlanamadı.", { exact: true })).toBeVisible();
  await input.fill("1001");
  await expect(member).toBeVisible();
  if (hasTouchInput(page)) {
    await activate(member);
  } else {
    await input.press("ArrowDown");
    await input.press("Enter");
  }
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/people/${I.instructor}`);
  await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("Members: a desktop row shows its summary and a narrow row opens the profile", async ({
  page,
}) => {
  await mockStudio(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  const listUrl = `${origin}/o/${I.org}/c/${I.center}/people`;
  await page.goto(listUrl);
  const row = page.getByRole("grid", { name: "Üyeler", exact: true }).getByRole("row", {
    name: /Örnek Eğitmen/,
  });
  const summary = page.getByRole("complementary", { name: "Üye özeti", exact: true });
  await activate(row);
  await expect(summary.getByRole("heading", { name: "Örnek Eğitmen", exact: true })).toBeVisible();
  await expect(page).toHaveURL(listUrl);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(summary).toBeHidden();
  await activate(row);
  await expect(page).toHaveURL(`${listUrl}/${I.instructor}`);
  await expect(
    page.getByRole("heading", { name: "Örnek Eğitmen", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Üye özeti", exact: true })).toHaveCount(0);
});

test("Members: rights display uses the API credit ratio and the recorded timed end date", async ({
  page,
}) => {
  await mockStudio(page);
  await openStudio(page);
  await page.route("**/functions/v1/backend-v1/entitlements_get_v1", (route) =>
    route.fulfill({ json: { ok: true, trace_id: I.role, data: [] } }),
  );
  await page.route("**/functions/v1/backend-v1/people_list_v1", (route) => {
    const request = route.request().postDataJSON() as RequestPeopleList;
    if (!request.include_member_summary) return route.fallback();
    expect(request.include_member_rights_display).toBe(true);
    const instant = "2026-11-04T11:00:00Z";
    const membership = { kind: "student", center_id: I.center, state: "active" } as const;
    const summary: Omit<MemberPageSummary, "rights"> = {
      as_of: instant,
      debt: { status: "available", by_currency: [] },
      next_lesson: { status: "available", lesson: null },
    };
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [
            {
              id: I.instructor,
              display_name: "Kredili üye",
              relationships: [membership],
              member_summary: {
                ...summary,
                rights: { status: "available", available_credits: "5", total_credits: "8" },
              },
            },
            {
              id: I.role,
              display_name: "Süreli üye",
              relationships: [membership],
              member_summary: {
                ...summary,
                rights: {
                  status: "available",
                  available_credits: "0",
                  available_timed_packages: 1,
                  timed_package: { status: "active", ends_on: "2026-11-30" },
                },
              },
            },
          ],
          next_cursor: null,
          as_of: instant,
        } satisfies SuccessPeopleList["data"],
      },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const grid = page.getByRole("grid", { name: "Üyeler", exact: true });
  await expect(grid.getByText("5 / 8", { exact: true })).toBeVisible();
  await expect(
    grid.getByRole("progressbar", { name: "Kredili üye kullanılabilir hak" }),
  ).toHaveAttribute("aria-valuetext", "5 / 8");
  await expect(grid.getByText("Süreli, 30 Kas 2026 tarihine kadar", { exact: true })).toBeVisible();
});

test("Members: creation recovers one person, invitation acknowledgement only rereads its job", async ({
  page,
}) => {
  const state = await mockStudio(page);
  let jobReads = 0;
  await page.route("**/functions/v1/backend-v1/job_status_get_v1", async (route) => {
    const request = route.request().postDataJSON();
    jobReads++;
    if (jobReads === 1) return route.abort("failed");
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.org,
        data: {
          id: request.job_id,
          state: "pending",
          progress_count: 0,
          total_count: null,
          result_reference: null,
          safe_error_code: null,
        },
      },
    });
  });
  await openStudio(page);
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  await activate(page.getByRole("button", { name: "Üye davet et", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.locator("#people-name").fill("Yeni Fixture Üye");
  await dialog.locator("#people-email").fill("new-member@example.invalid");
  state.nextWrite = "unknown";
  await activate(dialog.getByRole("button", { name: "Daveti gönder", exact: true }));
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  await activate(dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }));
  await expect(dialog.locator("#people-name")).toHaveAttribute("readonly", "");
  const creates = state.writes.filter((write) => write.operation === "person_create_v1");
  expect(creates).toHaveLength(2);
  expect(creates[0]!.key).toBe(creates[1]!.key);
  expect(state.people.filter((person) => person.display_name === "Yeni Fixture Üye")).toHaveLength(
    1,
  );
  const refresh = dialog.getByRole("button", { name: "Güncel durumu oku", exact: true });
  await expect(refresh).toBeVisible();
  await activate(refresh);
  await expect.poll(() => jobReads).toBe(2);
  expect(state.effects).toEqual([
    "person_create_v1",
    "student_activate_v1",
    "account_access_send_v1",
  ]);
  expect(state.writes.filter((write) => write.operation === "account_access_send_v1")).toHaveLength(
    1,
  );
  expect(
    state.people.find((person) => person.display_name === "Yeni Fixture Üye")!.relationships,
  ).toEqual([{ kind: "student", center_id: I.center, state: "active" }]);
  const createdPerson = state.people.find((person) => person.display_name === "Yeni Fixture Üye")!;
  await expect(dialog.getByRole("link", { name: "Üye profilini aç", exact: true })).toHaveAttribute(
    "href",
    `/o/${I.org}/c/${I.center}/people/${createdPerson.id}`,
  );
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
  expect(
    (await scanAccessibility(page, "members-created-invitation-recovery-mobile")).violations,
  ).toEqual([]);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(dialog).toHaveCount(0);
});

test("Aktif üye sınırı doluysa kişi kaydı kalır, neden görünür ve davet ayrıca gönderilir", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await page.route("**/functions/v1/backend-v1/student_activate_v1", (route) =>
    route.fulfill({
      status: 409,
      json: {
        ok: false,
        error: {
          code: "PLAN_LIMIT_REACHED",
          retryable: false,
          trace_id: I.org,
          plan_limit: { key: "active_students", unit: "count", usage: 250, threshold: 250 },
        },
      },
    }),
  );
  await openStudio(page);
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  await activate(page.getByRole("button", { name: "Üye davet et", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.locator("#people-name").fill("Yeni Fixture Üye");
  await dialog.locator("#people-email").fill("new-member@example.invalid");
  // Ad alanından çıkmak henüz bitmemiş e-postayı hatalı göstermez.
  await expect(dialog.getByText("Geçerli bir e-posta adresi gir.")).toHaveCount(0);
  await activate(dialog.getByRole("button", { name: "Daveti gönder", exact: true }));
  await expect(dialog.getByText(/Üyelik başlatılamadı\..*250/)).toBeVisible();
  expect(state.effects).toEqual(["person_create_v1"]);
  await activate(dialog.getByRole("button", { name: "Daveti gönder", exact: true }));
  await expect.poll(() => state.effects).toEqual(["person_create_v1", "account_access_send_v1"]);
});

test("Members: server status/cursor reset and exact scoped summaries, responsive AA", async ({
  page,
}) => {
  await mockStudio(page);
  const requests: RequestPeopleList[] = [];
  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    const request = route.request().postDataJSON() as RequestPeopleList;
    requests.push(request);
    expect(request).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      relationship: "student",
      include_member_summary: true,
    });
    const inactive = request.student_status === "inactive";
    const name = inactive
      ? "Fixture Inactive"
      : request.page.cursor
        ? "Fixture Page Two"
        : "Fixture Active";
    await route.fulfill({
      json: {
        ok: true,
        trace_id: I.org,
        data: {
          items: [
            {
              id: I.instructor,
              display_name: name,
              relationships: [
                { kind: "student", center_id: I.center, state: inactive ? "inactive" : "active" },
              ],
              member_summary: {
                as_of: "2026-11-15T00:00:00Z",
                rights: inactive
                  ? { status: "restricted" }
                  : {
                      status: "available",
                      available_credits: "9007199254740993",
                      available_timed_packages: 2,
                    },
                debt: inactive
                  ? { status: "not_enabled" }
                  : {
                      status: "available",
                      by_currency: [
                        { currency: "TRY", remaining_minor: "9007199254740993" },
                        { currency: "USD", remaining_minor: "100" },
                      ],
                    },
                next_lesson: { status: "available", lesson: null },
              },
            },
          ],
          next_cursor:
            request.student_status || request.page.cursor ? null : "synthetic-second-page",
          as_of: "2026-11-15T00:00:00Z",
        },
      } satisfies SuccessPeopleList,
    });
  });
  await openStudio(page);
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const table = page.getByRole("grid", { name: "Üyeler", exact: true });
  await expect(table.getByText("Fixture Active", { exact: true })).toBeVisible();
  await expect(
    table.getByText("9.007.199.254.740.993 kredi · 2 süreli paket", { exact: true }),
  ).toBeVisible();
  await expect(table.getByText(/90\.071\.992\.547\.409,93/)).toBeVisible();
  expect((await scanAccessibility(page, "members-summary-desktop")).violations).toEqual([]);
  await activate(page.getByRole("button", { name: "Sonraki", exact: true }));
  await expect(table.getByText("Fixture Page Two", { exact: true })).toBeVisible();
  await page.clock.install();
  await page.getByRole("textbox", { name: "Üye ara", exact: true }).fill(" ");
  await page.clock.runFor(350);
  await expect(table.getByText("Fixture Page Two", { exact: true })).toBeVisible();
  const filter = page.getByRole("radiogroup", { name: "Durum", exact: true });
  await activate(filter.getByRole("radio", { name: "Aktif", exact: true }));
  await expect(table.getByText("Fixture Active", { exact: true })).toBeVisible();
  expect(requests.at(-1)?.student_status).toBe("active");
  expect(requests.at(-1)?.page.cursor).toBeUndefined();
  await activate(filter.getByRole("radio", { name: "Pasif", exact: true }));
  await expect(table.getByText("Fixture Inactive", { exact: true })).toBeVisible();
  expect(requests.at(-1)?.student_status).toBe("inactive");
  expect(requests.at(-1)?.page.cursor).toBeUndefined();
  await expect(table.getByText("Bu bilgiyi görme yetkin yok", { exact: true })).toBeVisible();
  await expect(table.getByText("Bu özellik planda açık değil", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
  expect((await scanAccessibility(page, "members-summary-mobile-dark")).violations).toEqual([]);
});

test("Members: a stale return keeps the rows until the new read settles and hides them when denied", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  let held: Promise<void> | undefined;
  let name = "Eski üye adı";
  let denied = false;
  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    const request = route.request().postDataJSON() as RequestPeopleList;
    if (!request.include_member_summary) return route.fallback();
    await held;
    if (denied)
      return route.fulfill({
        status: 403,
        json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.org } },
      });
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [
            {
              id: I.instructor,
              display_name: name,
              relationships: [{ kind: "student", center_id: I.center, state: "active" }],
            },
          ],
          next_cursor: null,
          as_of: "2026-11-04T11:00:00Z",
        } satisfies SuccessPeopleList["data"],
      },
    });
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const grid = page.getByRole("grid", { name: "Üyeler", exact: true });
  const region = page.locator('[data-slot="card-content"]').filter({ has: grid });
  const previous = grid.getByRole("rowheader", { name: "Eski üye adı" });
  const current = grid.getByRole("rowheader", { name: "Yeni üye adı" });
  await expect(previous).toBeVisible();

  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  held = first;
  name = "Yeni üye adı";
  await returnToStalePage(page);
  await expect(region).toHaveAttribute("aria-busy", "true");
  await expect(previous).toBeVisible();
  release();
  await expect(current).toBeVisible();
  await expect(previous).toHaveCount(0);

  denied = true;
  await returnToStalePage(page);
  await expect(current).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("Members: the opening reads travel together and a filter keeps the rows until its own arrive", async ({
  page,
}) => {
  await mockStudio(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  let held: Promise<void> | undefined;
  await page.route("**/functions/v1/backend-v1/people_list_v1", async (route) => {
    const request = route.request().postDataJSON() as RequestPeopleList;
    if (!request.include_member_summary) return route.fallback();
    if (request.student_status === "inactive") await held;
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: request.student_status
            ? []
            : [
                {
                  id: I.instructor,
                  display_name: "İlk üye",
                  relationships: [{ kind: "student", center_id: I.center, state: "active" }],
                },
              ],
          next_cursor: null,
          as_of: "2026-11-04T11:00:00Z",
        } satisfies SuccessPeopleList["data"],
      },
    });
  });
  const batches: string[][] = [];
  const alone: string[] = [];
  page.on("request", (request) => {
    const operation = request.url().split("/backend-v1/")[1];
    if (request.method() !== "POST" || !operation) return;
    if (operation === "page_reads_get_v1")
      batches.push(
        request.postDataJSON().reads.map((read: { operation: string }) => read.operation),
      );
    else alone.push(operation);
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const grid = page.getByRole("grid", { name: "Üyeler", exact: true });
  const row = grid.getByRole("rowheader", { name: "İlk üye" });
  await expect(row).toBeVisible();
  expect(batches.find((operations) => operations.includes("people_list_v1"))).toEqual(
    expect.arrayContaining(["people_list_v1", "products_list_v1", "management_state_get_v1"]),
  );
  for (const operation of ["people_list_v1", "products_list_v1", "management_state_get_v1"])
    expect(alone).not.toContain(operation);

  let release!: () => void;
  held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const filter = page.getByRole("radiogroup", { name: "Durum", exact: true });
  await activate(filter.getByRole("radio", { name: "Pasif", exact: true }));
  await expect(grid).toHaveCSS("opacity", "0.6");
  await expect(row).toBeVisible();
  release();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Bu filtreye uyan kayıt yok" })).toBeVisible();
  await expect(grid).toHaveCSS("opacity", "1");
});

test("Members: an unread package repeats from its own row and the list stays", async ({ page }) => {
  await mockStudio(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page);
  let unavailable = true;
  let rightsReads = 0;
  await page.route("**/functions/v1/backend-v1/people_list_v1", (route) => {
    if (!(route.request().postDataJSON() as RequestPeopleList).include_member_summary)
      return route.fallback();
    return route.fulfill({
      json: {
        ok: true,
        trace_id: I.role,
        data: {
          items: [
            {
              id: I.instructor,
              display_name: "Örnek Eğitmen",
              relationships: [{ kind: "student", center_id: I.center, state: "active" }],
            },
          ],
          next_cursor: null,
          as_of: "2026-11-04T11:00:00Z",
        } satisfies SuccessPeopleList["data"],
      },
    });
  });
  await page.route("**/functions/v1/backend-v1/entitlements_get_v1", (route) => {
    rightsReads++;
    return route.fulfill(
      unavailable
        ? {
            status: 503,
            json: {
              ok: false,
              error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.role },
            },
          }
        : { json: { ok: true, trace_id: I.role, data: [] } },
    );
  });
  await page.goto(`${origin}/o/${I.org}/c/${I.center}/people`);
  const summary = page.getByRole("complementary", { name: "Üye özeti", exact: true });
  const retry = summary.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  expect(rightsReads).toBe(2);
  await expect(page.getByRole("row", { name: /Örnek Eğitmen/ })).toBeVisible();
  unavailable = false;
  await activate(retry);
  await expect(retry).toHaveCount(0);
  expect(rightsReads).toBe(3);
});
