import { expectCompletion } from "./completion.js";
import { activate, attemptOutsideDismissal } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import { assertLayoutFit, readLayoutFit } from "./layout.js";
import {
  mockStudio,
  openStudio,
  openStudioTab,
  selectStudioAvailabilityResource,
  studioIds as I,
} from "./studio-fixture.js";
import common from "../src/locales/tr/common.json" with { type: "json" };

async function openFirstRuleRetirement(page: import("@playwright/test").Page) {
  await selectStudioAvailabilityResource(page, I.instructor);
  await activate(page.getByRole("button", { name: "Kalıcı kuralı kapat", exact: true }));
  await activate(page.getByRole("menuitem").filter({ hasText: /18:00/ }));
  return page.getByRole("alertdialog");
}

for (const code of ["FORBIDDEN", "NOT_FOUND"] as const) {
  test(`Studio keeps an acknowledged retirement recoverable after ${code} and hides old rule details`, async ({
    page,
  }) => {
    const state = await mockStudio(page);
    let denyReadback = true;
    await page.route("**/functions/v1/backend-v1/management_state_get_v1", async (route) => {
      const input = route.request().postDataJSON() as { selector?: { key?: { rule_id?: string } } };
      if (
        denyReadback &&
        input.selector?.key?.rule_id === state.rules[0]?.id &&
        state.writes.some(({ payload }) => payload.action === "retire")
      ) {
        denyReadback = false;
        await route.fulfill({
          json: { ok: false, error: { code, retryable: false, trace_id: I.org } },
        });
      } else await route.fallback();
    });
    await openStudio(page);
    const dialog = await openFirstRuleRetirement(page);
    await expect(dialog.getByText(/Pazartesi, Çarşamba/)).toBeVisible();
    await dialog.getByLabel("İşlem gerekçesi", { exact: false }).fill("Kural artık kullanılmıyor");
    await activate(dialog.getByRole("button", { name: "Kalıcı kuralı kapat", exact: true }));
    const retry = dialog.getByRole("button", { name: "Listeyi yeniden yükle", exact: true });
    await expect(retry).toBeVisible();
    await expect(dialog.getByText(/Pazartesi, Çarşamba/)).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Kalıcı kuralı kapat", exact: true }),
    ).toBeDisabled();
    const viewport = page.viewportSize()!;
    try {
      await page.setViewportSize({ width: 320, height: 480 });
      await expect(async () => assertLayoutFit(await readLayoutFit(page))).toPass({
        timeout: 5_000,
      });
      await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
    } finally {
      await page.setViewportSize(viewport);
    }

    await activate(retry);
    await expectCompletion(page, "Uygunluk kuralı kapatıldı", dialog);
    expect(state.writes.filter(({ payload }) => payload.action === "retire")).toHaveLength(1);
    expect(state.rules[0]?.active).toBe(false);
  });
}

test("Studio lifecycle: explicit last-rule retirement, same-key recovery, versioned closure cancellation and AA", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const closureId = "019a7b00-0000-7000-8000-000000000050";
  state.closures.push({
    id: closureId,
    state: "active",
    resource: { kind: "room", id: I.room },
    interval: { starts_at: "2026-11-20T00:00:00Z", ends_at: "2026-11-21T00:00:00Z" },
  });
  const originalRule = structuredClone(state.rules[0]!.rule);
  const originalClosure = structuredClone(state.closures[0]!.interval);
  await openStudio(page);
  const dialog = await openFirstRuleRetirement(page);
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeFocused();
  await expect(dialog.getByText(/Pazartesi, Çarşamba/)).toBeVisible();
  await dialog.getByLabel("İşlem gerekçesi", { exact: false }).fill("Son kural kontrollü kapatma");
  state.nextWrite = "unknown";
  await activate(dialog.getByRole("button", { name: "Kalıcı kuralı kapat", exact: true }));
  await expect(dialog.getByRole("button", { name: /Aynı isteği/ })).toBeVisible();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  await activate(dialog.getByRole("button", { name: /Aynı isteği/ }));
  await expectCompletion(page, "Uygunluk kuralı kapatıldı", dialog);
  const retireWrites = state.writes.filter((write) => write.payload.action === "retire");
  expect(retireWrites).toHaveLength(2);
  expect(retireWrites[0]?.key).toBe(retireWrites[1]?.key);
  expect(state.rules[0]?.version).toBe(4);
  expect(state.rules[0]?.active).toBe(false);
  expect(state.rules[0]?.rule).toEqual(originalRule);
  expect((await scanAccessibility(page, "studio-retired-rule-result")).violations).toEqual([]);
  await expect(page.getByRole("button", { name: "Kalıcı kuralı kapat", exact: true })).toHaveCount(
    0,
  );
  await openStudioTab(page, "Çalışma günleri ve tatiller");
  const row = page
    .getByRole("grid", { name: "Tatiller", exact: true })
    .getByRole("row")
    .filter({ hasText: /20 Kas 2026/ });
  await activate(row.getByRole("button"));
  await activate(
    page.getByRole("dialog").getByRole("button", { name: "Tatili iptal et", exact: true }),
  );
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeFocused();
  await dialog.getByLabel("İşlem gerekçesi", { exact: false }).fill("Tatil kontrollü iptal");
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
  expect((await scanAccessibility(page, "studio-cancel-closure-mobile-dark")).violations).toEqual(
    [],
  );
  await activate(dialog.getByRole("button", { name: "Tatili iptal et", exact: true }));
  await expectCompletion(page, "Tatil kaldırıldı", dialog);
  const cancelWrites = state.writes.filter((write) => write.payload.action === "cancel");
  expect(cancelWrites).toHaveLength(1);
  expect(cancelWrites[0]?.payload.expected_version).toBe(7);
  expect(state.centerVersion).toBe(8);
  expect(state.closures[0]?.state).toBe("cancelled");
  expect(state.closures[0]?.interval).toEqual(originalClosure);
  await expect(
    page
      .getByRole("grid", { name: "Tatiller", exact: true })
      .getByText("İptal edildi", { exact: true }),
  ).toBeVisible();
  expect(state.effects.filter((operation) => operation === "session_cancel_apply_v1")).toHaveLength(
    0,
  );
});

for (const decision of ["approve", "reject"] as const) {
  test(`Studio makes a versioned manager decision to ${decision} pending instructor leave`, async ({
    page,
  }) => {
    const state = await mockStudio(page);
    const id = "019a7b00-0000-7000-8000-000000000050";
    const resource = { kind: "person" as const, id: I.instructor };
    const interval = { starts_at: "2030-06-01T10:00:00Z", ends_at: "2030-06-01T14:00:00Z" };
    state.closures.push({ id, state: "pending", resource, interval });
    await openStudio(page);
    await openStudioTab(page, "İzinler");
    const grid = page.getByRole("grid", { name: "İzinler", exact: true });
    const pending = grid.getByRole("row").filter({ hasText: common.studio.pending });
    await activate(pending.getByRole("button"));
    const action =
      decision === "approve"
        ? common.studio.lifecycle.approveLeave
        : common.studio.lifecycle.rejectLeave;
    await activate(page.getByRole("dialog").getByRole("button", { name: action, exact: true }));
    const dialog = page.getByRole("alertdialog");
    await dialog.getByLabel("İşlem gerekçesi", { exact: false }).fill("İzin talebi incelendi");
    await activate(dialog.getByRole("button", { name: action, exact: true }));
    await expectCompletion(
      page,
      decision === "approve"
        ? common.studio.completed.leaveApproved
        : common.studio.completed.leaveRejected,
      dialog,
    );
    expect(state.writes.map(({ payload }) => payload)).toEqual([
      expect.objectContaining({
        action: decision,
        expected_version: 7,
        resource,
        exception_id: id,
      }),
    ]);
    await expect(pending).toHaveCount(0);
    await expect(
      grid.getByText(decision === "approve" ? common.studio.active : common.studio.leaveRejected, {
        exact: true,
      }),
    ).toBeVisible();
    expect(state.closures[0]?.interval).toEqual(interval);
    if (decision === "approve") {
      const cancel = { name: common.studio.leave.cancel, exact: true };
      await activate(grid.getByRole("row").nth(1).getByRole("button"));
      await activate(page.getByRole("dialog").getByRole("button", cancel));
      await expect(dialog).toContainText(common.studio.leave.cancelDescription);
      await dialog.getByLabel("İşlem gerekçesi", { exact: false }).fill("İzin geri alındı");
      await activate(dialog.getByRole("button", cancel));
      await expectCompletion(page, common.studio.completed.leaveCancelled, dialog);
      expect(state.closures[0]?.state).toBe("cancelled");
    }
  });
}
