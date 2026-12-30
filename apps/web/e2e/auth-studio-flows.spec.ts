import { backendReads } from "./opening-reads.js";
import { activate, attemptOutsideDismissal } from "./device-input.js";
import { clickWorkspaceLink } from "./auth-fixture.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import { reviewStudioAccessibility } from "./studio-accessibility-review.js";
import { writeFile } from "node:fs/promises";
import { request_management_state_get_v1 } from "@ftksaas/api-contracts/validators";
import {
  mockStudio,
  mockStudioCalendar,
  openStudio,
  openStudioTab,
  openStudioClosureForm,
  studioIds,
} from "./studio-fixture.js";
import common from "../src/locales/tr/common.json" with { type: "json" };

async function newRoom(page: import("@playwright/test").Page) {
  await openStudioTab(page, "Dersler ve salonlar");
  await activate(page.getByRole("button", { name: "Salon ekle", exact: true }));
  return page.getByRole("dialog");
}

async function newRoomClosure(page: import("@playwright/test").Page) {
  const dialog = await openStudioClosureForm(page);
  await expect(dialog.getByRole("heading", { name: "Tatil ekle" })).toBeVisible();
  await activate(dialog.getByRole("radio", { name: "Salon", exact: true }));
  await dialog.locator('[name="target"]').selectOption(studioIds.room);
  await dialog.locator('[name="from"]').fill("2030-06-01");
  await dialog.locator('[name="to"]').fill("2030-06-02");
  await dialog.locator('[name="reason"]').selectOption({ label: "Bakım ya da tadilat" });
  return dialog;
}

function isRoomClosureRead(payload: unknown) {
  return (
    request_management_state_get_v1(payload) &&
    payload.org_id === studioIds.org &&
    payload.center_id === studioIds.center &&
    payload.selector.operation === "availability_exception_save_v1" &&
    !payload.selector.key.impact_interval &&
    // The center read covers every resource, this room included.
    (payload.selector.key.all_resources === true ||
      (payload.selector.key.resources ?? [payload.selector.key.resource]).some(
        (resource) => resource?.kind === "room" && resource.id === studioIds.room,
      ))
  );
}

test("Studio flow: a rejected room limit returns to the scoped resource list", async ({ page }) => {
  const state = await mockStudio(page);
  await openStudio(page);
  let attempts = 0;
  await page.route("**/functions/v1/backend-v1/room_save_v1", (route) => {
    attempts++;
    return route.fulfill({
      status: 409,
      json: {
        ok: false,
        error: {
          code: "PLAN_LIMIT_REACHED",
          retryable: false,
          trace_id: studioIds.role,
          plan_limit: { key: "rooms", unit: "count", usage: 1, threshold: 1 },
        },
      },
    });
  });
  const dialog = await newRoom(page);
  await dialog.getByRole("textbox", { name: "Salon adı", exact: true }).fill("İkinci salon");
  await dialog.getByRole("spinbutton", { name: "Kontenjan", exact: true }).fill("10");
  await activate(dialog.getByRole("button", { name: "Salonu ekle", exact: true }));
  await expect(
    dialog.getByText("Salon limiti doldu. Kullanım 1 / 1.", { exact: true }),
  ).toBeVisible();
  await activate(dialog.getByRole("link", { name: "Ders ve salonlara git", exact: true }));
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("tabpanel", { name: "Dersler ve salonlar" })).toBeVisible();
  expect(attempts).toBe(1);
  expect(state.effects).toEqual([]);
});

test("Studio flow: unknown room result replays its key once and preserves zero capacity", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  const dialog = await newRoom(page);
  await dialog
    .getByRole("textbox", { name: "Salon adı", exact: true })
    .fill("Sıfır kontenjanlı salon");
  await dialog.getByRole("spinbutton", { name: "Kontenjan", exact: true }).fill("0");
  state.nextWrite = "unknown";
  await activate(dialog.getByRole("button", { name: "Salonu ekle", exact: true }));
  const retry = dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  expect((await scanAccessibility(page, "studio-room-unknown")).violations).toEqual([]);
  await activate(retry);
  await expect(dialog).toHaveCount(0);
  const writes = state.writes.filter((write) => write.operation === "room_save_v1");
  expect(writes).toHaveLength(2);
  expect(writes[0]!.key).toBe(writes[1]!.key);
  expect(state.effects.filter((effect) => effect === "room_save_v1")).toHaveLength(1);
  expect(state.rooms.at(-1)).toMatchObject({ name: "Sıfır kontenjanlı salon", capacity: 0 });
  expect(writes[0]!.payload).not.toHaveProperty("expected_version");
});

test("Studio flow: acknowledged room never writes again after a failed summary read", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  const dialog = await newRoom(page);
  await dialog
    .getByRole("textbox", { name: "Salon adı", exact: true })
    .fill("Okuma yeniden deneme salonu");
  await dialog.getByRole("spinbutton", { name: "Kontenjan", exact: true }).fill("12");
  state.failedReads.add("management_state_get_v1");
  await activate(dialog.getByRole("button", { name: "Salonu ekle", exact: true }));
  await expect(dialog.getByText(/Değişiklik kaydedildi; güncel liste okunamadı/)).toBeVisible();
  expect(state.effects).toEqual(["room_save_v1"]);
  expect((await scanAccessibility(page, "studio-room-ack-read-failure")).violations).toEqual([]);
  state.failedReads.clear();
  const accountReadsBeforeRetry = state.native.account;
  const retryReads: string[] = [];
  const observeReadback = (request: import("@playwright/test").Request) => {
    for (const { operation, request: payload } of backendReads(request)) {
      if (operation === "account_get_v1") retryReads.push("account_get_v1");
      if (
        operation === "management_state_get_v1" &&
        typeof payload === "object" &&
        payload !== null &&
        "operation" in payload &&
        payload.operation === "room_save_v1"
      )
        retryReads.push("room_save_v1");
    }
  };
  page.on("request", observeReadback);
  await activate(dialog.getByRole("button", { name: "Listeyi yeniden yükle", exact: true }));
  await expect(dialog).toHaveCount(0);
  page.off("request", observeReadback);
  expect(state.native.account).toBeGreaterThan(accountReadsBeforeRetry);
  // The plan callback runs after these snapshot sources. Its strict account
  // read alone must not satisfy the mandatory room readback's identity check.
  const firstRoomRead = retryReads.indexOf("room_save_v1");
  expect(firstRoomRead).toBeGreaterThan(-1);
  expect(retryReads.slice(0, firstRoomRead)).toContain("account_get_v1");
  expect(state.writes).toHaveLength(1);
  await expect(
    page.getByRole("button", { name: "Okuma yeniden deneme salonu", exact: true }),
  ).toBeVisible();
});

test("Studio flow: stale room version needs an explicit fresh read and new intent", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await openStudioTab(page, "Dersler ve salonlar");
  await activate(page.getByRole("button", { name: "Ana salon", exact: true }));
  const dialog = page.getByRole("dialog");
  const name = dialog.getByRole("textbox", { name: "Salon adı", exact: true });
  await expect(name).toBeEditable();
  await expect(dialog.getByLabel("Kullanım", { exact: true })).toHaveCount(0);
  await name.fill("Yerel taslak");
  state.rooms[0]!.version = 3;
  state.rooms[0]!.name = "Sunucudaki son ad";
  await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog.getByText(/Kayıt başka bir işlemle değişti/)).toBeVisible();
  await expect(name).toHaveValue("Yerel taslak");
  await activate(dialog.getByRole("button", { name: "Güncel kaydı yükle", exact: true }));
  await expect(name).toHaveValue("Sunucudaki son ad");
  await name.fill("Son sürümle kayıt");
  await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(state.writes.map((write) => write.payload.expected_version)).toEqual([2, 3]);
  expect(new Set(state.writes.map((write) => write.key)).size).toBe(2);
  expect(state.effects).toEqual(["room_save_v1"]);
});

test("Studio flow: closure appends using the center version and inclusive local days", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  const dialog = await newRoomClosure(page);
  await expect(dialog.getByText("2 seans · 3 rezervasyon")).toBeVisible();
  await activate(dialog.getByRole("switch", { name: common.studio.notifyMembers }), "Space");
  let roomClosureReads = 0;
  page.on("request", (request) => {
    for (const read of backendReads(request))
      if (read.operation === "management_state_get_v1" && isRoomClosureRead(read.request))
        roomClosureReads++;
  });
  await activate(dialog.getByRole("button", { name: "Tatili kaydet", exact: true }));
  await activate(
    page.getByRole("alertdialog").getByRole("button", { name: "Tatili kaydet", exact: true }),
  );
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]!.payload).toMatchObject({
    expected_version: 7,
    resource: { kind: "room", id: studioIds.room },
    interval: { starts_at: "2030-05-31T21:00:00Z", ends_at: "2030-06-02T21:00:00Z" },
    session_action: "cancel",
    impact_proof: "studio-impact-7",
    notify_members: false,
  });
  expect(state.closures).toHaveLength(1);
  expect(state.effects).toEqual(["availability_exception_save_v1"]);
  expect(roomClosureReads).toBe(1);
});

test("Studio flow: a closure lists affected sessions and the events it does not cancel", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.native.timeZoneName = "America/New_York";
  await page.route("**/functions/v1/backend-v1/management_state_get_v1", (route) => {
    const payload: unknown = route.request().postDataJSON();
    if (
      !request_management_state_get_v1(payload) ||
      payload.selector.operation !== "availability_exception_save_v1" ||
      !payload.selector.key.impact_interval
    )
      return route.fallback();
    const interval = { starts_at: "2030-06-01T15:00:00Z", ends_at: "2030-06-01T16:00:00Z" };
    return route.fulfill({
      json: {
        ok: true,
        trace_id: studioIds.role,
        data: {
          items: [],
          next_cursor: null,
          as_of: "2026-11-18T12:00:00Z",
          availability_impact: {
            sessions: Array.from({ length: 7 }, (_, index) => ({
              starts_at: `2030-06-01T1${index}:00:00Z`,
              ends_at: `2030-06-01T1${index}:45:00Z`,
              session_id: `019a7b00-0000-7000-8000-00000000073${index}`,
              reservations: index + 1,
              pending_offers: 0,
              confirmed: true,
              version: 1,
            })),
            total: 9,
            reservations: 40,
            pending_offers: 0,
            events: [
              {
                ...interval,
                event_id: "019a7b00-0000-7000-8000-000000000722",
                name: "Yaz milongası",
                state: "published",
                version: 1,
              },
            ],
            events_total: 1,
            center_version: 7,
            proof: "studio-impact-7",
          },
        },
      },
    });
  });
  await openStudio(page);
  const dialog = await openStudioClosureForm(page);
  const save = dialog.getByRole("button", { name: "Tatili kaydet", exact: true });
  await dialog.locator('[name="from"]').fill("2030-06-01");
  await dialog.locator('[name="to"]').fill("2030-06-02");
  await expect(dialog.getByText("9 seans · 40 rezervasyon", { exact: true })).toBeVisible();
  await expect(dialog.getByText("1 etkinlik de etkilenir", { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog.locator('[name="reason"]').selectOption({ label: "Resmi tatil" });
  await activate(save);
  const confirm = page.getByRole("alertdialog", { name: "9 seans iptal edilsin mi?", exact: true });
  await expect(confirm.getByText("4 kişi", { exact: true })).toBeHidden();
  await activate(confirm.getByRole("button", { name: "9 seans · 40 rezervasyon", exact: true }));
  await expect(confirm.getByText("4 kişi", { exact: true })).toBeVisible();
  // The account's clock: 10:00 UTC is 06:00 in New York, 13:00 at the center.
  await expect(confirm.getByText(/06:00/)).toBeVisible();
  await expect(confirm.getByText("6 kişi", { exact: true })).toBeVisible();
  await expect(confirm.getByText("2 seans daha", { exact: true })).toBeVisible();
  await expect(confirm.getByText(common.studio.closureEventsKept, { exact: true })).toBeVisible();
  await activate(confirm.getByRole("button", { name: "1 etkinlik de etkilenir", exact: true }));
  await expect(confirm.getByText("Yaz milongası", { exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "studio-closure-impact")).violations).toEqual([]);
  await activate(confirm.getByRole("button", { name: "Vazgeç", exact: true }));
  await expect(confirm).toHaveCount(0);
  await expect(dialog.locator('[name="from"]')).toHaveValue("2030-06-01");
  await activate(dialog.getByRole("radio", { name: /Programda bırak/ }), "Space");
  await activate(save);
  await expect(
    page.getByRole("alertdialog", { name: common.studio.closureConfirmKeep, exact: true }),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("Studio flow: a closure that affects nothing is saved without a confirmation", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.impactSessions = 0;
  await openStudio(page);
  const dialog = await newRoomClosure(page);
  await expect(dialog.getByText("0 seans · 0 rezervasyon")).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Tatili kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(state.effects).toEqual(["availability_exception_save_v1"]);
});

test("Studio flow: an acknowledged closure missing from the fresh source only retries reads", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  const dialog = await newRoomClosure(page);
  let roomClosureReads = 0;
  await page.route("**/functions/v1/backend-v1/management_state_get_v1", (route) => {
    if (!isRoomClosureRead(route.request().postDataJSON())) return route.fallback();
    roomClosureReads++;
    if (roomClosureReads > 1) return route.fallback();
    return route.fulfill({
      json: {
        ok: true,
        trace_id: studioIds.role,
        data: { items: [], next_cursor: null, as_of: "2026-11-18T12:00:00Z" },
      },
    });
  });
  await activate(dialog.getByRole("button", { name: "Tatili kaydet", exact: true }));
  await activate(
    page.getByRole("alertdialog").getByRole("button", { name: "Tatili kaydet", exact: true }),
  );
  await expect(dialog.getByRole("status")).toContainText(common.studio.closureSavedUnread);
  const retry = dialog.getByRole("button", { name: common.studio.retryRead, exact: true });
  await expect(retry).toBeEnabled();
  expect(roomClosureReads).toBe(1);
  await activate(retry);
  await expect(dialog).toHaveCount(0);
  expect(roomClosureReads).toBe(2);
  expect(state.writes).toHaveLength(1);
  expect(state.effects).toEqual(["availability_exception_save_v1"]);
});

test("Studio flow: replacement terms and unknown publication never duplicates", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Keep the native timestamp stable for each document when WebKit rounds repeated reads.
    const origin = performance.timeOrigin;
    Object.defineProperty(performance, "timeOrigin", { value: origin });
  });
  const state = await mockStudio(page);
  state.roles[0]!.accountAccessGranted = true;
  state.agreements[0]!.valid.ends_at = "2029-12-31T00:00:00Z";
  const historical = structuredClone(state.agreements[0]!);
  const selectedAgreements: (string | null)[] = [];
  await mockStudioCalendar(page);
  await page.route("**/functions/v1/backend-v1/program_preview_v1", async (route) => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({
      org_id: studioIds.org,
      center_id: studioIds.center,
      class_id: studioIds.lesson,
    });
    // The browser must request native resolution instead of pinning an obsolete agreement.
    expect(request.schedule.assignments).toEqual([
      { person_id: studioIds.instructor, duty: "instructor" },
    ]);
    const current = state.agreements.length > 1 ? state.agreements.at(-1)! : null;
    selectedAgreements.push(current?.id ?? null);
    return route.fulfill({
      json: {
        ok: true,
        trace_id: studioIds.role,
        data: {
          id: "019a7b00-0000-7000-8000-000000000950",
          token: "synthetic-program-review",
          scope_hash: "synthetic-scope",
          expires_at: "2035-01-01T00:00:00Z",
          dependencies: {
            versions: current
              ? [
                  {
                    entity: { type: "instructor_agreements", id: current.id },
                    version: current.version,
                  },
                ]
              : [],
            policy_hashes: [],
            permission_hash: "synthetic-permission",
          },
          effects: [],
          blockers: current
            ? []
            : [{ code: "POLICY_NOT_CONFIGURED", retryable: false, trace_id: studioIds.role }],
          sessions: [
            {
              session_id: "019a7b00-0000-7000-8000-000000000951",
              interval: { starts_at: "2030-01-07T08:17:00Z", ends_at: "2030-01-07T08:47:00Z" },
              assignments: current
                ? [
                    {
                      person_id: studioIds.instructor,
                      duty: "instructor",
                      agreement_id: current.id,
                    },
                  ]
                : [],
            },
          ],
        },
      },
    });
  });
  async function programReview(blocked: boolean) {
    await clickWorkspaceLink(page, "Ders programı");
    await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
    const panel = page.getByRole("dialog");
    await activate(panel.getByRole("radio", { name: "Haftalık seri", exact: true }));
    await panel.locator("#schedule-create-class").selectOption(studioIds.lesson);
    await panel.locator("#schedule-create-instructor").selectOption(studioIds.instructor);
    await panel.locator("#schedule-create-room").selectOption(studioIds.room);
    await panel.locator("#schedule-create-capacity").fill("2");
    await panel.locator("#schedule-create-date").fill("2030-01-07");
    await panel.locator("#schedule-create-time").fill("11:17");
    await panel.locator("#schedule-create-duration").fill("30");
    await panel.locator("#schedule-create-weeks").fill("1");
    await activate(panel.getByRole("button", { name: "Pzt", exact: true }));
    await activate(panel.getByRole("button", { name: "Seansları önizle", exact: true }));
    if (blocked) {
      await expect(panel.getByRole("alert")).toHaveText(common.schedule.errors.configuration);
      await expect(
        panel.getByRole("button", { name: /^Seriyi oluştur \(\d+ seans\)$/ }),
      ).toHaveCount(0);
    } else {
      await expect(
        panel.getByRole("button", { name: /^Seriyi oluştur \(\d+ seans\)$/ }),
      ).toBeVisible();
      await expect(panel.getByRole("alert")).toHaveCount(0);
    }
    await activate(panel.getByRole("button", { name: "Vazgeç", exact: true }));
    await clickWorkspaceLink(page, "Eğitmenler");
  }
  await openStudio(page);
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  const documentRoot = await page.locator("html").elementHandle();
  await programReview(true);
  expect(state.writes).toHaveLength(0);
  await openStudioTab(page, "Anlaşmalar");
  await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }));
  const dialog = page.getByRole("dialog");
  const amount = dialog.getByLabel("Seans ücreti", { exact: true });
  await expect(amount).toHaveValue("125,50");
  await amount.fill("250");
  await dialog.locator("#agreement-from").fill("2030-01-01T09:00");
  await dialog.locator("#agreement-until").fill("2031-01-01T09:00");
  await dialog.locator("#agreement-reason").fill("Fixture ileri yürürlük sürümü");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await amount.fill("260");
  await amount.blur();
  await expect(amount).toHaveValue("260,00");
  state.nextWrite = "unknown";
  await activate(dialog.getByRole("button", { name: "Yeni sürümü yayınla", exact: true }));
  const retry = dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  expect((await scanAccessibility(page, "studio-agreement-unknown")).violations).toEqual([]);
  await activate(retry);
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(2);
  expect(state.writes[0]!.key).toBe(state.writes[1]!.key);
  expect(state.effects).toEqual(["instructor_agreement_publish_v1"]);
  expect(state.agreements).toHaveLength(2);
  expect(state.agreements[0]!.terms.components[0]!.amount_minor).toBe("12550");
  expect(state.agreements[1]).toMatchObject({
    supersedes_id: studioIds.agreement,
    version: 2,
    terms: { components: [{ kind: "session_fixed", amount_minor: "26000" }] },
  });
  expect(state.agreements[0]).toEqual(historical);
  await programReview(false);
  expect(selectedAgreements).toEqual([null, state.agreements[1]!.id]);
  expect(state.effects).toEqual(["instructor_agreement_publish_v1"]);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
  expect(
    await documentRoot.evaluate((root) => root === root.ownerDocument.querySelector("html")),
  ).toBe(true);
});

test("Studio flow: scoped setup distinguishes ready documents and missing confirmed delivery", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.setupStatus = {
    document_published: true,
    member_invitation_sent: false,
    as_of: "2026-11-14T12:00:00Z",
  };
  const setupRequests: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    for (const read of backendReads(request)) {
      if (read.operation !== "centers_list_v1") continue;
      const body = read.request as Record<string, unknown>;
      if (body.include_setup_status) setupRequests.push(body);
    }
  });
  await openStudio(page);
  await openStudioTab(page, "Dersler ve salonlar");
  await expect(
    page.getByText("Yürürlükte, dosyası hazır bir belge yayını var.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Bu merkezde sağlayıcı onaylı hesap daveti gönderimi yok.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62.5");
  expect(setupRequests.length).toBeGreaterThan(0);
  expect(
    setupRequests.every(
      (request) => request.org_id === studioIds.org && request.center_id === studioIds.center,
    ),
  ).toBe(true);
  expect(state.writes).toEqual([]);
});

test("Studio flow: a verified active assignment cannot submit a duplicate grant", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.accountLinked = true;
  state.roles[0]!.accountAccessGranted = true;
  await openStudio(page);
  await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
  let dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("button", { name: "Mevcut kişi", exact: true }));
  await activate(dialog.getByRole("button", { name: "Kişi ara", exact: true }));
  await dialog.locator("#existing-instructor-person").selectOption(studioIds.instructor);
  await activate(dialog.getByRole("button", { name: "Kuruluma devam et", exact: true }));
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Doğrulanmış hesaba eğitmen yetkisi bağlı", { exact: true }),
  ).toBeVisible();
  await expect(dialog.locator("#instructor-role-grant")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Bağlı hesaba rolü uygula", exact: true }),
  ).toHaveCount(0);
  expect(state.writes).toEqual([]);
  state.roles[0]!.accountAccessGranted = false;
  await activate(dialog.getByRole("button", { name: "Hesap bağını kontrol et", exact: true }));
  await expect(dialog.getByText("Görev etkin", { exact: true })).toBeVisible();
  await expect(dialog.locator("#instructor-role-grant")).toBeVisible();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  const review = await reviewStudioAccessibility(page, "studio-verified-binding-grant-label");
  expect(review.violations).toEqual([]);
  await writeFile(".tmp/e12-grant-manual-review.json", JSON.stringify(review, null, 2));
  expect(state.writes).toEqual([]);
});

test.describe("studio uses the account timezone", () => {
  test.use({ timezoneId: "Asia/Tokyo" });
  test("Studio agreement: explicit new instructor/discipline/format terms create an independent immutable version", async ({
    page,
  }) => {
    const state = await mockStudio(page);
    state.native.timeZoneName = "America/New_York";
    const original = structuredClone(state.agreements[0]);
    await openStudio(page);
    await openStudioTab(page, "Anlaşmalar");
    await activate(page.getByRole("button", { name: "Anlaşma hazırla", exact: true }));
    const panel = page.getByRole("dialog", { name: "Anlaşma hazırla", exact: true });
    await expect(panel.locator("#agreement-person")).toBeEnabled();
    await panel.locator("#agreement-person").selectOption(studioIds.instructor);
    await panel.locator("#agreement-discipline").selectOption(studioIds.discipline);
    await panel.locator("#agreement-format").selectOption("private");
    await activate(panel.getByRole("radio", { name: "Seans başı", exact: true }), "Space");
    await panel.locator("#agreement-currency").fill("TRY");
    const amount = panel.getByLabel("Seans ücreti", { exact: true });
    await amount.fill("180000");
    await panel.locator("#agreement-room-kind").selectOption("free");
    await panel.locator("#agreement-from").fill("2030-01-01T09:00");
    await expect(amount).toHaveValue("180.000,00");
    const until = panel.getByLabel("Yürürlük bitişi", { exact: true });
    const publish = panel.getByRole("button", { name: "Yeni sürümü yayınla", exact: true });
    await until.fill("2030-01-01T08:00");
    await panel.locator("#agreement-reason").fill("Kontrollü yeni özel ders anlaşması");
    await activate(publish);
    await expect(until).toHaveAccessibleDescription("Bitiş, başlangıçtan sonra olmalı.");
    await expect(until).toBeFocused();
    expect(state.writes).toHaveLength(0);

    await until.fill("2031-07-01T09:00");
    await activate(publish);
    await expect(panel).toHaveCount(0);
    expect(state.effects).toEqual(["instructor_agreement_publish_v1"]);
    expect(state.agreements).toHaveLength(2);
    expect(state.agreements[0]).toEqual(original);
    expect(state.writes[0]?.payload).toMatchObject({
      valid: { starts_at: "2030-01-01T09:00:00-05:00", ends_at: "2031-07-01T09:00:00-04:00" },
    });
    expect(state.agreements[1]).toMatchObject({
      person_id: studioIds.instructor,
      discipline_id: studioIds.discipline,
      center_id: studioIds.center,
      format: "private",
      supersedes_id: null,
      version: 1,
      valid: { starts_at: "2030-01-01T14:00:00Z", ends_at: "2031-07-01T13:00:00Z" },
      terms: {
        model: "session_fixed",
        currency: "TRY",
        components: [{ kind: "session_fixed", amount_minor: "18000000" }],
      },
    });
    await activate(page.getByRole("button", { name: /Örnek Eğitmen/ }).last());
    const saved = page.getByRole("dialog");
    await expect(saved.getByText(/^Güncel: .+ · Özel ders$/)).toBeVisible();
    await expect(saved.getByLabel("Seans ücreti", { exact: true })).toHaveValue("180.000,00");
    const other = saved.getByRole("button", { name: "Diğer koşullar", exact: true });
    await expect(other).toHaveAttribute("aria-expanded", "false");
    await activate(other);
    await saved.locator("#agreement-currency").fill("");
    await activate(other);
    await activate(saved.getByRole("button", { name: "Yeni sürümü yayınla", exact: true }));
    await expect(other).toHaveAttribute("aria-expanded", "true");
    expect(state.writes).toHaveLength(1);
  });
});
