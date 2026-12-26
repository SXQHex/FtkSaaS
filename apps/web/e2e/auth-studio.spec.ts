import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { reviewStudioAccessibility } from "./studio-accessibility-review.js";
import { mockStudio, openStudio, studioIds } from "./studio-fixture.js";
import { writeFile } from "node:fs/promises";

const tabs = ["Eğitmenler", "Dersler ve salonlar", "Uygunluk", "Kapanışlar", "Anlaşmalar"];

test("Studio drawing: complete tabs and live form composition, responsive AA", async ({ page }) => {
  test.setTimeout(120_000);
  const state = await mockStudio(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStudio(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Stüdyo", exact: true })).toBeVisible();
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await expect(page.getByRole("progressbar")).toHaveAttribute(
    "aria-valuetext",
    /3 adımın durumu bilinmiyor/,
  );
  const reviews: Awaited<ReturnType<typeof reviewStudioAccessibility>>[] = [];
  async function scanAccessibility(page: import("@playwright/test").Page, name: string) {
    const review = await reviewStudioAccessibility(page, name);
    reviews.push(review);
    await writeFile(".tmp/e12-manual-review.json", JSON.stringify(reviews, null, 2));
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
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const tab of tabs) {
        await activate(page.getByRole("tab", { name: tab, exact: true }));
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
        await activate(page.getByRole("tab", { name: "Eğitmenler", exact: true }));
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
  }
  for (const [width, colorScheme] of [
    [1440, "light"],
    [320, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme });
    for (const form of ["new-instructor", "instructor", "class", "room", "closure", "agreement"]) {
      if (form === "new-instructor")
        await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
      else if (form === "instructor") {
        await activate(page.getByRole("tab", { name: "Eğitmenler", exact: true }));
        await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }));
      } else if (form === "class" || form === "room") {
        await activate(page.getByRole("tab", { name: "Dersler ve salonlar", exact: true }));
        await activate(
          page.getByRole("button", {
            name: form === "room" ? "Salon ekle" : "Ders türü ekle",
            exact: true,
          }),
        );
      } else if (form === "closure") {
        await activate(page.getByRole("tab", { name: "Kapanışlar", exact: true }));
        await activate(page.getByRole("button", { name: "Kapanış ekle", exact: true }));
      } else {
        await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
        await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }));
      }
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      if (form === "instructor")
        await expect(dialog.getByRole("textbox", { name: "Ad soyad", exact: true })).toBeEditable();
      if (form === "agreement")
        await expect(
          dialog.getByRole("textbox", { name: "Para birimi (ISO 4217)", exact: true }),
        ).toHaveValue("TRY");
      if (form === "closure")
        await expect(dialog.getByText(/Europe\/Istanbul merkez saat dilimine/)).toBeVisible();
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
  expect(state.writes).toHaveLength(0);
  expect(errors).toEqual([]);
  await writeFile(
    ".tmp/e12-final-source-layout.json",
    JSON.stringify({ layout, pageErrors: errors, writes: state.writes.length }, null, 2),
  );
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
  await activate(page.getByRole("tab", { name: "Dersler ve salonlar", exact: true }));
  await expect(page.getByRole("button", { name: "Salon ekle", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Ana salon", exact: true })).toBeVisible();
  await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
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
  const lesson = {
    id: "019a7b00-0000-7000-8000-000000000611",
    type: "session" as const,
    center_id: studioIds.center,
    title: state.lessons[0]!.name,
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
  await expect(teachers.getByText("Başlangıç grubu", { exact: true })).toBeVisible();
  await expect(teachers.getByText("1", { exact: true })).toBeVisible();
  await activate(page.getByRole("radio", { name: "Pasif", exact: true }));
  await expect(page.getByText("0 eğitmen gösteriliyor, 1 aktif", { exact: true })).toBeVisible();
  await activate(page.getByRole("tab", { name: "Dersler ve salonlar", exact: true }));
  const classes = grid("Ders türleri");
  await expect(classes.getByText("Örnek Eğitmen", { exact: true })).toBeVisible();
  await expect(grid("Salonlar").getByText("Başlangıç grubu", { exact: true })).toBeVisible();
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
  await activate(page.getByRole("tab", { name: "Anlaşmalar", exact: true }));
  await activate(page.getByText("Anlaşma yok", { exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#agreement-person")).toHaveValue(studioIds.instructor);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});
