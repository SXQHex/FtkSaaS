import { backendReadResult, carriesRead } from "./opening-reads.js";
import { expectCompletion } from "./completion.js";
import { lockShots } from "./lock-shot.js";
import { activate } from "./device-input.js";
import { test, expect } from "./test.js";
import type { Page } from "@playwright/test";
import { mockStudio, openStudio, studioIds as I } from "./studio-fixture.js";
import { lifecycleIds, mockMemberLifecycle } from "./member-lifecycle-fixture.js";
import { clickWorkspaceLink } from "./auth-fixture.js";
import { scanAccessibility } from "./accessibility.js";
import { product } from "./events-fixture.js";
import type {
  AuditView,
  EntitlementView,
  MemberProfilePaymentEntry,
  MemberProfilePayments,
  PersonView,
  FinanceView,
  Preview,
  ManagementStateView,
} from "@ftksaas/api-contracts";
const previewId = "019a7b00-0000-7000-8000-000000000081";
async function mockMerge(page: Page, reuseStudio = false, paginated = false) {
  if (!reuseStudio) await mockStudio(page);
  const state = {
    decision: "merge" as "merge" | "not_duplicate",
    reason: "",
    merged: false,
    dismissed: false,
    approved: false,
    showApprovals: true,
    receiptAvailable: true,
    directoryDenied: false,
    summaryReads: 0,
    lostReply: false,
    failResult: 0,
    effects: 0,
    keys: new Set<string>(),
    writes: [] as { op: string; key: string }[],
    reads: [] as { status?: string; query?: string; cursor?: string; afterWrite?: boolean }[],
  };
  const names: Partial<Record<string, string>> = {
    [I.instructor]: "Örnek Eğitmen",
    [I.self]: "Örnek Yönetici",
    [I.room]: "Diğer kaynak",
    [I.lesson]: "Diğer kaynak",
    [I.agreement]: "İlk sayfa üyesi",
    [I.discipline]: "Üçüncü sayfa üyesi",
  };
  const person = (id: string): PersonView => ({
    id,
    display_name: names[id] ?? "Sentetik kişi",
    version: 3,
    relationships: [{ kind: "student", center_id: I.center, state: "active" }],
    contacts: [],
    discipline_relationships: [],
    ...(state.merged && id === I.instructor ? { linked_person_ids: [I.self] } : {}),
    member_summary: {
      as_of: "2026-11-15T00:00:00Z",
      rights: {
        status: "available",
        available_credits: "9007199254740993",
        available_timed_packages: 2,
      },
      debt: { status: "restricted" },
      next_lesson: { status: "available", lesson: null },
    },
  });
  const versions = () =>
    [I.self, I.instructor].map((id) => ({ entity: { type: "people" as const, id }, version: 3 }));
  const preview = (): Preview => ({
    id: previewId,
    token: "synthetic-capability",
    scope_hash: "synthetic-scope",
    dependencies: {
      versions: versions(),
      policy_hashes: [],
      permission_hash: "synthetic-permission",
    },
    effects: [],
    blockers: [],
    expires_at: "2099-01-01T00:00:00Z",
    merge_summary: {
      source_id: I.self,
      target_id: I.instructor,
      affected_center_ids: [I.center],
      required_approval_center_ids: [],
      linked_history: state.decision === "merge",
      reason: state.reason,
      decision: state.decision,
    },
  });
  const review = (kind: "suggested" | "completed" | "not_duplicate"): ManagementStateView => ({
    operation: "person_merge_preview_v1",
    exists: true,
    entity: { type: "people", id: I.instructor },
    state: kind === "suggested" ? "pending" : kind === "completed" ? "accepted" : "rejected",
    versions: versions(),
    as_of: "2026-11-15T00:00:00Z",
    current: {
      operation: "person_merge_preview_v1",
      values: { source_id: I.self, target_id: I.instructor },
    },
    merge_review: {
      state: kind,
      source: { id: I.self, display_name: person(I.self).display_name, version: 3 },
      target: { id: I.instructor, display_name: person(I.instructor).display_name, version: 3 },
      reason: kind === "suggested" ? null : state.reason,
      recorded_at: kind === "suggested" ? null : "2026-11-15T00:00:00Z",
      matching_kinds: kind === "suggested" ? ["email"] : [],
    },
  });
  const otherReview = (position: "first" | "third"): ManagementStateView => {
    const first = position === "first";
    const sourceId = first ? I.room : I.lesson;
    const targetId = first ? I.agreement : I.discipline;
    const item = review("suggested");
    item.entity = { type: "people", id: targetId };
    item.versions = [sourceId, targetId].map((id) => ({
      entity: { type: "people" as const, id },
      version: 3,
    }));
    item.current = {
      operation: "person_merge_preview_v1",
      values: { source_id: sourceId, target_id: targetId },
    };
    item.merge_review = {
      ...item.merge_review!,
      source: { id: sourceId, display_name: person(sourceId).display_name, version: 3 },
      target: { id: targetId, display_name: person(targetId).display_name, version: 3 },
    };
    return item;
  };
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1);
    const r = route.request().postDataJSON();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, trace_id: I.org, data } });
    if (op === "audit_list_v1") {
      expect(r).toMatchObject({ org_id: I.org, center_id: I.center });
      return send({ items: [], as_of: "2026-11-15T00:00:00Z", next_cursor: null });
    }
    if (op === "person_get_v1") {
      if (!new URL(page.url()).pathname.endsWith("/people/merge")) return route.fallback();
      if (r.profile_payment_page) {
        expect(r).toMatchObject({
          org_id: I.org,
          center_id: I.center,
          profile_payment_page: { limit: 20 },
        });
        return send({ ...person(r.person_id), profile_payments: { status: "restricted" } });
      }
      expect(r.include_member_summary).toBe(true);
      if (state.failResult && state.merged) {
        state.failResult--;
        return route.fulfill({
          status: 503,
          json: {
            ok: false,
            error: { code: "TEMPORARY_FAILURE", retryable: true, trace_id: I.org },
          },
        });
      }
      return send(person(r.person_id));
    }
    if (op === "entitlements_get_v1" && (!reuseStudio || r.person_id === I.self)) return send([]);
    if (op === "reservation_list_v1" && !reuseStudio)
      return route.fulfill({
        json: {
          ok: false,
          error: { code: "SERVICE_UNAVAILABLE", retryable: false, trace_id: I.org },
        },
      });
    if (op === "management_state_get_v1" && r.operation === "person_merge_preview_v1") {
      const key = r.selector.key;
      const summaryOnly = r.page.limit === 1;
      if (summaryOnly) {
        state.summaryReads++;
        expect(r).toMatchObject({ org_id: I.org, center_id: I.center });
        expect(key).toEqual({ directory: "center", status: "suggested" });
        expect(r.page).not.toHaveProperty("cursor");
      }
      if (!summaryOnly)
        state.reads.push({ ...key, cursor: r.page.cursor, afterWrite: state.merged });
      if (state.directoryDenied)
        return route.fulfill({
          json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.org } },
        });
      const kind = key.status as "suggested" | "completed" | "not_duplicate";
      if (paginated && kind === "suggested" && !summaryOnly && r.page.cursor)
        expect(r.page.cursor).toBe(state.merged ? "fresh-native-next" : "stale-native-next");
      const items =
        paginated && kind === "suggested" && !summaryOnly
          ? r.page.cursor
            ? [state.merged ? otherReview("third") : review(kind)]
            : [otherReview("first")]
          : kind === "suggested"
            ? !state.merged && !state.dismissed
              ? [review(kind)]
              : []
            : kind === "completed"
              ? state.merged
                ? [review(kind)]
                : []
              : state.dismissed
                ? [review(kind)]
                : [];
      return send({
        items,
        next_cursor:
          paginated && kind === "suggested" && !summaryOnly && !r.page.cursor
            ? state.merged
              ? "fresh-native-next"
              : "stale-native-next"
            : summaryOnly && items.length
              ? "summary-next"
              : null,
        as_of: "2026-11-15T00:00:00Z",
        merge_review_summary: {
          total: summaryOnly ? 37 : 1,
          filtered: summaryOnly && items.length ? 37 : items.length,
          by_state: [{ state: kind, count: summaryOnly && items.length ? 37 : items.length }],
        },
      });
    }
    if (op === "management_state_get_v1" && r.operation === "person_merge_approve_v1")
      return send({
        items: state.showApprovals
          ? [
              {
                operation: "person_merge_approve_v1",
                exists: true,
                entity: { type: "previews", id: previewId },
                state: "pending",
                versions: versions(),
                as_of: "2026-11-15T00:00:00Z",
                current: null,
                merge_approval: {
                  source_id: I.self,
                  target_id: I.instructor,
                  approval_center_id: I.center,
                  preview: { id: previewId, token: "synthetic-approval" },
                  expires_at: "2099-01-01T00:00:00Z",
                  affected_center_ids: [I.center],
                  required_approvals: [{ center_id: I.center, approved: state.approved }],
                  linked_history: true,
                  effects: [],
                  reason: "Pinned approval reason",
                },
              },
            ]
          : [],
        next_cursor: null,
        as_of: "2026-11-15T00:00:00Z",
      });
    if (op === "person_merge_preview_v1") {
      expect(r).toMatchObject({
        source_id: I.self,
        target_id: I.instructor,
        org_id: I.org,
        center_id: I.center,
      });
      state.reason = r.reason;
      state.decision = r.decision;
      return send(preview());
    }
    if (op === "person_merge_apply_v1" || op === "person_merge_approve_v1") {
      state.writes.push({ op, key: r.operation_key });
      expect(r.preview.id).toBe(previewId);
      if (op === "person_merge_approve_v1") {
        expect(r.approval_center_id).toBe(I.center);
        expect(r.preview.token).toBe("synthetic-approval");
        state.approved = true;
        return send({ primary_id: previewId });
      }
      if (!state.keys.has(r.operation_key)) {
        state.keys.add(r.operation_key);
        state.effects++;
        if (state.decision === "merge") state.merged = true;
        else state.dismissed = true;
      }
      if (state.lostReply) {
        state.lostReply = false;
        return route.abort();
      }
      return send({ primary_id: I.instructor });
    }
    if (op === "operation_status_get_v1")
      return send({
        operation: r.operation,
        key: r.key,
        status: "succeeded",
        result_available: state.receiptAvailable,
        result_reference: state.receiptAvailable ? { type: "people", id: I.instructor } : null,
      });
    return route.fallback();
  });
  return state;
}
async function openMerge(page: Page) {
  await openStudio(page);
  await clickWorkspaceLink(page, "Üyeler");
  await activate(page.getByRole("link", { name: "Kişileri birleştir", exact: true }));
  await expect(
    page.getByRole("heading", { name: "Kişileri birleştir", exact: true }),
  ).toBeVisible();
}
async function selectPair(page: Page) {
  await expect(
    page.getByRole("grid", { name: "Birleştirilecek kayıtların karşılaştırması", exact: true }),
  ).toBeVisible();
}
async function review(page: Page) {
  await activate(page.getByRole("checkbox", { name: /Etkiyi okudum/ }), "Space");
}
test("Merge: pinned reason, explicit confirmation, same-key lost reply and read-only post-ack recovery", async ({
  page,
}) => {
  const state = await mockMerge(page);
  await openMerge(page);
  await selectPair(page);
  await expect(
    page.getByText("9.007.199.254.740.993 kredi · 2 süreli paket", { exact: true }),
  ).toHaveCount(2);
  await review(page);
  await expect(page.getByLabel("Gerekçe", { exact: false })).toBeFocused();
  await page.getByLabel("Gerekçe", { exact: false }).fill("Fixture first reason");
  await page.getByLabel("Gerekçe", { exact: false }).press("Tab");
  await expect(
    page.getByText("Güncel birleşim önizlemesi yüklendi.", { exact: true }),
  ).toBeVisible();
  await review(page);
  await page.getByLabel("Gerekçe", { exact: false }).fill("Fixture final reason");
  await expect(page.getByRole("checkbox", { name: /Etkiyi okudum/ })).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: "Kayıtları birleştir", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Gerekçe", { exact: false }).press("Tab");
  await expect(
    page.getByText("Güncel birleşim önizlemesi yüklendi.", { exact: true }),
  ).toBeVisible();
  await review(page);
  state.lostReply = true;
  state.failResult = 1;
  await activate(page.getByRole("button", { name: "Kayıtları birleştir", exact: true }));
  await expect(
    page.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Gerekçe", { exact: false })).toBeDisabled();
  await activate(page.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }));
  await expect(page.getByRole("button", { name: "Sonucu yeniden oku", exact: true })).toBeVisible();
  const writes = state.writes.length;
  await activate(page.getByRole("button", { name: "Sonucu yeniden oku", exact: true }));
  await expectCompletion(page, "Kayıtlar birleştirildi");
  expect(state.writes).toHaveLength(writes);
  expect(state.writes).toHaveLength(2);
  expect(state.writes[0]?.key).toBe(state.writes[1]?.key);
  expect(state.effects).toBe(1);
  expect(state.reason).toBe("Fixture final reason");
  await expect(page.getByRole("link", { name: "Üye profilini aç", exact: true })).toHaveAttribute(
    "href",
    `/o/${I.org}/c/${I.center}/people/${I.instructor}`,
  );
});
test("Merge: not-duplicate has its own preview/apply and durable scoped history, mobile AA", async ({
  page,
}) => {
  const state = await mockMerge(page);
  await openMerge(page);
  await selectPair(page);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Gerekçe", { exact: false }).fill("Fixture distinct people");
  await page.getByLabel("Gerekçe", { exact: false }).press("Tab");
  await expect(
    page.getByText("Güncel birleşim önizlemesi yüklendi.", { exact: true }),
  ).toBeVisible();
  await activate(page.getByRole("button", { name: "Kopya değil", exact: true }));
  const confirmation = page.getByRole("alertdialog", { name: "Bu iki kayıt farklı kişiler mi?" });
  await expect(confirmation).toBeVisible();
  await activate(confirmation.getByRole("button", { name: "Kopya değil", exact: true }));
  await expect(page.getByText(/Kopya-değil kararı önizlendi/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
  expect((await scanAccessibility(page, "merge-not-duplicate-preview-mobile")).violations).toEqual(
    [],
  );
  await review(page);
  await activate(page.getByRole("button", { name: "Kopya değil kararını kaydet", exact: true }));
  await expectCompletion(page, "Kopya değil olarak işaretlendi");
  expect(state.merged).toBe(false);
  expect(state.dismissed).toBe(true);
  expect(state.effects).toBe(1);
  await activate(
    page
      .getByRole("radiogroup", { name: "Öneri durumu", exact: true })
      .getByRole("radio", { name: "Tamamlanan", exact: true }),
  );
  await selectPairHistory(page);
  await expect(page.getByText(/Kaydedilen gerekçe: Fixture distinct people/)).toBeVisible();
  expect(await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth")).toBe(
    false,
  );
});
async function selectPairHistory(page: Page) {
  await expect(
    page
      .getByRole("radiogroup", { name: "Olası kopya kayıtlar", exact: true })
      .getByRole("radio")
      .first(),
  ).toBeChecked();
}
test("Merge: a center approval uses only its scoped approval capability", async ({ page }) => {
  const state = await mockMerge(page);
  await openMerge(page);
  await activate(
    page
      .getByRole("radiogroup", { name: "Öneri durumu", exact: true })
      .getByRole("radio", { name: "Merkez onayları", exact: true }),
  );
  await selectPair(page);
  await expect(page.getByLabel("Gerekçe", { exact: false })).toHaveValue("Pinned approval reason");
  await expect(page.getByLabel("Gerekçe", { exact: false })).toBeDisabled();
  await review(page);
  await activate(page.getByRole("button", { name: "Bu merkez için onay ver", exact: true }));
  await expectCompletion(page, "Birleştirme onaylandı");
  expect(state.approved).toBe(true);
  expect(state.merged).toBe(false);
  expect(state.writes.map((x) => x.op)).toEqual(["person_merge_approve_v1"]);
});

test("Merge: center approvals stay visible when the scoped directory is empty", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 930 });
  const state = await mockMerge(page);
  state.showApprovals = false;
  await openMerge(page);
  const approvals = page.getByRole("radio", { name: "Merkez onayları", exact: true });
  await expect(approvals).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 930 });
  await expect(approvals).toBeInViewport({ ratio: 1 });
  await activate(approvals);
  await expect(page.getByText("Bu merkezde incelenecek onay yok.", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("Merge: comparison shows exact package names, including an older purchased version", async ({
  page,
}) => {
  await mockMerge(page);
  const recorded = "2026-11-14T11:00:00Z";
  const reply = (data: unknown) => ({ json: { ok: true, data, trace_id: I.org } });
  const catalog = { ...product, terms: { ...product.terms, name: "8 derslik paket" } };
  const right = (personId: string): EntitlementView => ({
    sale_id: personId === I.self ? I.agreement : I.availability,
    person_id: personId,
    product_version_id: personId === I.self ? I.role : catalog.version_id,
    kind: "credits",
    start_date: "2026-11-01",
    end_date: "2026-12-31",
    timezone: "Europe/Istanbul",
    state: "active",
    sale_state: "active",
    available: personId === I.self ? 1 : 5,
    reserved: 0,
    consumed: 0,
    deficit: 0,
    quotas: [],
    deficit_scopes: [],
  });
  await page.route("**/functions/v1/backend-v1/entitlements_get_v1", (route) => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center });
    expect(request).not.toHaveProperty("include_purchase_summary");
    return route.fulfill(reply([right(request.person_id)]));
  });
  await page.route("**/functions/v1/backend-v1/products_list_v1", (route) =>
    route.fulfill(reply({ items: [catalog], as_of: recorded, next_cursor: null })),
  );
  await page.route("**/functions/v1/backend-v1/person_get_v1", (route) => {
    const request = route.request().postDataJSON();
    if (!request.profile_payment_page) return route.fallback();
    if (request.person_id !== I.self) return route.fallback();
    expect(request).toMatchObject({ person_id: I.self, center_id: I.center });
    return route.fulfill(
      reply({
        id: I.self,
        display_name: "Örnek Yönetici",
        version: 3,
        relationships: [],
        discipline_relationships: [],
        profile_payments: {
          status: "available",
          currencies: ["TRY"],
          next_cursor: null,
          as_of: recorded,
          items: [
            {
              id: I.room,
              kind: "package_sale",
              label: "Başka bir satış",
              occurred_at: recorded,
              amount_minor: "10000",
              currency: "TRY",
            },
            {
              id: I.agreement,
              kind: "package_sale",
              label: "Deneme dersi",
              occurred_at: recorded,
              amount_minor: "10000",
              currency: "TRY",
            },
          ],
        },
      }),
    );
  });
  await openMerge(page);
  const comparison = page.getByRole("grid", { name: "Birleştirilecek kayıtların karşılaştırması" });
  const rights = comparison.getByRole("row").filter({ hasText: "Hak" });
  await expect(rights.locator("td").nth(1)).toHaveText("8 derslik paket, 5 hak kaldı");
  await expect(rights.locator("td").nth(2)).toHaveText("Deneme dersi, 1 hak kaldı");
  const payments = comparison.getByRole("row").filter({ hasText: "Ödemeler" });
  await expect(payments.getByRole("gridcell").nth(0)).toContainText("—");
  await expect(payments.getByRole("gridcell").nth(1)).toHaveText("2 kayıt");
  await expect(page.getByText("Kayıt 2 → Kayıt 1", { exact: true })).toHaveCount(3);
});

test("Merge: comparison uses the matching creation audit and every authorized payment page", async ({
  page,
}) => {
  await mockMerge(page);
  const snapshot = "2026-11-15T00:00:00Z";
  const id = (number: number) => `019a7b00-0000-7000-8000-${String(number).padStart(12, "0")}`;
  const reply = (data: unknown) => ({ json: { ok: true, data, trace_id: I.org } });
  const creation: AuditView = {
    id: id(201),
    action: "person_create_v1",
    subject: { type: "people", id: I.instructor },
    actor_display: "Bahar Örnek",
    created_at: "2026-10-19T22:13:00Z",
    module: "M03",
    result: "recorded",
    reason: null,
    diff: null,
  };
  const auditCursors: (string | undefined)[] = [];
  await page.route("**/functions/v1/backend-v1/audit_list_v1", (route) => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      module: "M03",
      result: "recorded",
    });
    expect(request).not.toHaveProperty("interval");
    if (request.query === I.self)
      return route.fulfill({
        status: 403,
        json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.org } },
      });
    expect(request.query).toBe(I.instructor);
    auditCursors.push(request.page.cursor);
    const items: AuditView[] = request.page.cursor
      ? [
          creation,
          {
            ...creation,
            id: id(203),
            action: "person_update_v1",
            actor_display: "Kaydı değiştiren",
            created_at: "2026-10-23T07:00:00Z",
          },
        ]
      : [
          {
            ...creation,
            id: id(202),
            subject: { type: "people", id: I.room },
            actor_display: "Başka kişi",
            created_at: "2026-10-15T07:00:00Z",
          },
        ];
    return route.fulfill(
      reply({ items, as_of: snapshot, next_cursor: request.page.cursor ? null : "creation-page" }),
    );
  });
  const paymentCursors: (string | undefined)[] = [];
  const payment = (index: number): MemberProfilePaymentEntry => ({
    id: id(220 + index),
    kind: index === 0 ? "package_sale" : "collection",
    currency: "TRY",
    amount_minor: "10000",
    occurred_at: "2026-11-10T00:00:00Z",
  });
  await page.route("**/functions/v1/backend-v1/person_get_v1", (route) => {
    const request = route.request().postDataJSON();
    if (!request.profile_payment_page) return route.fallback();
    const { cursor } = request.profile_payment_page;
    expect(request).toMatchObject({
      org_id: I.org,
      center_id: I.center,
      profile_payment_page: { limit: 20 },
    });
    const withPayments = request.person_id === I.instructor;
    expect([I.instructor, I.self]).toContain(request.person_id);
    if (withPayments) paymentCursors.push(cursor);
    const history: MemberProfilePayments = {
      status: "available",
      as_of: snapshot,
      currencies: withPayments ? ["TRY"] : [],
      items: withPayments
        ? cursor
          ? [payment(20)]
          : Array.from({ length: 20 }, (_, index) => payment(index))
        : [],
      next_cursor: withPayments && !cursor ? "payment-page" : null,
    };
    return route.fulfill(
      reply({
        id: request.person_id,
        display_name: "Sentetik karşılaştırma kaydı",
        version: 3,
        relationships: [],
        discipline_relationships: [],
        profile_payments: history,
      } satisfies PersonView),
    );
  });

  await openMerge(page);
  await selectPair(page);
  const comparison = page.getByRole("grid", { name: "Birleştirilecek kayıtların karşılaştırması" });
  const creator = comparison.getByRole("row").filter({ hasText: "Kaydı açan" });
  const payments = comparison.getByRole("row").filter({ hasText: "Ödemeler" });
  await expect(creator.getByRole("gridcell").nth(0)).toHaveText("Bahar Örnek, 20 Eki 2026");
  await expect(creator.getByRole("gridcell").nth(1)).toContainText("—");
  await expect(payments.getByRole("gridcell").nth(0)).toHaveText("21 kayıt");
  await expect(payments.getByRole("gridcell").nth(1)).toHaveText("0 kayıt");
  await expect(comparison.locator("tbody tr > td:first-child")).toHaveText([
    "Ad soyad",
    "E-posta",
    "Telefon",
    "Hesap",
    "Kaydı açan",
    "Durum",
    "Hak",
    "Rezervasyon",
    "Ödemeler",
    "Açık borç",
    "Belge kabulü",
  ]);
  expect(auditCursors).toEqual([undefined, "creation-page"]);
  expect(paymentCursors).toEqual([undefined, "payment-page"]);
});

test("Merge: a succeeded receipt with no cached result never replays its writer", async ({
  page,
}) => {
  const state = await mockMerge(page);
  await openMerge(page);
  await selectPair(page);
  await page.getByLabel("Gerekçe", { exact: false }).fill("Fixture receipt recovery");
  await page.getByLabel("Gerekçe", { exact: false }).press("Tab");
  await expect(
    page.getByText("Güncel birleşim önizlemesi yüklendi.", { exact: true }),
  ).toBeVisible();
  await review(page);
  state.lostReply = true;
  state.failResult = 1;
  state.receiptAvailable = false;
  await activate(page.getByRole("button", { name: "Kayıtları birleştir", exact: true }));
  await activate(page.getByRole("button", { name: "İşlem durumunu oku", exact: true }));
  await expect(page.getByRole("button", { name: "Sonucu yeniden oku", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Aynı isteği yeniden dene", exact: true }),
  ).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Sonucu yeniden oku", exact: true }));
  await expectCompletion(page, "Kayıtlar birleştirildi");
  expect(state.writes).toHaveLength(1);
  expect(state.effects).toBe(1);
});

test("Merge: a denied directory clears private selection and offers only explicit retry", async ({
  page,
}) => {
  const state = await mockMerge(page);
  state.directoryDenied = true;
  await openMerge(page);
  await expect(
    page.getByText("Birleştirme istekleri okunamadı. Yeniden dene.", { exact: true }),
  ).toBeVisible();
  expect(state.reads).toHaveLength(1);
  await expect(
    page.getByRole("grid", { name: "Birleştirilecek kayıtların karşılaştırması", exact: true }),
  ).toHaveCount(0);
  await activate(page.getByRole("button", { name: "Güncel durumu oku", exact: true }));
  await expect.poll(() => state.reads.length).toBe(2);
  expect(state.writes).toHaveLength(0);
});

async function readProfileFinance(page: Page) {
  await activate(page.getByRole("button", { name: "Tahsilat al", exact: true }));
  const drawer = page.getByRole("dialog", { name: "Tahsilat al", exact: true });
  await drawer.getByRole("textbox", { name: "Para birimi", exact: true }).fill("TRY");
  const financeResponse = page.waitForResponse((response) =>
    carriesRead(response.request(), "finance_get_v1"),
  );
  await activate(drawer.getByRole("button", { name: "Finansı getir", exact: true }));
  const result = await backendReadResult(await financeResponse, "finance_get_v1");
  await activate(drawer.getByRole("button", { name: "Vazgeç", exact: true }));
  return result as { data: FinanceView };
}

test("Merge: returning to a warm canonical profile rereads old rights and debt in the same SPA document", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-18T08:00:00Z"));
  const f = await mockMemberLifecycle(page, { studentActive: true });
  const reads = { rights: 0, finance: 0 };
  const linkedDebt: FinanceView["debts"][number] = {
    id: "019a7b00-0000-7000-8000-000000000098",
    remaining_minor: "1700",
    due_at: "2027-02-15T00:00:00Z",
    center_id: I.center,
    version: 1,
  };
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1)!;
    if (op === "entitlements_get_v1") reads.rights++;
    if (op === "finance_get_v1") {
      expect(route.request().postDataJSON()).toMatchObject({
        org_id: I.org,
        center_id: I.center,
        person_id: I.instructor,
        currency: "TRY",
      });
      reads.finance++;
    }
    return route.fallback();
  });
  // Load finance into the existing profile as well as its initial rights snapshot.
  await readProfileFinance(page);
  await expect.poll(() => reads.finance).toBeGreaterThan(0);
  await expect(page.getByText("8", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("₺1.000,00", { exact: true }).first()).toBeVisible();
  const warmRights = reads.rights,
    warmFinance = reads.finance;
  const documentTime = await page.evaluate(() => performance.timeOrigin);
  const state = await mockMerge(page, true);
  await clickWorkspaceLink(page, "Üyeler");
  const merge = page.getByRole("link", { name: "Kişileri birleştir", exact: true });
  await expect(merge).toHaveAttribute("href", /\/people\/merge$/);
  await expect(merge).toHaveAccessibleDescription("37 birleştirme önerisi");
  await expect(merge.getByText("37", { exact: true })).toBeVisible();
  expect(state.summaryReads).toBe(1);
  await activate(merge);
  await selectPair(page);
  await page.getByLabel("Gerekçe", { exact: false }).fill("Kontrollü tarihçe birleştirme");
  await page.getByLabel("Gerekçe", { exact: false }).press("Tab");
  await expect(
    page.getByText("Güncel birleşim önizlemesi yüklendi.", { exact: true }),
  ).toBeVisible();
  await review(page);
  await activate(page.getByRole("button", { name: "Kayıtları birleştir", exact: true }));
  await expectCompletion(page, "Kayıtlar birleştirildi");
  expect(state.merged).toBe(true);
  // The backend owns aggregation/history; this fixture models its newer canonical view.
  f.rights[0]!.available = 15;
  f.rights.push({
    ...f.rights[0]!,
    sale_id: I.agreement,
    person_id: I.self,
    account_id: I.room,
    available: 42,
  });
  f.debts.push(linkedDebt);
  f.person.display_name = "Birleşmiş sentetik kişi";
  f.person.linked_person_ids = [I.instructor, I.self];
  const linkedCredit = "350";
  await page.route("**/functions/v1/backend-v1/*", (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1);
    const r = route.request().postDataJSON();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, trace_id: I.org } });
    if (op === "finance_get_v1") {
      expect(r).toMatchObject({
        org_id: I.org,
        center_id: I.center,
        person_id: I.instructor,
        currency: "TRY",
      });
      reads.finance++;
      return send({
        person_id: I.instructor,
        currency: "TRY",
        credit_available_minor: linkedCredit,
        debts: f.debts,
        movements: { items: [], next_cursor: null, as_of: "2026-11-18T08:00:00Z" },
      });
    }
    if (op === "reservation_list_v1" && r.person_id === I.self) {
      expect(r).toMatchObject({ org_id: I.org, center_id: I.center, time_filter: "all" });
      return send({
        items: [
          {
            id: I.availability,
            session_id: I.lesson,
            person_id: I.self,
            state: "completed",
            mode: "flexible",
            version: 1,
          },
        ],
        next_cursor: null,
        as_of: "2026-11-18T08:00:00Z",
      });
    }
    if (op === "session_get_v1" && r.session_id === I.lesson) {
      return send({
        id: I.lesson,
        class_id: null,
        discipline_id: I.discipline,
        format: "group",
        starts_at: "2026-11-15T14:00:00Z",
        ends_at: "2026-11-15T15:00:00Z",
        state: "occurred",
        attendance_state: "closed",
        version: 1,
        assignments: [],
        title: "Birleşen kaydın dersi",
        capacity: {
          total: 8,
          held: 1,
          remaining: 7,
          category_held: null,
          category_remaining: null,
          room_capacity: null,
        },
      });
    }
    if (op === "attendance_get_v1" && r.session_id === I.lesson) {
      return send({
        session_id: I.lesson,
        session_version: 1,
        revision: 1,
        closure_state: "closed",
        entries: [{ reservation_id: I.availability, person_id: I.self, result: "attended" }],
      });
    }
    return route.fallback();
  });
  await activate(page.getByRole("link", { name: "Üye profilini aç", exact: true }));
  await expect(
    page.getByRole("heading", { name: f.person.display_name, exact: true }),
  ).toBeVisible();
  await expect.poll(() => reads.rights).toBeGreaterThan(warmRights);
  await expect(page.getByText("15", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("42", { exact: true }).first()).toBeVisible();
  const { data } = await readProfileFinance(page);
  expect(data.debts).toEqual([
    expect.objectContaining({ id: lifecycleIds.debt, remaining_minor: "100000" }),
    linkedDebt,
  ]);
  expect(data.credit_available_minor).toBe(linkedCredit);
  expect(reads.finance).toBeGreaterThan(warmFinance);
  await expect(page.getByText("₺1.017,00", { exact: true }).first()).toBeVisible();
  await activate(page.getByRole("tab", { name: "Rezervasyon ve yoklama", exact: true }));
  const historical = page.getByRole("row").filter({ hasText: "Birleşen kaydın dersi" });
  await expect(historical.getByText("Geldi", { exact: true })).toBeVisible();
  expect(state.effects).toBe(1);
  await clickWorkspaceLink(page, "Üyeler");
  await expect(merge).toHaveAccessibleDescription("0 birleştirme önerisi");
  expect(state.summaryReads).toBe(2);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTime);
});
test("Merge: confirmed write resets page-two cursor and reads only fresh first page", async ({
  page,
}) => {
  const state = await mockMerge(page, false, true);
  await openMerge(page);
  const suggestions = page.getByRole("radiogroup", { name: "Olası kopya kayıtlar", exact: true });
  const comparedNames = page
    .getByRole("grid", { name: "Birleştirilecek kayıtların karşılaştırması", exact: true })
    .getByRole("row")
    .filter({ hasText: "Ad soyad" })
    .locator("td:not(:first-child)");
  await expect(suggestions.getByText("İlk sayfa üyesi", { exact: true })).toBeVisible();
  await expect(comparedNames).toHaveText(["İlk sayfa üyesi", "Diğer kaynak"]);
  const nextDirectory = page.getByRole("button", {
    name: "Sonraki: Olası kopya kayıtlar",
    exact: true,
  });
  await expect(nextDirectory).toHaveCount(1);
  await activate(nextDirectory);
  await expect(suggestions.getByText("Örnek Eğitmen", { exact: true })).toBeVisible();
  await expect(comparedNames).toHaveText(["Örnek Eğitmen", "Örnek Yönetici"]);
  await selectPair(page);
  await page.getByLabel("Gerekçe", { exact: false }).fill("Kontrollü birleştirme");
  await page.getByLabel("Gerekçe", { exact: false }).press("Tab");
  await expect(
    page.getByText("Güncel birleşim önizlemesi yüklendi.", { exact: true }),
  ).toBeVisible();
  await review(page);
  await activate(page.getByRole("button", { name: "Kayıtları birleştir", exact: true }));
  await expectCompletion(page, "Kayıtlar birleştirildi");

  const afterWrite = state.reads.filter((read) => read.afterWrite && read.status === "suggested");
  expect(afterWrite.filter((read) => read.cursor)).toHaveLength(0);
  expect(afterWrite).toHaveLength(1);
  expect(state.writes).toHaveLength(1);
  await expect(suggestions.getByText("İlk sayfa üyesi", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Önceki: Olası kopya kayıtlar", exact: true }),
  ).toHaveCount(0);
  await activate(nextDirectory);
  await expect(suggestions.getByText("Üçüncü sayfa üyesi", { exact: true })).toBeVisible();
  await expect(comparedNames).toHaveText(["Üçüncü sayfa üyesi", "Diğer kaynak"]);
  expect(state.reads.filter((read) => read.cursor === "fresh-native-next")).toHaveLength(1);
  expect(
    state.reads.filter((read) => read.afterWrite && read.cursor === "stale-native-next"),
  ).toHaveLength(0);
  expect(state.writes).toHaveLength(1);
});

test("Merge: manual comparison keeps both independently paginated pickers", async ({ page }) => {
  const state = await mockMerge(page);
  state.dismissed = true;
  await openMerge(page);
  await activate(page.getByRole("button", { name: "İki kişi kaydı seç", exact: true }));
  await expect(
    page.getByRole("heading", { name: "İki kişi kaydı seç", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sonraki: Kayıt 1", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Sonraki: Kayıt 2", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Önceki: Kayıt 1", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Önceki: Kayıt 2", exact: true })).toHaveCount(1);
});

test("Merge: reads all scoped reservation pages and matches document acceptance by person ID", async ({
  page,
}) => {
  await mockMerge(page);
  const asOf = "2026-11-15T00:00:00Z";
  const send = (data: unknown) => ({ json: { ok: true, trace_id: I.org, data } });
  const reservations = [
    {
      id: I.agreement,
      session_id: I.lesson,
      person_id: I.instructor,
      state: "active",
      mode: "flexible",
      version: 1,
    },
    {
      id: I.discipline,
      session_id: I.lesson,
      person_id: I.instructor,
      state: "completed",
      mode: "flexible",
      version: 2,
    },
  ];
  const reservationCursors: (string | undefined)[] = [];
  await page.route("**/functions/v1/backend-v1/reservation_list_v1", (route) => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center, time_filter: "all" });
    if (request.person_id === I.self) {
      return route.fulfill({
        status: 403,
        json: { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: I.org } },
      });
    }
    expect(request.person_id).toBe(I.instructor);
    const cursor = request.page.cursor;
    reservationCursors.push(cursor);
    return route.fulfill(
      send({
        items: [reservations[cursor ? 1 : 0]],
        next_cursor: cursor ? null : "native-next",
        as_of: asOf,
      }),
    );
  });
  const summary = {
    published_documents: 1,
    unpublished_files: 0,
    pending_members: 2,
    total_members: 3,
    last_publication: asOf,
    acceptance_records: 1,
  };
  await page.route("**/functions/v1/backend-v1/document_directory_get_v1", (route) => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({ org_id: I.org, center_id: I.center, scope: "center" });
    const base = { summary, next_cursor: null, as_of: asOf, history_available: true };
    if (request.view === "documents")
      return route.fulfill(
        send({
          ...base,
          view: "documents",
          items: [
            {
              key: "doc",
              kind: "document",
              document_id: I.room,
              file_id: null,
              name: "Kural",
              created_at: asOf,
              expires_at: null,
              state: "published",
              scope: "center",
              read_only: false,
              latest_version: {
                version_id: I.role,
                version: 1,
                version_label: "v1",
                published_at: asOf,
                effective_at: asOf,
                requirements: [],
              },
              version_count: 1,
              required_members: 3,
              pending_members: 2,
              acceptance_records: 1,
            },
          ],
        }),
      );
    expect(request).toMatchObject({
      view: "acceptances",
      document_id: I.room,
      acceptance_filter: "all",
    });
    expect(["Örnek Eğitmen", "Örnek Yönetici"]).toContain(request.query);
    const instructor = request.query === "Örnek Eğitmen";
    const requirement = (personId: string, accepted: boolean) => ({
      key: personId,
      kind: "requirement",
      person_id: personId,
      display_name: request.query,
      context: { gate: "reservation", subject: { type: "sessions", id: I.lesson } },
      document_id: I.room,
      required_version_id: I.role,
      accepted,
      status: accepted ? "valid" : "missing",
      evidence_id: accepted ? I.agreement : null,
      evidence_version_id: accepted ? I.role : null,
      evidence_at: accepted ? asOf : null,
      evidence_matches_version: accepted ? true : null,
    });
    return route.fulfill(
      send({
        ...base,
        view: "acceptances",
        items: instructor
          ? [requirement(I.instructor, true), requirement(I.agreement, false)]
          : [requirement(I.self, false)],
      }),
    );
  });
  await openMerge(page);
  const comparison = page.getByRole("grid", { name: "Birleştirilecek kayıtların karşılaştırması" });
  const booking = comparison.getByRole("row").filter({ hasText: "Rezervasyon" });
  await expect(booking.locator("td").nth(1)).toHaveText("2 kayıt");
  await expect(booking.locator("td").nth(2)).toContainText("Bilgi okunamadı");
  const documents = comparison.getByRole("row").filter({ hasText: "Belge kabulü" });
  await expect(documents.locator("td").nth(1)).toHaveText("Tümü kabul");
  await expect(documents.locator("td").nth(2)).toHaveText("Kabul bekliyor");
  for (const label of ["Kaydı açan", "Ödemeler"]) {
    const row = comparison.getByRole("row").filter({ has: page.getByText(label, { exact: true }) });
    await expect(row.getByRole("gridcell", { name: "Bilgi okunamadı", exact: true })).toHaveCount(
      2,
    );
    await expect(row.getByText("—", { exact: true })).toHaveCount(2);
  }
  expect(reservationCursors).toEqual([undefined, "native-next"]);
});

// Kabul kilidi (lock-shot.ts): Kişileri birleştir, bu dosyanın birleştirme fixture'ıyla seçili çift.
lockShots("kisileri-birlestir", {
  open: async (page) => {
    await page.clock.setFixedTime(new Date("2026-11-18T08:00:00Z"));
    await mockMerge(page);
    await openMerge(page);
    await selectPair(page);
  },
});
