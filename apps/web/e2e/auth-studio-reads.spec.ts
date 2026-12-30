import { clickWorkspaceLink } from "./auth-fixture.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { backendReads } from "./opening-reads.js";
import { returnToStalePage } from "./stale-return.js";
import { mockStudio, openStudio, studioIds } from "./studio-fixture.js";

type Page = import("@playwright/test").Page;

/** Management reads by selector, everything else by operation; `alone` were sent outside the gathered request. */
function watchReads(page: Page) {
  const reads: { name: string; alone: boolean }[] = [];
  page.on("request", (request) => {
    const alone = !request.url().endsWith("/page_reads_get_v1");
    for (const { operation, request: body } of backendReads(request))
      reads.push({
        name:
          operation === "management_state_get_v1"
            ? (body as { operation: string }).operation
            : operation,
        alone,
      });
  });
  return reads;
}

test("Studio reads: a failed refresh keeps the lists, closes adding and repeats from the list title", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  const instructor = page.getByRole("button", { name: /Örnek Eğitmen/ });
  const add = page.getByRole("button", { name: "Eğitmen ekle", exact: true });
  const retry = page
    .getByRole("tabpanel")
    .getByRole("button", { name: "Yeniden dene", exact: true });
  await expect(instructor).toBeVisible();
  await expect(add).toBeEnabled();

  state.failedReads.add("management_state_get_v1");
  await returnToStalePage(page);
  await expect(retry).toBeVisible();
  await expect(instructor).toBeVisible();
  await expect(add).toBeDisabled();
  await expect(page.getByRole("alert")).toHaveCount(0);

  state.failedReads.delete("management_state_get_v1");
  await activate(retry);
  await expect(retry).toHaveCount(0);
  await expect(add).toBeEnabled();
});

test("Studio reads: panels open through the gathered request and repeat one temporary failure", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  await expect(page.getByRole("button", { name: /Örnek Eğitmen/ })).toBeVisible();
  const reads = watchReads(page);
  state.failedReads.add("management_state_get_v1");
  await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }));
  await expect.poll(() => reads.length).toBe(1);
  state.failedReads.delete("management_state_get_v1");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Kaydet", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Ad soyad")).toBeEditable();
  expect(reads).toEqual([
    { name: "role_assign_v1", alone: false },
    { name: "role_assign_v1", alone: false },
    { name: "class_save_v1", alone: false },
  ]);
});

test("Studio reads: a return to the hours tab shows them without another request", async ({
  page,
}) => {
  await mockStudio(page);
  await openStudio(page);
  await clickWorkspaceLink(page, "Eğitmenler");
  const reads = watchReads(page);
  const hours = () => reads.filter(({ name }) => name === "availability_save_v1");
  await activate(page.getByRole("tab", { name: "Uygunluk", exact: true }));
  await expect(page.locator("#availability-instructor")).toHaveValue(studioIds.instructor);
  await expect(page.getByRole("button", { name: "Dönem işlemleri", exact: true })).toBeVisible();
  expect(hours()).toEqual([{ name: "availability_save_v1", alone: false }]);
  await activate(page.getByRole("tab", { name: "Eğitmenler", exact: true }));
  await activate(page.getByRole("tab", { name: "Uygunluk", exact: true }));
  await expect(page.getByRole("button", { name: "Dönem işlemleri", exact: true })).toBeVisible();
  expect(hours()).toHaveLength(1);
});
