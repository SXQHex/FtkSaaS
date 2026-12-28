import { expectCompletion } from "./completion.js";
import { clickWorkspaceLink } from "./auth-fixture.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import { scanAccessibility } from "./accessibility.js";
import {
  mockStudio,
  openStudio,
  selectStudioAvailabilityResource,
  studioIds,
} from "./studio-fixture.js";

for (const mode of ["Tek seans", "Haftalık seri"] as const) {
  test(`Studio suggestions prefill ${mode} and preserve explicitly edited values`, async ({
    page,
  }) => {
    const state = await mockStudio(page);
    const secondaryRoom = "019a7b00-0000-7000-8000-000000000056";
    if (mode === "Tek seans") {
      state.disciplineDefaults.duration = 65;
      state.disciplineDefaults.roomId = studioIds.room;
      state.rooms.push({
        id: secondaryRoom,
        name: "Küçük salon",
        capacity: 12,
        active: true,
        version: 1,
      });
    }
    await openStudio(page);
    await clickWorkspaceLink(page, "Ders programı");
    await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
    const panel = page.getByRole("dialog");
    const modeControl = panel.getByRole("radio", { name: mode, exact: true });
    if (!(await modeControl.isChecked())) await activate(modeControl);
    const lesson = panel.locator("#schedule-create-class");
    const duration = panel.locator("#schedule-create-duration");
    const room = panel.locator("#schedule-create-room");
    await lesson.selectOption(studioIds.lesson);
    await expect(duration).toHaveValue(mode === "Tek seans" ? "65" : "50");
    await expect(room).toHaveValue(studioIds.room);
    await duration.fill("75");
    if (mode === "Tek seans") await room.selectOption(secondaryRoom);
    await lesson.selectOption("");
    await lesson.selectOption(studioIds.lesson);
    await expect(duration).toHaveValue("75");
    if (mode === "Tek seans") await expect(room).toHaveValue(secondaryRoom);
    expect(state.writes).toHaveLength(0);
  });
}

test("Studio resource: a class rename preserves its enabled waitlist without resending its flag", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.lessons[0]!.waitlist = true;
  await openStudio(page);
  await activate(page.getByRole("tab", { name: "Dersler ve salonlar", exact: true }));
  await activate(page.getByRole("button", { name: "Başlangıç grubu", exact: true }));
  const dialog = page.getByRole("dialog");
  const name = dialog.locator("#class-name");
  await expect(name).toBeEditable();
  await name.fill("Yenilenen grup adı");
  await activate(dialog.getByRole("button", { name: "Kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]!.payload).toMatchObject({
    class_id: studioIds.lesson,
    expected_version: 4,
    name: "Yenilenen grup adı",
    external_open: false,
  });
  expect(state.writes[0]!.payload).not.toHaveProperty("waitlist_enabled");
  expect(state.lessons[0]).toMatchObject({ waitlist: true, version: 5 });
  expect(state.effects).toEqual(["class_save_v1"]);
});

test("Studio resource: split availability retries only the unknown step and preserves another period", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const old = {
    id: "019a7b00-0000-7000-8000-000000000030",
    personId: studioIds.instructor,
    version: 6,
    active: true,
    rule: {
      weekdays: [5] as [number, ...number[]],
      local_start: "10:00:00",
      local_end: "12:00:00",
      valid_from: "2025-01-01",
      valid_until: "2026-01-01",
    },
  };
  state.rules.push(structuredClone(old));
  await openStudio(page);
  await activate(page.getByRole("tab", { name: "Uygunluk", exact: true }));
  await page.locator("#availability-instructor").selectOption(studioIds.instructor);
  await activate(page.getByRole("button", { name: "Dönem işlemleri", exact: true }));
  await activate(page.getByRole("menuitem", { name: "1 Kas 2026 – Bitiş yok", exact: true }));
  const monday = page.locator('input[id^="availability-monday-"][id$="-from"]');
  await expect(monday).toHaveValue("18:00");
  await monday.fill("19:00:00");
  state.nextWrite = "unknown";
  await activate(page.getByRole("button", { name: "Kaydet", exact: true }));
  const retry = page.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(page.locator("#availability-instructor")).toBeDisabled();
  await expect(page.getByRole("region", { name: "Stüdyo bölümleri", exact: true })).toHaveAttribute(
    "tabindex",
    "0",
  );
  expect((await scanAccessibility(page, "studio-availability-unknown-step")).violations).toEqual(
    [],
  );
  await activate(retry);
  await expectCompletion(page, "Uygunluk kaydedildi");
  expect(state.writes).toHaveLength(3);
  expect(state.writes[0]!.key).toBe(state.writes[1]!.key);
  expect(state.writes[2]!.key).not.toBe(state.writes[0]!.key);
  expect(state.effects).toEqual(["availability_save_v1", "availability_save_v1"]);
  expect(state.rules.find((rule) => rule.id === old.id)).toEqual(old);
  expect(state.rules.find((rule) => rule.id === studioIds.availability)).toMatchObject({
    version: 4,
    rule: { weekdays: [3], local_start: "18:00:00" },
  });
  expect(state.rules.at(-1)).toMatchObject({
    version: 1,
    rule: { weekdays: [1], local_start: "19:00:00" },
  });
});

test("Studio room availability preserves its resource across a lost acknowledgement and source reload", async ({
  page,
}) => {
  const state = await mockStudio(page);
  const originalInstructorRules = structuredClone(state.rules);
  const ruleId = "019a7b00-0000-7000-8000-000000000096";
  let roomRule: Record<string, unknown> | undefined;
  const writes: Record<string, unknown>[] = [];
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const operation = new URL(route.request().url()).pathname.split("/").at(-1),
      request = route.request().postDataJSON();
    const send = (data: unknown) =>
      route.fulfill({ json: { ok: true, data, trace_id: studioIds.role } });
    if (
      operation === "management_state_get_v1" &&
      request.operation === "availability_save_v1" &&
      request.selector.key.resource?.kind === "room"
    ) {
      expect(request.selector.key.resource.id).toBe(studioIds.room);
      return send({
        items: roomRule
          ? [
              {
                operation: "availability_save_v1",
                exists: true,
                state: "active",
                entity: { type: "availability_rules", id: ruleId },
                versions: [{ entity: { type: "availability_rules", id: ruleId }, version: 1 }],
                current: {
                  operation: "availability_save_v1",
                  values: {
                    resource: { kind: "room", id: studioIds.room },
                    rule_id: ruleId,
                    rule: roomRule,
                  },
                },
              },
            ]
          : [],
        next_cursor: null,
      });
    }
    if (operation === "availability_save_v1" && request.resource.kind === "room") {
      expect(request.resource.id).toBe(studioIds.room);
      expect(request).not.toHaveProperty("rule_id");
      expect(request).not.toHaveProperty("expected_version");
      writes.push(request);
      if (writes.length === 1) {
        roomRule = structuredClone(request.rule);
        return route.abort();
      }
      expect(request.operation_key).toBe(writes[0]!.operation_key);
      expect(request.rule).toEqual(roomRule);
      return send({
        primary_id: ruleId,
        operation_id: studioIds.role,
        version: 1,
        replayed: true,
        related: [],
      });
    }
    return route.fallback();
  });
  await openStudio(page);
  const resource = await selectStudioAvailabilityResource(page, `room:${studioIds.room}`);
  await activate(page.getByRole("button", { name: "Dönem işlemleri", exact: true }));
  await activate(page.getByRole("menuitem", { name: "Yeni dönem", exact: true }));
  const period = page.getByRole("dialog", { name: "Yeni dönem", exact: true });
  await period.locator("#availability-valid-from").fill("2026-11-16");
  await period.locator("#availability-valid-until").fill("2026-11-30");
  await activate(period.getByRole("button", { name: "Saatleri ayarla", exact: true }));
  await activate(page.getByRole("switch", { name: "Pazartesi", exact: true }), "Space");
  await expect(page.getByRole("switch", { name: "Pazartesi", exact: true })).toBeChecked();
  await activate(page.getByRole("button", { name: "Saat aralığı ekle", exact: true }).first());
  await page.locator('input[id^="availability-monday-"][id$="-from"]').fill("11:00:00");
  await page.locator('input[id^="availability-monday-"][id$="-to"]').fill("12:00:00");
  await activate(page.getByRole("button", { name: "Kaydet", exact: true }));
  const retry = page.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(resource).toBeDisabled();
  await activate(retry);
  await expectCompletion(page, "Uygunluk kaydedildi");
  expect(writes).toHaveLength(2);
  expect(state.rules).toEqual(originalInstructorRules);
  expect(state.writes).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate("document.documentElement.scrollWidth > innerWidth")).toBe(false);
  expect((await scanAccessibility(page, "room-availability-saved-mobile")).violations).toEqual([]);
  await resource.selectOption(studioIds.instructor);
  await activate(page.getByRole("button", { name: "Dönem işlemleri", exact: true }));
  await activate(page.getByRole("menuitem", { name: "1 Kas 2026 – Bitiş yok", exact: true }));
  await expect(page.locator('input[id^="availability-monday-"][id$="-from"]')).toHaveValue("18:00");
  expect(writes).toHaveLength(2);
});

test("Studio availability: Monday is all day by default and optional hours fit on mobile", async ({
  page,
}) => {
  const state = await mockStudio(page);
  state.rules[0]!.rule = {
    weekdays: [1],
    local_start: "00:00:00",
    local_end: "24:00:00",
    valid_from: "2026-11-14",
    valid_until: null,
  };
  await openStudio(page);
  await page.setViewportSize({ width: 320, height: 900 });
  await selectStudioAvailabilityResource(page, studioIds.instructor);
  await expect(
    page.locator("#availability-period, #availability-valid-from, #availability-valid-until"),
  ).toHaveCount(0);
  const monday = page.getByRole("switch", { name: "Pazartesi", exact: true });
  await expect(monday).toBeChecked();
  const mondayRow = page.locator("#availability-monday").locator("..");
  await expect(mondayRow.getByText("Tüm gün · 00:00–24:00", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Pazartesi Başlangıç", exact: true })).toHaveCount(
    0,
  );
  const save = page.getByRole("button", { name: "Kaydet", exact: true });
  await expect(save).toBeDisabled();
  const menu = page.getByRole("button", { name: "Dönem işlemleri", exact: true });
  const retire = page.getByRole("button", { name: "Kalıcı kuralı kapat", exact: true });
  await expect(retire).toBeEnabled();
  const [menuBox, retireBox] = await Promise.all([menu.boundingBox(), retire.boundingBox()]);
  expect(menuBox!.y).toBe(retireBox!.y);
  const formBox = await page
    .getByRole("form", { name: "Haftalık uygunluk", exact: true })
    .boundingBox();
  expect(retireBox!.x + retireBox!.width).toBeLessThanOrEqual(formBox!.x + formBox!.width);
  const add = mondayRow.getByRole("button", { name: "Saat aralığı ekle", exact: true });
  await activate(add);
  const start = page.getByRole("textbox", { name: "Pazartesi Başlangıç", exact: true });
  const end = page.getByRole("textbox", { name: "Pazartesi Bitiş", exact: true });
  await start.fill("09:15:30");
  await end.fill("12:00:00");
  const [startBox, endBox] = await Promise.all([start.boundingBox(), end.boundingBox()]);
  expect(startBox).not.toBeNull();
  expect(endBox).not.toBeNull();
  expect(startBox!.y).toBe(endBox!.y);
  expect(endBox!.x + endBox!.width).toBeLessThanOrEqual(320);
  for (const input of [start, end])
    expect(await input.evaluate((field) => field.scrollWidth <= field.clientWidth)).toBe(true);

  await activate(add);
  await expect(start).toHaveCount(2);
  const [firstColumn, secondColumn] = await Promise.all([
    start.first().boundingBox(),
    start.last().boundingBox(),
  ]);
  expect(firstColumn!.x).toBe(secondColumn!.x);
  expect(firstColumn!.width).toBe(secondColumn!.width);
  await start.nth(1).fill("13:00:00");
  await end.nth(1).fill("18:00:00");
  await activate(save);
  await expectCompletion(page, "Uygunluk kaydedildi");
  expect(state.writes).toHaveLength(2);
  for (const [index, [local_start, local_end]] of [
    ["09:15:30", "12:00:00"],
    ["13:00:00", "18:00:00"],
  ].entries()) {
    expect(state.writes[index]?.payload).toMatchObject({
      resource: { kind: "person", id: studioIds.instructor },
      rule: { weekdays: [1], local_start, local_end, valid_from: "2026-11-14", valid_until: null },
    });
  }
  await expect
    .poll(() =>
      state.rules
        .filter((rule) => rule.personId === studioIds.instructor)
        .map(({ rule }) => [rule.local_start, rule.local_end]),
    )
    .toEqual([
      ["09:15:30", "12:00:00"],
      ["13:00:00", "18:00:00"],
    ]);
});
