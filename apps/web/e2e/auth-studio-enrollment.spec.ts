import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import {
  mockStudio,
  openStudio,
  studioIds,
  studioScheduleChoice,
  mockStudioCalendar,
} from "./studio-fixture.js";

test("Studio enrollment: unknown person creation resumes without duplicating the person", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.locator("#new-instructor-name").fill("Yeni Fixture Eğitmen");
  await dialog.locator("#new-instructor-email").fill("new-instructor@example.invalid");
  await activate(dialog.getByRole("checkbox", { name: /Başlangıç grubu/ }), "Space");
  state.nextWrite = "unknown";
  await activate(dialog.getByRole("button", { name: "Daveti gönder", exact: true }));
  const retry = dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Vazgeç", exact: true })).toBeDisabled();
  state.failedReads.add("person_get_v1");
  await activate(retry);
  const reload = dialog.getByRole("button", { name: "Listeyi yeniden yükle", exact: true });
  await expect(reload).toBeVisible();
  state.failedReads.delete("person_get_v1");
  await activate(reload);
  await expect(
    page.getByRole("dialog").getByText("Yeni Fixture Eğitmen", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Hesap daveti gönder", exact: true }),
  ).toBeEnabled();
  expect(
    state.people.filter((person) => person.display_name === "Yeni Fixture Eğitmen"),
  ).toHaveLength(1);
  expect(state.writes).toHaveLength(2);
  expect(state.writes[0]!.key).toBe(state.writes[1]!.key);
  expect(state.effects).toEqual(["person_create_v1"]);
  expect(state.roles).toHaveLength(1);
});

test("Studio enrollment: queued invitation grants no access until link and explicit role approval", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-18T08:00:00Z"));
  const state = await mockStudio(page);
  await mockStudioCalendar(page);
  const foreign = {
    center_id: "019a7b00-0000-7000-8000-000000000901",
    kind: "instructor" as const,
    state: "active" as const,
  };
  state.people[0]!.relationships!.push(foreign);
  state.roles[0]!.accountAccessGranted = false;
  await openStudio(page);
  const lifetime = await page.evaluate("performance.timeOrigin");
  await studioScheduleChoice(page, studioIds.instructor, false);
  await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
  let dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("button", { name: "Mevcut kişi", exact: true }));
  await activate(dialog.getByRole("button", { name: "Kişi ara", exact: true }));
  await dialog.locator("#existing-instructor-person").selectOption(studioIds.instructor);
  await activate(dialog.getByRole("button", { name: "Kuruluma devam et", exact: true }));
  dialog = page.getByRole("dialog");
  await activate(dialog.getByRole("button", { name: "Hesap daveti gönder", exact: true }));
  await expect(dialog.getByText("Davet gönderim işi bekliyor.", { exact: true })).toBeVisible();
  expect(state.roles[0]!.accountAccessGranted).toBe(false);
  expect(state.effects).toEqual(["account_access_send_v1"]);
  await expect(dialog.locator("#instructor-role-grant")).toHaveCount(0);
  state.accountLinked = true;
  await activate(dialog.getByRole("button", { name: "Hesap bağını kontrol et", exact: true }));
  const approval = dialog.getByRole("checkbox");
  await expect(approval).not.toBeChecked();
  await activate(approval, "Space");
  await activate(dialog.getByRole("button", { name: "Bağlı hesaba rolü uygula", exact: true }));
  await expect(page.getByRole("dialog").locator("#instructor-name")).toBeEditable();
  expect(state.effects).toEqual(["account_access_send_v1", "role_assign_v1"]);
  expect(state.roles).toHaveLength(1);
  expect(state.roles[0]).toMatchObject({ accountAccessGranted: true, version: 3 });
  await activate(page.getByRole("dialog").getByRole("button", { name: "Vazgeç", exact: true }));
  await studioScheduleChoice(page, studioIds.instructor, true);
  expect(state.people[0]!.relationships).toContainEqual(foreign);
  expect(await page.evaluate("performance.timeOrigin")).toBe(lifetime);
});

test("Studio enrollment: the chosen lesson is applied when the instructor accepts the invitation", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  const send = dialog.getByRole("button", { name: "Daveti gönder", exact: true });
  const lesson = dialog.getByRole("checkbox", { name: /Başlangıç grubu/ });
  const name = dialog.locator("#new-instructor-name");
  const email = dialog.locator("#new-instructor-email");
  await expect(send).toBeDisabled();
  await name.fill("   ");
  await expect(name).toHaveAccessibleDescription("Ad gir.");
  await name.fill("Yeni Fixture Eğitmen");
  await email.fill("adres");
  await expect(email).toHaveAccessibleDescription("Geçerli bir e-posta adresi gir.");
  await email.fill("new-instructor@example.invalid");
  await expect(email).toHaveAccessibleDescription("");
  await activate(lesson, "Space");
  await activate(lesson, "Space");
  await expect(lesson).toHaveAccessibleDescription("En az bir ders seç.");
  await expect(send).toBeDisabled();
  expect(state.writes).toEqual([]);
  await activate(lesson, "Space");
  await expect(lesson).toHaveAccessibleDescription("");
  await activate(send);
  await expect(dialog).toHaveCount(0);
  expect(state.effects).toEqual(["person_create_v1", "account_access_send_v1"]);
  const person = state.people.find((person) => person.display_name === "Yeni Fixture Eğitmen")!;
  expect(state.roles.some((role) => role.personId === person.id)).toBe(false);
  const preconfigured = {
    ...state.rules[0]!,
    id: "019a7b00-0000-7000-8000-000000000089",
    personId: person.id,
  };
  state.rules.push(preconfigured);
  expect(
    state.writes.find((write) => write.operation === "account_access_send_v1")?.payload,
  ).toMatchObject({ instructor_class_ids: [studioIds.lesson] });
  expect(state.assignments.some((assignment) => assignment.personId === person.id)).toBe(false);
  state.acceptInstructorInvitation(person.id);
  await page.reload();
  await activate(page.getByRole("button", { name: /Yeni Fixture Eğitmen/ }));
  await expect(lesson).toBeChecked();
  expect(state.effects).toEqual(["person_create_v1", "account_access_send_v1"]);
  expect(state.rules.filter((rule) => rule.personId === person.id)).toEqual([preconfigured]);
  expect(state.assignments).toContainEqual(
    expect.objectContaining({ personId: person.id, classId: studioIds.lesson, active: true }),
  );
});

test("Studio enrollment: an uncertain invitation retries only the same delivery", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
  const dialog = page.getByRole("dialog");
  await dialog.locator("#new-instructor-name").fill("Yeni Fixture Eğitmen");
  await dialog.locator("#new-instructor-email").fill("new-instructor@example.invalid");
  await activate(dialog.getByRole("checkbox", { name: /Başlangıç grubu/ }), "Space");
  state.unknownOperation = "account_access_send_v1";
  await activate(dialog.getByRole("button", { name: "Daveti gönder", exact: true }));
  const retry = dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true });
  await expect(retry).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Kapat", exact: true }).last()).toBeDisabled();
  await activate(retry);
  await expect(dialog).toHaveCount(0);
  expect(state.writes.map((write) => write.operation)).toEqual([
    "person_create_v1",
    "account_access_send_v1",
    "account_access_send_v1",
  ]);
  expect(state.writes[1]!.key).toBe(state.writes[2]!.key);
  expect(state.effects).toEqual(["person_create_v1", "account_access_send_v1"]);
});

test("Studio enrollment: a new instructor is available all day without a saved rule", async ({
  page,
}) => {
  const state = await mockStudio(page);
  await openStudio(page);
  const dialog = page.getByRole("dialog");
  await activate(page.getByRole("button", { name: "Eğitmen ekle", exact: true }));
  await dialog.locator("#new-instructor-name").fill("Tam Gün Fixture");
  await dialog.locator("#new-instructor-email").fill("full-week@example.invalid");
  await activate(dialog.getByRole("checkbox", { name: /Başlangıç grubu/ }), "Space");
  await activate(dialog.getByRole("button", { name: "Daveti gönder", exact: true }));
  await expect(dialog).toHaveCount(0);
  const person = state.people.find((item) => item.display_name === "Tam Gün Fixture")!;
  expect(state.rules.filter((rule) => rule.personId === person.id)).toEqual([]);
  state.acceptInstructorInvitation(person.id);
  await page.reload();
  expect(state.writes.map((write) => write.operation)).toEqual([
    "person_create_v1",
    "account_access_send_v1",
  ]);
  expect(state.rules.filter((rule) => rule.personId === person.id)).toEqual([]);
  await activate(page.getByRole("tab", { name: "Uygunluk", exact: true }));
  await page.locator("#availability-instructor").selectOption(person.id);
  await expect(page.getByRole("switch", { checked: true })).toHaveCount(7);
  await expect(page.getByRole("heading", { name: "Programa etkisi", exact: true })).toHaveCount(0);
});
