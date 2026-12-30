import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { reviewStudioAccessibility } from "./studio-accessibility-review.js";
import { backendReads } from "./opening-reads.js";
import {
  mockStudio,
  openStudio,
  openStudioTab,
  openStudioClosureForm,
  studioIds,
} from "./studio-fixture.js";
import { writeFile } from "node:fs/promises";

const tabs = [
  "Eğitmenler",
  "Uygunluk",
  "İzinler",
  "Anlaşmalar",
  "Dersler ve salonlar",
  "Salon uygunluğu",
  "Çalışma günleri ve tatiller",
];

async function openDrawing(page: import("@playwright/test").Page, part: string) {
  const state = await mockStudio(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStudio(page);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Eğitmenler", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.locator("main")).toHaveCount(1);
  await openStudioTab(page, "Dersler ve salonlar");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await expect(page.getByRole("progressbar")).toHaveAttribute(
    "aria-valuetext",
    /3 adımın durumu bilinmiyor/,
  );
  const reviews: Awaited<ReturnType<typeof reviewStudioAccessibility>>[] = [];
  async function scanAccessibility(page: import("@playwright/test").Page, name: string) {
    const review = await reviewStudioAccessibility(page, name);
    reviews.push(review);
    await writeFile(`.tmp/e12-manual-review-${part}.json`, JSON.stringify(reviews, null, 2));
    return review;
  }
  const layout: { width: number; theme: string; state: string; overflow: boolean }[] = [];
  const measure = async (state: string, width: number, theme: string) => {
    const overflow = await page.evaluate<boolean>(
      "document.documentElement.scrollWidth > innerWidth",
    );
    layout.push({ width, theme, state, overflow });
    expect(overflow, `${state} at ${width}/${theme}`).toBe(false);
  };
  const finish = async () => {
    expect(state.writes).toHaveLength(0);
    expect(errors).toEqual([]);
    await writeFile(
      `.tmp/e12-final-source-layout-${part}.json`,
      JSON.stringify({ layout, pageErrors: errors, writes: state.writes.length }, null, 2),
    );
  };
  return { scanAccessibility, measure, finish };
}

// One page per width: resizing an open page swaps the sidebar while the test is using its menu.
for (const width of [1440, 768, 390, 320]) {
  test(`Studio drawing: complete tabs at ${width}px, responsive AA`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 1000 });
    const { scanAccessibility, measure, finish } = await openDrawing(page, `tabs-${width}`);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const tab of tabs) {
        await openStudioTab(page, tab);
        await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await measure(tab, width, colorScheme);
        if (
          (width === 1440 && colorScheme === "light") ||
          (width === 320 && colorScheme === "dark")
        ) {
          expect(
            (await scanAccessibility(page, `studio-${tab}-${width}-${colorScheme}`)).violations,
          ).toEqual([]);
        }
      }
      if (width === 1440 && colorScheme === "light") {
        await openStudioTab(page, "Eğitmenler");
        await expect(page.getByRole("tab", { name: "Eğitmenler", exact: true })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await page.screenshot({
          path: ".tmp/e12-final-source-app-1440-light.png",
          fullPage: true,
          animations: "disabled",
        });
      }
    }
    await finish();
  });
}

test("Studio drawing: live form composition, responsive AA", async ({ page }) => {
  test.setTimeout(120_000);
  const { scanAccessibility, measure, finish } = await openDrawing(page, "forms");
  for (const [width, colorScheme] of [
    [1440, "light"],
    [320, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme });
    for (const form of ["new-instructor", "instructor", "class", "room", "closure", "agreement"]) {
      if (form === "new-instructor") {
        await openStudioTab(page, "Eğitmenler");
        await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
      } else if (form === "instructor") {
        await openStudioTab(page, "Eğitmenler");
        await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }));
      } else if (form === "class" || form === "room") {
        await openStudioTab(page, "Dersler ve salonlar");
        await activate(
          page.getByRole("button", {
            name: form === "room" ? "Salon ekle" : "Ders türü ekle",
            exact: true,
          }),
        );
      } else if (form === "closure") {
        await openStudioClosureForm(page);
      } else {
        await openStudioTab(page, "Anlaşmalar");
        await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }));
      }
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      if (form === "room")
        await expect(dialog.getByLabel("Kullanım", { exact: true })).toHaveCount(0);
      if (form === "instructor")
        await expect(dialog.getByRole("textbox", { name: "Ad soyad", exact: true })).toBeEditable();
      if (form === "agreement")
        await activate(dialog.getByRole("button", { name: "Diğer koşullar", exact: true }));
      if (form === "agreement")
        await expect(
          dialog.getByRole("textbox", { name: "Para birimi (ISO 4217)", exact: true }),
        ).toHaveValue("TRY");
      if (form === "closure")
        await expect(dialog.getByText(/Europe\/Istanbul merkez saat dilimine/)).toHaveCount(0);
      await measure(form, width, colorScheme);
      expect(
        await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth),
        `${form} content width`,
      ).toBe(true);
      expect(
        (await scanAccessibility(page, `studio-form-${form}-${width}-${colorScheme}`)).violations,
      ).toEqual([]);
      if (form === "agreement" && width === 320) {
        await page.screenshot({
          path: ".tmp/e12-final-source-agreement-320-dark.png",
          fullPage: false,
          animations: "disabled",
        });
        await dialog
          .getByRole("button", { name: "Yeni sürümü yayınla", exact: true })
          .scrollIntoViewIfNeeded();
        await expect(
          dialog.getByRole("button", { name: "Yeni sürümü yayınla", exact: true }),
        ).toBeInViewport();
      }
      await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
      await expect(dialog).toHaveCount(0);
    }
  }
  await finish();
});

test("an agreement plan denial preserves Starter studio resources and disables agreement preparation", async ({
  page,
}) => {
  await mockStudio(page);
  await page.route("**/functions/v1/backend-v1/instructor_agreements_list_v1", (route) =>
    route.fulfill({
      json: {
        ok: false,
        error: {
          code: "PLAN_FEATURE_UNAVAILABLE",
          retryable: false,
          trace_id: "019a7b00-0000-7000-8000-000000000099",
        },
      },
    }),
  );
  await openStudio(page);
  await openStudioTab(page, "Dersler ve salonlar");
  await expect(page.getByRole("button", { name: "Salon ekle", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Ana salon", exact: true })).toBeVisible();
  await openStudioTab(page, "Anlaşmalar");
  await expect(page.getByRole("alert")).toContainText(
    "Bu planda eğitmen ücret anlaşmaları kullanılamaz.",
  );
  await expect(page.getByRole("button", { name: "Anlaşma hazırla", exact: true })).toBeDisabled();
  await expect(
    page.getByRole("tabpanel").getByRole("link", { name: "Hakediş", exact: true }),
  ).toHaveCount(0);
});

test("Studio shows this center week's lessons and opens editors from the entire row", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const unscheduled = {
    ...state.lessons[0]!,
    id: "019a7b00-0000-7000-8000-000000000614",
    name: "Orta seviye",
  };
  state.lessons.push(unscheduled);
  state.assignments.push({
    id: "019a7b00-0000-7000-8000-000000000615",
    classId: unscheduled.id,
    personId: studioIds.instructor,
    active: true,
    version: 1,
  });
  const lesson = {
    id: "019a7b00-0000-7000-8000-000000000611",
    type: "session" as const,
    center_id: studioIds.center,
    title: state.lessons[0]!.name,
    discipline_id: studioIds.discipline,
    starts_at: "2026-11-10T10:00:00Z",
    ends_at: "2026-11-10T11:00:00Z",
    resources: [{ kind: "room" as const, id: studioIds.room }],
    capacity: {
      total: 12,
      held: 0,
      remaining: 12,
      category_held: null,
      category_remaining: null,
      room_capacity: 20,
    },
    session_summary: {
      state: "planned" as const,
      attendance_state: "open" as const,
      version: 1,
      format: "group" as const,
      class_id: studioIds.lesson,
      assignments: [{ person_id: studioIds.instructor, duty: "instructor" as const }],
    },
  };
  state.calendar.push(
    lesson,
    {
      ...lesson,
      id: "019a7b00-0000-7000-8000-000000000612",
      session_summary: { ...lesson.session_summary, state: "cancelled" },
    },
    {
      ...lesson,
      id: "019a7b00-0000-7000-8000-000000000613",
      starts_at: "2026-11-08T20:30:00Z",
      ends_at: "2026-11-08T21:30:00Z",
    },
  );
  await openStudio(page);
  const grid = (name: string) => page.getByRole("grid", { name, exact: true });
  const teachers = grid("Eğitmenler");
  await expect(teachers.getByText("Başlangıç grubu · Tango", { exact: true })).toBeVisible();
  await expect(teachers.getByText("Orta seviye · Tango", { exact: true })).toBeVisible();
  await expect(teachers.getByText("1", { exact: true })).toBeVisible();
  await activate(page.getByRole("radio", { name: "Pasif", exact: true }));
  await expect(page.getByText("0 eğitmen gösteriliyor, 1 aktif", { exact: true })).toBeVisible();
  await openStudioTab(page, "Dersler ve salonlar");
  const classes = grid("Ders türleri");
  const lessonRow = classes.getByRole("row").filter({ hasText: "Başlangıç grubu" });
  await expect(lessonRow.getByText("Tango", { exact: true })).toBeVisible();
  await expect(lessonRow.getByText("Örnek Eğitmen", { exact: true })).toBeVisible();
  await expect(lessonRow.getByRole("gridcell", { name: "12", exact: true })).toBeVisible();
  await expect(
    classes
      .getByRole("row")
      .filter({ hasText: "Orta seviye" })
      .getByText("Program yok", { exact: true }),
  ).toBeVisible();
  await expect(
    grid("Salonlar").getByText("Başlangıç grubu · Tango", { exact: true }),
  ).toBeVisible();
  await activate(classes.getByText("1", { exact: true }));
  await expect(page.getByRole("dialog").getByRole("textbox", { name: /Ders adı/ })).toHaveValue(
    "Başlangıç grubu",
  );
  expect(state.writes).toHaveLength(0);
});

test("Studio prepares the first agreement from the active instructor's row without publishing", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.agreements = [];
  await openStudio(page);
  await openStudioTab(page, "Anlaşmalar");
  await activate(page.getByText("Anlaşma yok", { exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#agreement-person")).toHaveValue(studioIds.instructor);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

test("Studio distinguishes an unread week from an empty calendar", async ({ page }) => {
  const state = await mockStudio(page);
  state.failedReads.add("calendar_get_v1");
  await openStudio(page);
  const teachers = page.getByRole("grid", { name: "Eğitmenler", exact: true });
  const retry = teachers.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(teachers.getByRole("gridcell", { name: "0", exact: true })).toHaveCount(0);
  state.failedReads.delete("calendar_get_v1");
  await activate(retry);
  await expect(teachers.getByRole("gridcell", { name: "0", exact: true })).toBeVisible();
});

test("Studio shows active program values and keeps the class form editable only for class fields", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const baseSchedule = {
    weekdays: [1] as [number],
    local_start: "09:00:00",
    starts_on: "2026-11-01",
    ends_on: "2035-01-01",
    room_id: studioIds.room,
    assignments: [],
    capacity: { total: 10 },
  };
  state.programs = [
    {
      classId: studioIds.lesson,
      active: true,
      schedule: { ...baseSchedule, duration_minutes: 45 },
    },
    {
      classId: studioIds.lesson,
      active: true,
      schedule: { ...baseSchedule, duration_minutes: 60, capacity: { total: 15 } },
    },
    {
      classId: studioIds.lesson,
      active: false,
      schedule: { ...baseSchedule, duration_minutes: 99 },
    },
    { classId: studioIds.lesson, active: true },
  ];
  await openStudio(page);
  await openStudioTab(page, "Dersler ve salonlar");
  const row = page
    .getByRole("grid", { name: "Ders türleri", exact: true })
    .getByRole("row", { name: /Başlangıç grubu/ });
  await expect(row.getByRole("gridcell", { name: "45 dk, 60 dk", exact: true })).toBeVisible();
  await expect(row.getByRole("gridcell", { name: "10, 15", exact: true })).toBeVisible();
  await expect(row.getByRole("gridcell", { name: "Ana salon", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ders ve salon uyumu", exact: true })).toHaveCount(
    0,
  );
  const rooms = page.getByRole("grid", { name: "Salonlar", exact: true });
  await expect(rooms.getByRole("columnheader", { name: "Kontenjan", exact: true })).toBeVisible();
  await expect(rooms.getByRole("columnheader", { name: "Kullanım", exact: true })).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Ders türü ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel(/Disiplin/)).toBeEnabled();
  await expect(dialog.locator("#class-duration, #class-capacity, #class-room")).toHaveCount(0);
});

test("Studio reads closures and agreements when their tabs open and repeats only the unread list", async ({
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
  await expect(page.getByRole("grid", { name: "Eğitmenler", exact: true })).toBeVisible();
  await openStudioTab(page, "Dersler ve salonlar");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  expect(count("role_assign_v1")).toBe(1);
  expect(count("availability_exception_save_v1")).toBe(0);
  expect(count("instructor_agreements_list_v1")).toBe(0);

  await openStudioTab(page, "Çalışma günleri ve tatiller");
  await expect.poll(() => count("availability_exception_save_v1")).toBe(1);
  expect(count("instructor_agreements_list_v1")).toBe(0);

  state.failedReads.add("instructor_agreements_list_v1");
  await openStudioTab(page, "Anlaşmalar");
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
  await openStudioTab(page, "Dersler ve salonlar");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
});

test("Studio rereads the week for a value the program leaves out", async ({ page }) => {
  const state = await mockStudio(page);
  state.programs = [{ classId: studioIds.lesson, active: true }];
  state.failedReads.add("calendar_get_v1");
  await openStudio(page);
  await openStudioTab(page, "Dersler ve salonlar");
  const capacity = page
    .getByRole("grid", { name: "Ders türleri", exact: true })
    .getByRole("row")
    .nth(1)
    .getByRole("gridcell")
    .nth(1);
  const retry = capacity.getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  state.failedReads.delete("calendar_get_v1");
  await activate(retry);
  await expect(capacity).toHaveText("Belirtilmemiş");
});
