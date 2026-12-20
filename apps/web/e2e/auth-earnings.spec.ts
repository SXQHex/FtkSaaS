import { activate, attemptOutsideDismissal, hasTouchInput } from "./device-input.js";
import { checkLockedWorkspaceScope } from "./auth-fixture.js";
import { test, expect } from "./test.js";
import { mockEarnings, fillEarningsPayment, earningsIds } from "./earnings-fixture.js";
import type { DigitalAgreementView } from "@ftksaas/api-contracts";
import { scanAccessibility } from "./accessibility.js";
import { initialAgreement, studioIds as I } from "./studio-fixture.js";
test("manager native directory preserves global currency totals, historical agreement, distinct session counts and cursor filters", async ({
  page,
}) => {
  const f = await mockEarnings(page, { paginate: true });
  await expect(page.getByText("7 kapanan seans", { exact: true })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "Örnek Eğitmen" });
  await expect(row.getByRole("gridcell", { name: "3", exact: true })).toBeVisible();
  const instructorReads = f.reads.filter((request) => request.view === "instructors");
  expect(instructorReads).toHaveLength(1);
  expect(instructorReads[0]).toMatchObject({
    include_closed_session_count: true,
    center_id: I.center,
  });
  expect(instructorReads[0]).not.toHaveProperty("person_id");
  await expect(page.getByText("₺1.000,00 · €50,00", { exact: true }).first()).toBeVisible();
  if (hasTouchInput(page)) {
    await activate(page.getByRole("tab", { name: "Satırlar", exact: true }));
  } else {
    await page.getByRole("tab", { name: "Eğitmenler", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Satırlar", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
  }
  await expect(page.getByText("Tango başlangıç", { exact: true })).toBeVisible();
  await expect(page.getByTitle("Ders anlaşması · Anlaşma v1", { exact: true })).toHaveText(
    "Seans başı",
  );
  await expect(page.getByText("v1", { exact: true })).toBeVisible();
  await expect(page.getByText("Kısmi", { exact: true })).toBeVisible();
  await expect(page.getByText("Sal 10 Kas", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(page.getByText("Etkinlik hakedişi", { exact: true })).toBeVisible();
  await expect(page.getByText("2 satır", { exact: true })).toBeVisible();
  expect(f.reads.at(-1)).toMatchObject({ view: "earnings", page: { cursor: "native-next" } });
  await page.getByRole("combobox", { name: "Eğitmen", exact: true }).selectOption(I.instructor);
  await expect(page.getByText("Tango başlangıç", { exact: true })).toBeVisible();
  expect(f.reads.at(-1)?.page.cursor).toBeUndefined();
  await activate(page.getByRole("tab", { name: "Ödemeler", exact: true }));
  await expect(page.getByText("Nakit", { exact: true })).toBeVisible();
});
test("payment refreshes historical period and person cursor pages after native readback", async ({
  page,
}) => {
  const f = await mockEarnings(page, { paginate: true });
  // Historical earning and payment occur in different months. The backend owns
  // period filtering, so both old cursor pages must be read with the old interval.
  f.earning.earning.created_at = "2026-10-10T12:00:00Z";
  await activate(
    page.getByRole("radiogroup", { name: "Dönem", exact: true }).getByRole("radio", {
      name: "Ekim 2026",
      exact: true,
    }),
  );
  const instructor = page.getByRole("combobox", { name: "Eğitmen", exact: true });
  const [filtered] = await Promise.all([
    page.waitForResponse((response) => {
      if (
        !response.url().endsWith("/backend-v1/instructor_finance_directory_get_v1") ||
        response.request().method() !== "POST"
      )
        return false;
      const request = response.request().postDataJSON();
      return request.view === "instructors" && request.person_id === I.instructor;
    }),
    instructor.selectOption(I.instructor),
  ]);
  expect(await filtered.json()).toMatchObject({ ok: true });
  await expect(instructor).toHaveValue(I.instructor);
  await expect(page.getByRole("row").filter({ hasText: "Örnek Eğitmen" })).toBeVisible();
  if (hasTouchInput(page)) {
    await activate(page.getByRole("heading", { name: "Hakediş", exact: true }));
  }
  const entries = page.getByRole("tab", { name: "Satırlar", exact: true });
  await activate(entries);
  await expect(entries).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Tango başlangıç", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(page.getByText("Etkinlik hakedişi", { exact: true })).toBeVisible();
  const oldPeriodReads = () =>
    f.reads.filter(
      (row) =>
        row.view === "earnings" &&
        row.person_id === I.instructor &&
        row.page.cursor === "native-next" &&
        row.interval,
    );
  expect(oldPeriodReads()).toHaveLength(1);
  const historicalInterval = oldPeriodReads()[0]!.interval;

  await activate(page.getByRole("tab", { name: "Eğitmenler", exact: true }));
  const dialog = await fillEarningsPayment(page);
  await activate(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Ödeme ve güncel hakediş doğrulandı.", { exact: true }),
  ).toBeVisible();
  expect(f.writes).toHaveLength(1);
  await expect(page.getByText("₺300,00 · €0,00", { exact: true }).first()).toBeVisible();

  await activate(page.getByRole("tab", { name: "Satırlar", exact: true }));
  await expect(page.getByText("Tango başlangıç", { exact: true })).toBeVisible();
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  await expect(page.getByText("Etkinlik hakedişi", { exact: true })).toBeVisible();
  await expect.poll(() => oldPeriodReads().length).toBe(2);
  expect(oldPeriodReads()[1]!.interval).toEqual(historicalInterval);
});
test("record payment requires explicit native earning, currency, real reference and center-local instant then rereads all views", async ({
  page,
}) => {
  const f = await mockEarnings(page);
  const dialog = await fillEarningsPayment(page);
  await activate(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({
    person_id: I.instructor,
    earning_ids: [earningsIds.earning],
    amount_minor: "10000",
    currency: "TRY",
    occurred_at: "2026-11-16T11:00:00Z",
    payment: { method: "bank_transfer", reference: "E2E-TRANSFER" },
  });
  await expect(
    page.getByText("Ödeme ve güncel hakediş doğrulandı.", { exact: true }),
  ).toBeVisible();
  expect(f.committed.size).toBe(1);
});
test("unknown payment freezes the draft and scope and same-key retry creates one native payment", async ({
  page,
}) => {
  const f = await mockEarnings(page, { unknown: true });
  const dialog = await fillEarningsPayment(page);
  await activate(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Tutar · TRY", { exact: true })).toBeDisabled();
  await checkLockedWorkspaceScope(page, async () => {
    await expect(page.locator("[data-workspace-logo]").locator("..")).toBeDisabled();
  });
  await attemptOutsideDismissal(dialog);
  await expect(dialog).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(f.writes).toHaveLength(2);
  expect(f.writes[1]!.operation_key).toBe(f.writes[0]!.operation_key);
  expect(f.writes[1]!.request_id).not.toBe(f.writes[0]!.request_id);
  expect(f.committed.size).toBe(1);
});
test("an ACK with unavailable readback stays saved-unread and only rereads after recovery", async ({
  page,
}) => {
  const f = await mockEarnings(page, { ackUnread: true });
  const dialog = await fillEarningsPayment(page);
  await activate(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }),
  ).toBeVisible();
  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(f.writes).toHaveLength(1);
  expect(f.receipts).toHaveLength(0);
});
test("confirmed earnings payment remains saved-unread when mandatory first-page readback fails", async ({
  page,
}) => {
  const f = await mockEarnings(page, { pageUnread: true });
  const dialog = await fillEarningsPayment(page);
  await activate(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }),
  ).toBeVisible();
  expect(f.writes).toHaveLength(1);
  expect(f.committed.size).toBe(1);

  await activate(dialog.getByRole("button", { name: "İşlem sonucunu kontrol et", exact: true }));
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Ödeme ve güncel hakediş doğrulandı.", { exact: true }),
  ).toBeVisible();
  expect(f.writes).toHaveLength(1);
});
test("correction preserves original payment, uses actual aggregate root version and writes a separate dated delta", async ({
  page,
}) => {
  const f = await mockEarnings(page);
  await activate(page.getByRole("tab", { name: "Ödemeler", exact: true }));
  await activate(page.getByRole("button", { name: "Düzelt", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByLabel("Fark · TRY", { exact: true })).toBeEnabled();
  await expect(dialog.getByRole("radio", { name: "Artır" })).toBeChecked();
  await activate(dialog.getByRole("radio", { name: "Azalt" }));
  await dialog.getByLabel("Fark · TRY", { exact: true }).fill("10,00");
  await dialog.getByRole("textbox", { name: "Gerekçe", exact: true }).fill("Yanlış tutarı düzelt");
  await expect(dialog.getByText("₺200 → ₺190", { exact: true })).toBeVisible();
  await expect(dialog.getByText("₺800 → ₺810", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }),
  ).toBeEnabled();
  await activate(dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Güncel ₺190", { exact: true })).toBeVisible();
  expect(f.writes[0]).toMatchObject({
    payment_id: earningsIds.payment,
    expected_version: 1,
    correction: { amount_minor: "1000", currency: "TRY", direction: "decrease" },
    reason: "Yanlış tutarı düzelt",
  });
  expect(f.payments[0]!.amount_minor).toBe("20000");
  expect(f.payments[0]!.version).toBe(2);
  expect(f.payments).toHaveLength(2);
  await expect(
    page.getByRole("gridcell", { name: "Yanlış tutarı düzelt", exact: true }),
  ).toBeVisible();
});
test("native denial does not impersonate self or invent empty zero totals", async ({ page }) => {
  const f = await mockEarnings(page, { denied: true });
  await expect(page.getByText("Finans kayıtları alınamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ödeme kaydet", exact: true })).toBeDisabled();
  await expect(page.getByText("₺0,00", { exact: true })).toHaveCount(0);
  expect(f.writes).toHaveLength(0);
});
test("agreement action reuses the existing native editor for the selected real person and immutable version", async ({
  page,
}) => {
  const f = await mockEarnings(page);
  await activate(page.getByRole("button", { name: "Seans başı · 1 etkin anlaşma", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Eğitmen", exact: true })).toHaveValue(
    I.instructor,
  );
  expect(f.studio.reads).toContain("instructor_agreements_list_v1");
  await activate(dialog.getByRole("button", { name: "Kapat", exact: true }));
});
test("toolbar starts with an editable instructor choice while financial inputs await native context", async ({
  page,
}) => {
  const f = await mockEarnings(page);
  await activate(page.getByRole("button", { name: "Ödeme kaydet", exact: true }).first());
  const dialog = page.getByRole("dialog");
  const person = dialog.getByRole("combobox", { name: "Eğitmen", exact: true });
  await expect(person).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true })).toBeDisabled();
  await person.selectOption(I.instructor);
  await expect(dialog.getByRole("combobox", { name: "Para birimi", exact: true })).toBeEnabled();
  await dialog.getByRole("combobox", { name: "Para birimi", exact: true }).selectOption("TRY");
  const save = dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true });
  await expect(save).toBeDisabled();
  await expect(dialog.getByLabel("Tutar · TRY", { exact: true })).toHaveValue("800");
  await activate(
    dialog.getByRole("checkbox", { name: "Tango başlangıç · ₺800", exact: true }),
    "Space",
  );
  await expect(save).toBeDisabled();
  await activate(dialog.getByRole("radio", { name: "Nakit" }));
  await expect(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true })).toBeEnabled();
  await expect(dialog.getByText("₺800 → ₺0", { exact: true })).toBeVisible();
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  expect(f.writes).toHaveLength(0);
});
test("a visible instructor outside the first selector page stays explicitly selected in the payment panel", async ({
  page,
}) => {
  const f = await mockEarnings(page, { peoplePagination: true });
  await activate(page.getByRole("button", { name: "Sonraki sayfa", exact: true }));
  const row = page.getByRole("row").filter({ hasText: "İkinci eğitmen" });
  await activate(row.getByRole("button", { name: "Ödeme kaydet", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", { name: "Eğitmen", exact: true })).toHaveValue(
    "019a7b00-0000-7000-8000-000000000999",
  );
  await expect(dialog.getByRole("option", { name: "İkinci eğitmen", exact: true })).toHaveCount(1);
  await activate(dialog.getByRole("button", { name: "Vazgeç", exact: true }));
  expect(f.writes).toHaveLength(0);
});
test("stale root correction requires a fresh native chain and a new key before the next explicit write", async ({
  page,
}) => {
  const f = await mockEarnings(page, { staleCorrect: true });
  await activate(page.getByRole("tab", { name: "Ödemeler", exact: true }));
  await activate(page.getByRole("button", { name: "Düzelt", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByLabel("Fark · TRY", { exact: true })).toBeEnabled();
  await expect(dialog.getByRole("radio", { name: "Artır" })).toBeChecked();
  await activate(dialog.getByRole("radio", { name: "Azalt" }));
  await dialog.getByLabel("Fark · TRY", { exact: true }).fill("10,00");
  await dialog.getByRole("textbox", { name: "Gerekçe", exact: true }).fill("Güncel sürümü düzelt");
  await activate(dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }));
  await expect(
    dialog.getByRole("button", { name: "Güncel verileri yükle", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }),
  ).toBeDisabled();
  await activate(dialog.getByRole("button", { name: "Güncel verileri yükle", exact: true }));
  await expect(dialog.getByText("Başka işlem", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }),
  ).toBeEnabled();
  await activate(dialog.getByRole("button", { name: "Düzeltmeyi kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  expect(f.writes).toHaveLength(2);
  expect(f.writes[0]!.expected_version).toBe(1);
  expect(f.writes[1]!.expected_version).toBe(2);
  expect(f.writes[1]!.operation_key).not.toBe(f.writes[0]!.operation_key);
  expect(f.payments[0]!.amount_minor).toBe("20000");
});
test("write authority loss ends the pending editor, hides financial context and never retries the denied mutation", async ({
  page,
}) => {
  const f = await mockEarnings(page, { denyWrite: true });
  const dialog = await fillEarningsPayment(page);
  await activate(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true }));
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Finans kayıtları alınamadı.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ödeme kaydet", exact: true })).toBeDisabled();
  await expect(page.getByRole("gridcell", { name: "Örnek Eğitmen", exact: true })).toHaveCount(0);
  expect(f.writes).toHaveLength(1);
  expect(f.committed.size).toBe(0);
});
test("invalid overpayment preserves a fully accessible dark mobile payment form and never dispatches", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 850 });
  await page.emulateMedia({ colorScheme: "dark" });
  const f = await mockEarnings(page);
  const dialog = await fillEarningsPayment(page);
  await dialog.getByLabel("Tutar · TRY", { exact: true }).fill("800.01");
  await expect(dialog.getByRole("button", { name: "Ödemeyi kaydet", exact: true })).toBeDisabled();
  await expect(
    dialog.getByText("Seçili hakedişlerin kalan tutarı aşılamaz.", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Tutar · TRY", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await dialog.getByLabel("Tutar · TRY", { exact: true }).fill("800.001");
  await expect(
    dialog.getByText(
      "Tutarı, para birimini, tarih/saatini, hakediş seçimini ve ödeme referansını kontrol et.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(dialog.getByLabel("Tutar · TRY", { exact: true })).toBeFocused();
  expect(f.writes).toHaveLength(0);
});

test("manager reads agreement evidence on demand and clears stale status on denial", async ({
  page,
}) => {
  const content = {
    name: "Anlaşma metni",
    language: "tr" as const,
    template_id: "instructor.agreement",
    template_version: "1",
    text: "Sentetik eğitmen anlaşması koşulları.",
  };
  const rendered: NonNullable<DigitalAgreementView["rendered_document"]> = {
    id: earningsIds.earning,
    source_version: I.agreement,
    source_content_hash: "facts",
    content_hash: "body",
    language: "tr",
    created_at: "2026-11-18T00:00:00Z",
    content,
  };
  const accepted: NonNullable<DigitalAgreementView["acceptance"]> = {
    id: earningsIds.payment,
    account_id: earningsIds.created,
    person_id: I.instructor,
    agreement_id: I.agreement,
    accepted_at: "2026-11-18T00:00:00Z",
    rendered_document_id: rendered.id,
    content_hash: rendered.content_hash,
    source_content_hash: rendered.source_content_hash,
    displayed_content: content,
    evidence_kind: "server_document",
  };
  const view: DigitalAgreementView = {
    agreement: initialAgreement,
    source_content_hash: rendered.source_content_hash,
    acceptance: null,
    document_error: "POLICY_NOT_CONFIGURED",
    rendered_document: null,
  };
  let denied = false;
  const fixture = await mockEarnings(page, {
    agreementDocument: () => (denied ? "FORBIDDEN" : view),
  });
  const row = page.getByRole("row").filter({ hasText: "Örnek Eğitmen" });
  const open = row.getByRole("button", { name: "Metin kabul durumunu göster" });
  const refresh = row.getByRole("button", { name: "Metin kabul durumunu yenile" });
  await expect(open).toBeEnabled();
  expect(fixture.agreementReads).toHaveLength(0);
  await open.scrollIntoViewIfNeeded();
  // Establish the grid row focus before moving focus to its action.
  await row.focus();
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute("tabindex", "0");
  await open.focus();
  await expect(open).toBeFocused();
  await activate(open, "Enter");
  await expect(row.getByRole("status")).toHaveText("Anlaşma v1 · Anlaşma metni yayımlanmadı");
  await expect(refresh).toBeFocused();

  view.rendered_document = rendered;
  view.document_error = null;
  await activate(refresh);
  await expect(row.getByRole("status")).toHaveText("Anlaşma v1 · Metin kabulü bekleniyor");

  view.acceptance = { ...accepted, content_hash: "previous-body" };
  await activate(refresh);
  await expect(row.getByRole("status")).toHaveText(
    "Anlaşma v1 · Metni yeniden kabul etmesi gerekiyor",
  );

  view.acceptance = { ...accepted, person_id: earningsIds.correction };
  await activate(refresh);
  await expect(row.getByRole("status")).toHaveText("Metin kabul durumu doğrulanamadı.");

  view.acceptance = accepted;
  await activate(refresh);
  await expect(row.getByRole("status")).toHaveText("Anlaşma v1 · Metin kabul edildi");
  expect((await scanAccessibility(page, "manager-agreement-acceptance")).violations).toEqual([]);

  denied = true;
  await activate(refresh);
  await expect(row.getByRole("status")).toHaveText("Metin kabul durumu doğrulanamadı.");
  expect(fixture.agreementReads).toEqual(Array.from({ length: 6 }, () => I.agreement));
});

test("publishing a replacement agreement refreshes the same instructor's rate without navigation", async ({
  page,
}) => {
  const f = await mockEarnings(page);
  const row = page.getByRole("row").filter({ hasText: "Örnek Eğitmen" });
  await expect(row.getByText("₺125,50 / seans · v1", { exact: true })).toBeVisible();
  await activate(row.getByRole("button", { name: "Seans başı · 1 etkin anlaşma", exact: true }));
  const panel = page.getByRole("dialog");
  await panel.getByLabel("Tutar (en küçük para birimi)", { exact: true }).fill("17500");
  await panel.locator("#agreement-from").fill("2026-11-17T11:30");
  await panel.locator("#agreement-until").fill("2027-01-01T09:00");
  await panel.locator("#agreement-reason").fill("Seans ücretini güncelle");
  await activate(panel.getByRole("checkbox"), "Space");
  await activate(panel.getByRole("button", { name: "Yeni sürümü yayınla", exact: true }));
  await expect(panel).toHaveCount(0);
  expect(f.studio.effects).toEqual(["instructor_agreement_publish_v1"]);
  expect(f.studio.agreements.at(-1)).toMatchObject({ supersedes_id: I.agreement, version: 2 });
  await expect(row.getByText("₺175 / seans · v2", { exact: true })).toBeVisible();
  await activate(page.getByRole("tab", { name: "Satırlar", exact: true }));
  await expect(page.getByText("v1", { exact: true })).toBeVisible();
});

test("payment preview allocates oldest first even when the newer earning is selected first", async ({
  page,
}) => {
  const f = await mockEarnings(page, { splitEarnings: true });
  const row = page.getByRole("row").filter({ hasText: "Örnek Eğitmen" });
  await activate(row.getByRole("button", { name: "Ödeme kaydet", exact: true }));
  const panel = page.getByRole("dialog");
  await panel.getByRole("combobox", { name: "Para birimi", exact: true }).selectOption("TRY");
  await activate(panel.getByRole("checkbox", { name: /Tango ileri/ }), "Space");
  await activate(panel.getByRole("checkbox", { name: /Tango başlangıç/ }), "Space");
  await panel.getByLabel("Tutar · TRY", { exact: true }).fill("200");
  await expect(panel.getByText("₺800 → ₺600", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("1 satır tamamen ödenir, 1 satır kısmi kalır. En eski hakedişten başlanır.", {
      exact: true,
    }),
  ).toBeVisible();
  await activate(panel.getByRole("button", { name: "Vazgeç", exact: true }));
  expect(f.writes).toHaveLength(0);
});

test("a payment note survives the reread and a changed excess needs fresh advance consent", async ({
  page,
}) => {
  const f = await mockEarnings(page, { expectedNote: "Deneme ödeme notu" });
  const panel = await fillEarningsPayment(page);
  await panel.getByLabel(/^Not/).fill("Deneme ödeme notu");
  const amount = panel.getByLabel("Tutar · TRY", { exact: true });
  await amount.fill("850");
  const consent = panel.getByRole("checkbox", { name: /avans olarak/ });
  const save = panel.getByRole("button", { name: "Ödemeyi kaydet", exact: true });
  await expect(save).toBeDisabled();
  await activate(consent, "Space");
  await expect(save).toBeEnabled();
  await amount.fill("860");
  await expect(consent).not.toBeChecked();
  await expect(save).toBeDisabled();
  await activate(consent, "Space");
  await activate(save);
  await expect(panel).toBeHidden();
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({
    amount_minor: "86000",
    advance_minor: "6000",
    note: "Deneme ödeme notu",
    payment: { reference: "E2E-TRANSFER" },
  });
  await activate(page.getByRole("tab", { name: "Ödemeler", exact: true }));
  await expect(page.getByText("Deneme ödeme notu", { exact: true })).toBeVisible();
  await expect(page.getByText("Avans ₺60", { exact: true })).toBeVisible();
});

test("a full advance leaves all earnings unallocated and requires explicit consent", async ({
  page,
}) => {
  const f = await mockEarnings(page, { fullAdvance: true });
  const panel = await fillEarningsPayment(page);
  await activate(panel.getByRole("checkbox", { name: /Tango başlangıç/ }), "Space");
  const save = panel.getByRole("button", { name: "Ödemeyi kaydet", exact: true });
  await expect(save).toBeDisabled();
  await activate(panel.getByRole("checkbox", { name: /₺100 .*avans olarak/ }), "Space");
  await activate(save);
  await expect(panel).toBeHidden();
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({
    earning_ids: [],
    advance_minor: "10000",
    amount_minor: "10000",
  });
  expect(f.earning.earning.remaining_minor).toBe("80000");
  await expect(page.getByText("Avans ₺100", { exact: true })).toBeVisible();
});
