import { clickWorkspaceLink } from "./auth-fixture.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { mockStudio, openStudio } from "./studio-fixture.js";

type Page = import("@playwright/test").Page;

/** Holds every backend read that starts after `hold()` until `release()`. */
async function holdReads(page: Page) {
  let gate: Promise<void> | undefined;
  let open = () => {};
  await page.route("**/functions/v1/**", async (route) => {
    await gate;
    await route.fallback();
  });
  return {
    hold: () => {
      gate = new Promise((resolve) => {
        open = resolve;
      });
    },
    release: () => {
      gate = undefined;
      open();
    },
  };
}

const top = async (field: import("@playwright/test").Locator) => (await field.boundingBox())!.y;

test("Studio loading: panels show the known name and values, locked, while they read", async ({
  page,
}) => {
  await mockStudio(page);
  const reads = await holdReads(page);
  await openStudio(page);
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Kaydet", exact: true });

  await clickWorkspaceLink(page, "Eğitmenler");
  const instructor = page.getByRole("button", { name: /Örnek Eğitmen/ });
  await expect(instructor).toBeVisible();
  reads.hold();
  await activate(instructor);
  await expect(dialog.getByRole("heading", { name: "Örnek Eğitmen", exact: true })).toBeVisible();
  await expect(dialog.getByText("Yükleniyor…", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/gösterilemiyor/)).toHaveCount(0);
  await expect(save).toBeDisabled();
  reads.release();
  await expect(dialog.getByLabel("Ad soyad")).toBeEditable();
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));

  await clickWorkspaceLink(page, "Salonlar ve dersler");
  const room = page.getByRole("button", { name: "Ana salon", exact: true });
  await expect(room).toBeVisible();
  reads.hold();
  await activate(room);
  await expect(dialog.getByRole("heading", { name: "Ana salon", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Kontenjan")).toHaveValue("20");
  await expect(dialog.getByLabel("Kontenjan")).toBeDisabled();
  await expect(save).toBeDisabled();
  reads.release();
  await expect(dialog.getByLabel("Kontenjan")).toBeEnabled();
  await expect(dialog.getByLabel("Kontenjan")).toHaveValue("20");
});

test("Studio loading: the text waits 400 ms and leave fields stay in place", async ({ page }) => {
  await mockStudio(page);
  const reads = await holdReads(page);
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  await expect(page.getByRole("button", { name: /Örnek Eğitmen/ })).toBeVisible();

  reads.hold();
  await activate(page.getByRole("tab", { name: "İzinler", exact: true }));
  const text = page.getByRole("tabpanel").getByText("Yükleniyor…", { exact: true }).first();
  await expect(text).toHaveCSS("animation-delay", "0.4s");
  await expect(text).toHaveCSS("animation-fill-mode", "backwards");
  reads.release();
  const add = page.getByRole("button", { name: "İzin ekle", exact: true });
  await expect(add).toBeEnabled();

  reads.hold();
  await activate(add);
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("Başlangıç", { exact: true });
  await expect(field).toBeDisabled();
  // The sheet slides sideways, so the vertical place is already final.
  const before = await top(field);
  reads.release();
  await expect(field).toBeEnabled();
  expect(await top(field)).toBe(before);
});
