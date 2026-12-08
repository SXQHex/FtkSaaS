import type {
  MemberPageSummary,
  RequestPeopleList,
  SuccessPeopleList,
} from "@ftksaas/api-contracts";
import { activate } from "./device-input.js";
import { origin } from "./auth-fixture.js";
import { lockShots } from "./lock-shot.js";
import { mockStudio, openStudio, studioIds as I } from "./studio-fixture.js";
import { expect } from "./test.js";

// Kabul kilidi: /o/$orgId/c/$centerId/people; liste özetleri okunmuş, masaüstünde ilk satırın özet
// paneli açık, mobilde yalnız liste. Özet verisi auth-people-summary.spec.ts ile aynı yayımlanmış alanlardır.
const instant = "2026-11-18T12:00:00Z";
lockShots("uyeler", {
  dark: true,
  open: async (page) => {
    await mockStudio(page);
    await page.clock.setFixedTime(new Date(instant));
    await openStudio(page);
    await page.route("**/functions/v1/backend-v1/entitlements_get_v1", (route) =>
      route.fulfill({ json: { ok: true, trace_id: I.role, data: [] } }),
    );
    await page.route("**/functions/v1/backend-v1/people_list_v1", (route) => {
      const request = route.request().postDataJSON() as RequestPeopleList;
      if (!request.include_member_summary) return route.fallback();
      const summary: MemberPageSummary = {
        as_of: instant,
        rights: { status: "available", available_credits: "5", total_credits: "8" },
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
                display_name: "Örnek Eğitmen",
                relationships: [{ kind: "student", center_id: I.center, state: "active" }],
                member_summary: summary,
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
    const summaryPanel = page.getByRole("complementary", { name: "Üye özeti", exact: true });
    if (await summaryPanel.isVisible()) {
      await activate(grid.getByRole("row", { name: /Örnek Eğitmen/ }));
      await expect(
        summaryPanel.getByRole("heading", { name: "Örnek Eğitmen", exact: true }),
      ).toBeVisible();
    }
  },
});
