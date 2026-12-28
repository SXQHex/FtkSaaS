import type { InstructorOffer } from "@ftksaas/api-contracts";
import type { Page } from "@playwright/test";
import { test, expect } from "./test.js";
import { activate } from "./device-input.js";
import { mockSessionDetail, sessionIds as S } from "./session-detail-fixture.js";
import { initialAgreement, studioIds as I } from "./studio-fixture.js";
import { origin } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";

async function setup(page: Page, self = false, custom: boolean | "fixed" = false) {
  const f = await mockSessionDetail(page, {
    instructor: self,
    centerManager: !self,
    openDetail: false,
  });
  const session = f.session;
  session.instructor_required = true;
  session.assignments = [];
  const offer: InstructorOffer = {
    id: "019a7b00-0000-7000-8000-000000000974",
    version: 1,
    state: "pending",
    created_at: new Date().toISOString(),
    decided_at: null,
    discipline_id: I.discipline,
    format: "group",
    terms: initialAgreement.terms,
    agreement_id: I.agreement,
    person_id: I.instructor,
    replaces_person_id: null,
    sessions: [
      {
        session_id: S.session,
        starts_at: session.starts_at,
        ends_at: session.ends_at,
        capacity: 12,
        class_id: session.class_id,
        room_ids: [I.room],
        origin_class_assignment_id: null,
      },
    ],
  };
  const items: InstructorOffer[] = self ? [offer] : [];
  const writes: Record<string, unknown>[] = [];
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = route.request().url().split("/").at(-1);
    if (
      !op ||
      ![
        "instructor_offer_send_v1",
        "instructor_offers_list_v1",
        "instructor_offer_decide_v1",
        "session_assignment_set_v1",
      ].includes(op)
    )
      return route.fallback();
    const r = route.request().postDataJSON();
    expect(r).toMatchObject({ org_id: I.org, center_id: I.center });
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.role } });
    if (op === "instructor_offers_list_v1") {
      expect(r).toMatchObject(self ? { person_id: I.instructor } : { session_id: S.session });
      return send({
        items,
        total_count: items.length,
        next_cursor: null,
        as_of: new Date().toISOString(),
      });
    }
    writes.push(r);
    expect(r.person_id).toBe(I.instructor);
    if (op === "instructor_offer_send_v1") {
      if (custom === "fixed") {
        expect(r).toMatchObject({
          sessions: [{ session_id: S.session, expected_version: 3 }],
          terms: {
            model: "session_fixed",
            currency: "TRY",
            components: [{ kind: "session_fixed", amount_minor: items.length ? "72500" : "45050" }],
            room_fee: { kind: "free", order: "after_instructor_share" },
          },
        });
        expect(r).not.toHaveProperty("agreement_id");
        const sent: InstructorOffer = {
          ...offer,
          id: items.length ? "019a7b00-0000-7000-8000-000000000975" : offer.id,
          agreement_id: null,
          version: 1,
          state: "pending",
          terms: r.terms,
        };
        for (const old of items) {
          old.state = "superseded";
          old.version++;
        }
        items.push(sent);
        return send({
          primary_id: sent.id,
          version: sent.version,
          operation_id: I.role,
          replayed: false,
          related: [],
        });
      }
      expect(r).toMatchObject({
        ...(custom
          ? {
              terms: {
                currency: "TRY",
                model: "per_person",
                minimum_minor: "12500",
                components: [{ kind: "per_person", amount_minor: "3000" }],
              },
            }
          : { agreement_id: I.agreement }),
        sessions: [{ session_id: S.session, expected_version: 3 }],
      });
      if (custom) {
        expect(r).not.toHaveProperty("agreement_id");
        offer.terms = r.terms;
        offer.agreement_id = null;
      }
      items.push(offer);
    } else if (op === "session_assignment_set_v1") {
      expect(r).toMatchObject({
        state: "inactive",
        duty: "instructor",
        session_id: S.session,
        expected_version: 3,
      });
      offer.state = "superseded";
      offer.version++;
    } else {
      expect(r).toMatchObject({ offer_id: offer.id, expected_version: 1 });
      offer.state = r.decision === "accept" ? "accepted" : "declined";
      offer.version++;
      if (offer.state === "accepted") {
        session.assignments = [
          { person_id: I.instructor, duty: "instructor", agreement_id: I.agreement },
        ];
        session.instructor_required = false;
      }
    }
    return send({
      primary_id: op === "session_assignment_set_v1" ? S.session : offer.id,
      version: offer.version,
      operation_id: I.role,
      replayed: false,
      related: [],
    });
  });
  await page.goto(
    self
      ? `${origin}/instructor/schedule?org=${I.org}&center=${I.center}`
      : `${origin}/o/${I.org}/c/${I.center}/sessions/${S.session}`,
  );
  await activate(
    page.getByRole("button", {
      name: self ? "Seans tekliflerim" : "Eğitmen teklifleri",
      exact: true,
    }),
  );
  return { sheet: page.getByRole("dialog"), writes, session, offer };
}
test("a manager sends and withdraws a real session offer without assigning the instructor", async ({
  page,
}) => {
  const { sheet, writes, session } = await setup(page);
  await activate(sheet.getByRole("button", { name: "Yeni teklif" }));
  await sheet.getByRole("combobox", { name: "Eğitmen", exact: true }).selectOption(I.instructor);
  await sheet.getByRole("combobox", { name: "Ücret koşulları" }).selectOption(I.agreement);
  expect((await scanAccessibility(page, "offer-send")).violations).toEqual([]);
  await activate(sheet.getByRole("button", { name: "Teklif gönder" }));
  await expect(sheet.getByText("Yanıt bekliyor")).toBeVisible();
  expect(session.assignments).toEqual([]);
  await activate(sheet.getByRole("button", { name: "Teklifi geri çek" }));
  await activate(sheet.getByRole("button", { name: "Tüm seanslar için onayla" }));
  await expect(sheet.getByText("Geçersiz")).toBeVisible();
  expect(writes).toHaveLength(2);
  await activate(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(sheet).toBeHidden();
});
for (const accept of [true, false])
  test(
    "instructor decides only their own pending offer: " + (accept ? "accept" : "decline"),
    async ({ page }) => {
      const { sheet, writes, session } = await setup(page, true);
      await expect(sheet.getByText("Yanıt bekliyor")).toBeVisible();
      expect((await scanAccessibility(page, "offer-decision")).violations).toEqual([]);
      await activate(
        sheet.getByRole("button", { name: accept ? "Kabul et" : "Reddet", exact: true }),
      );
      expect(writes).toHaveLength(0);
      await activate(sheet.getByRole("button", { name: "Tüm seanslar için onayla" }));
      await expect(sheet.getByText(accept ? "Kabul edildi" : "Reddedildi")).toBeVisible();
      expect(writes).toHaveLength(1);
      expect(session.instructor_required).toBe(!accept);
      await activate(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
      await expect(sheet).toBeHidden();
    },
  );

test("custom per-person offer retains the confirmed minimum in the returned terms", async ({
  page,
}) => {
  const { sheet, writes } = await setup(page, false, true);
  await activate(sheet.getByRole("button", { name: "Yeni teklif" }));
  await sheet.getByRole("combobox", { name: "Eğitmen", exact: true }).selectOption(I.instructor);
  await sheet.getByRole("combobox", { name: "Ücret koşulları" }).selectOption("custom");
  await activate(sheet.getByRole("radio", { name: "Kişi başı", exact: true }));
  await sheet.getByLabel(/^Seans başına asgari hakediş/).fill("125,00");
  await sheet.locator("#agreement-currency").fill("TRY");
  await sheet.locator('select[id^="agreement-general-"][id$="-kind"]').selectOption("per_person");
  await sheet.locator('input[id^="agreement-general-"][id$="-amount"]').fill("30,00");
  await sheet.locator('select[id^="agreement-general-"][id$="-entitlement"]').selectOption("all");
  await sheet.locator("#agreement-room-kind").selectOption("free");
  await sheet.locator("#agreement-room-order").selectOption("after_instructor_share");
  expect((await scanAccessibility(page, "offer-custom")).violations).toEqual([]);
  await activate(sheet.getByRole("button", { name: "Teklif gönder" }));
  await expect(sheet.getByText("Asgari · ₺125", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
  await activate(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(sheet).toBeHidden();
});

test("a stale offer requires a new read and cannot be accepted twice", async ({ page }) => {
  const { sheet, offer, writes } = await setup(page, true);
  let attempts = 0;
  await page.route("**/backend-v1/instructor_offer_decide_v1", (route) => {
    attempts++;
    offer.version++;
    offer.state = "superseded";
    return route.fulfill({
      json: { ok: false, error: { code: "VERSION_CONFLICT", retryable: false, trace_id: I.role } },
    });
  });
  await activate(sheet.getByRole("button", { name: "Kabul et", exact: true }));
  await activate(sheet.getByRole("button", { name: "Tüm seanslar için onayla" }));
  await expect(sheet.getByText(/Teklif veya seans değişti/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Kabul et", exact: true })).toHaveCount(0);
  await activate(sheet.getByRole("button", { name: /Güncel/i }));
  await expect(sheet.getByText("Geçersiz")).toBeVisible();
  expect(attempts).toBe(1);
  expect(writes).toHaveLength(0);
  await activate(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(sheet).toBeHidden();
});

test("each offer has its own fee and overriding an agreement leaves the original price intact", async ({
  page,
}) => {
  const { sheet, writes } = await setup(page, false, "fixed");
  const start = sheet.getByRole("button", { name: "Yeni teklif" });
  const person = sheet.getByRole("combobox", { name: "Eğitmen", exact: true });
  const terms = sheet.getByRole("combobox", { name: "Ücret koşulları" });
  const price = sheet.getByLabel("Teklif tutarı", { exact: true });
  const currency = sheet.getByLabel("Para birimi", { exact: true });
  const send = sheet.getByRole("button", { name: "Teklif gönder", exact: true });
  await activate(start);
  await person.selectOption(I.instructor);
  await terms.selectOption("fixed");
  await expect(price).toHaveValue("");
  await expect(send).toBeDisabled();
  await currency.fill("try");
  await price.fill("450,501");
  await expect(send).toBeDisabled();
  await expect(sheet.getByText(/sıfırdan büyük bir tutar gir/)).toBeVisible();
  await price.fill("450,50");
  await expect(sheet.getByText("Seans başı ₺450,50", { exact: true })).toBeVisible();
  expect((await scanAccessibility(page, "offer-amount")).violations).toEqual([]);
  await activate(send);
  await expect(sheet.getByText("Yanıt bekliyor")).toBeVisible();
  await activate(start);
  await person.selectOption(I.instructor);
  await terms.selectOption("fixed");
  await expect(price).toHaveValue("");
  await expect(currency).toHaveValue("");
  await terms.selectOption(I.agreement);
  await expect(price).toHaveValue("125,50");
  await expect(currency).toHaveValue("TRY");
  await price.fill("725");
  await activate(send);
  await expect(sheet.getByText("Geçersiz")).toBeVisible();
  await expect(sheet.getByRole("article").filter({ hasText: "Geçersiz" })).toContainText("₺450,50");
  await expect(sheet.getByRole("article").filter({ hasText: "Yanıt bekliyor" })).toContainText(
    "₺725",
  );
  expect(writes).toHaveLength(2);
  expect(writes[0]?.operation_key).not.toBe(writes[1]?.operation_key);
  await activate(start);
  await person.selectOption(I.instructor);
  await terms.selectOption(I.agreement);
  await expect(price).toHaveValue("125,50");
  await activate(sheet.getByRole("button", { name: "Kapat", exact: true }).first());
  await expect(sheet).toBeHidden();
});
