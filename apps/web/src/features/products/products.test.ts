import { beforeEach, expect, it, vi } from "vitest";
import type { ProductView } from "@ftksaas/api-contracts";
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: vi.fn(async () => ({ call })) }));
import {
  productDraft,
  productIntent,
  writeProduct,
  readProductResult,
  readProductsPage,
  readProductsManagementPage,
  readProductHistory,
  productStateIntent,
  readProductReceipt,
  productTermsEqual,
  productDraftIntent,
  productDraftErrors,
} from "./products";

const managedBase = () => ({
  ...structuredClone(base),
  name: base.terms.name,
  version: 4,
  state: "active" as const,
  created_at: "2026-11-15T00:00:00Z",
  active_right_holders: 3,
  version_number: 4,
});

it("pins lifecycle version and reason without publishing terms or mutating the source", async () => {
  const source = managedBase();
  const intent = productStateIntent(scope, source, "close", "  Açık gerekçe  ");
  expect(intent.request).toMatchObject({
    product_id: base.id,
    expected_version: 4,
    action: "close",
    reason: "Açık gerekçe",
  });
  expect(intent.request).not.toHaveProperty("terms");
  expect(() => productStateIntent(scope, source, "open", "gerekçe")).toThrow("PRODUCT_INVALID");
  expect(() => productStateIntent(scope, source, "archive", " ")).toThrow();
  call.mockResolvedValueOnce({ primary_id: base.id });
  await writeProduct(intent);
  expect(call).toHaveBeenLastCalledWith(
    "product_state_set_v1",
    expect.objectContaining(intent.request),
  );
  expect(source.state).toBe("active");
});

it("rereads only the selected product and requires its newer lifecycle version", async () => {
  const intent = productStateIntent(scope, managedBase(), "archive", "Gerekçe");
  const result = { ...managedBase(), state: "archived", version: 5 };
  call.mockResolvedValueOnce({ view: "products", items: [result] });
  expect(await readProductResult(intent, base.id)).toEqual(result);
  expect(call).toHaveBeenLastCalledWith(
    "products_management_list_v1",
    expect.objectContaining({ product_id: base.id, status: "all", page: { limit: 1 } }),
  );
  call.mockResolvedValueOnce({ view: "products", items: [{ ...result, version: 4 }] });
  await expect(readProductResult(intent, base.id)).rejects.toThrow("PRODUCT_RESULT_UNAVAILABLE");
});

it("binds version history cursors to one product and rejects another product's rows", async () => {
  call.mockResolvedValueOnce({
    view: "versions",
    items: [{ id: base.version_id, product_id: base.id, terms: base.terms }],
    next_cursor: "next",
  });
  await readProductHistory(scope, base.id, "versions", "cursor");
  expect(call).toHaveBeenLastCalledWith(
    "products_management_list_v1",
    expect.objectContaining({
      product_id: base.id,
      view: "versions",
      page: { limit: 20, cursor: "cursor" },
    }),
  );
  call.mockResolvedValueOnce({
    view: "versions",
    items: [{ id: base.version_id, product_id: scope.centerId, terms: base.terms }],
  });
  await expect(readProductHistory(scope, base.id, "versions")).rejects.toThrow(
    "PRODUCT_SOURCE_UNAVAILABLE",
  );
});

it("publishes a renamed managed product with its product version and rereads immutable history", async () => {
  const source = managedBase();
  const draft = productDraft(source);
  draft.name = "Yeni sürüm adı";
  const intent = productIntent(scope, draft, source);
  expect(intent.request.expected_version).toBe(4);
  expect(intent.request.terms.name).toBe("Yeni sürüm adı");
  expect(source.terms.name).toBe(base.terms.name);
  call.mockResolvedValueOnce({
    view: "versions",
    items: [{ id: base.version_id, product_id: base.id, terms: intent.request.terms }],
  });
  expect(await readProductResult(intent, base.version_id)).toEqual({
    id: base.id,
    version_id: base.version_id,
    terms: intent.request.terms,
  });
});

it("uses server management filters and keeps canonical center totals separate from the page", async () => {
  const totals = { on_sale: 7, closed: 2, archived: 1, active_right_holders: 11, last_30_days: [] };
  call.mockResolvedValueOnce({ view: "products", items: [], next_cursor: "next", totals });
  const result = await readProductsManagementPage(scope, "off", "  paket  ", "cursor");
  expect(call).toHaveBeenLastCalledWith(
    "products_management_list_v1",
    expect.objectContaining({
      org_id: scope.orgId,
      center_id: scope.centerId,
      view: "products",
      status: "closed",
      query: "paket",
      include_timed_products: true,
      page: { limit: 20, cursor: "cursor" },
    }),
  );
  expect(result.totals).toEqual(totals);
  expect(result.next_cursor).toBe("next");
});

it("rejects a management response containing history rows instead of products", async () => {
  call.mockResolvedValueOnce({
    view: "products",
    items: [{ id: base.id, product_id: base.id, terms: base.terms }],
  });
  await expect(readProductsManagementPage(scope, "all", "")).rejects.toThrow(
    "PRODUCT_SOURCE_UNAVAILABLE",
  );
});
const scope = {
  accountId: "019a7b00-0000-7000-8000-000000000002",
  orgId: "019a7b00-0000-7000-8000-000000000003",
  centerId: "019a7b00-0000-7000-8000-000000000004",
};
const base: ProductView = {
  id: "019a7b00-0000-7000-8000-000000000021",
  version_id: "019a7b00-0000-7000-8000-000000000022",
  terms: {
    name: "Sentetik paket",
    kind: "credits",
    booking_mode: "flexible",
    credits: 8,
    price_minor: "9007199254740993",
    currency: "TRY",
    freeze: { enabled: false, extends_validity: false },
    refund: { method: "credit_ratio" },
    quota: null,
    scopes: [
      {
        scope_kind: "center_discipline",
        center_id: scope.centerId,
        discipline_id: "019a7b00-0000-7000-8000-000000000009",
        class_id: "019a7b00-0000-7000-8000-000000000008",
        usage_targets: ["lesson"],
      },
    ],
  },
};
beforeEach(() => call.mockReset());
it("publishes explicit Business usage centers without changing the selling center", () => {
  const second = "019a7b00-0000-7000-8000-000000000090";
  const foreign = "019a7b00-0000-7000-8000-000000000091";
  const draft = productDraft(base);
  draft.scopeKind = "selected_centers";
  draft.usageCenterIds = [scope.centerId, second];
  const intent = productIntent(scope, draft, undefined, [], [scope.centerId, second]);
  expect(intent.request.center_id).toBe(scope.centerId);
  expect(intent.request.terms.scopes.map((row) => row.center_id)).toEqual([scope.centerId, second]);
  draft.usageCenterIds = [scope.centerId, foreign];
  expect(() => productIntent(scope, draft, undefined, [], [scope.centerId, second])).toThrow(
    "PRODUCT_SCOPE_REQUIRED",
  );
});
it("preserves exact minor money and narrow existing scopes without broadening to the selected center", () => {
  const draft = productDraft(base);
  draft.scopes = ["event"];
  draft.disciplineId = "";
  draft.scopeKind = "center_all_disciplines";
  const intent = productIntent(scope, draft, base);
  base.terms.scopes[0]!.usage_targets.push("event");
  expect(intent.request.terms.price_minor).toBe("9007199254740993");
  expect(intent.request.terms.scopes[0]).toMatchObject({
    scope_kind: "center_discipline",
    class_id: "019a7b00-0000-7000-8000-000000000008",
    usage_targets: ["lesson"],
  });
  base.terms.scopes[0]!.usage_targets.pop();
});
it("requires explicit new terms and a native scope and never copies drawing defaults", () => {
  const draft = productDraft();
  expect(draft.price).toBe("");
  expect(draft.credits).toBe("");
  expect(draft.currency).toBe("");
  expect(() => productIntent(scope, draft)).toThrow();
  Object.assign(draft, {
    name: "Yeni",
    kind: "timed",
    bookingMode: "flexible",
    refundMethod: "time_ratio",
    price: "0",
    currency: "TRY",
    scopeKind: "center_discipline",
    disciplineId: base.terms.scopes[0]!.discipline_id,
    scopes: ["group", "private"],
    quotaPeriod: "week",
    quotaLimit: "2",
  });
  expect(() => productIntent(scope, draft)).toThrow("PRODUCT_SCOPE_REQUIRED");
  const intent = productIntent(scope, draft, undefined, [draft.disciplineId]);
  expect(intent.request.terms).toMatchObject({
    kind: "timed",
    credits: null,
    quota: { period: "week", limit: 2 },
  });
  draft.price = "9223372036854775808";
  expect(() => productIntent(scope, draft, undefined, [draft.disciplineId])).toThrow();
});
it("uses one frozen publish key for retries, fresh request IDs, and no nonexistent preview or version field", async () => {
  const intent = productIntent(scope, productDraft(base), base);
  call.mockResolvedValue({ primary_id: base.version_id });
  await writeProduct(intent);
  await writeProduct(intent);
  expect(call.mock.calls.map(([operation]) => operation)).toEqual([
    "product_publish_v1",
    "product_publish_v1",
  ]);
  const first = call.mock.calls[0]![1],
    second = call.mock.calls[1]![1];
  expect(first.operation_key).toBe(second.operation_key);
  expect(first.request_id).not.toBe(second.request_id);
  expect(first).not.toHaveProperty("preview");
  expect(first).not.toHaveProperty("expected_version");
  expect(first).not.toHaveProperty("validityDays");
});
it("reads the exact acknowledged version across native cursors and rejects a wrong product or receipt kind", async () => {
  const intent = productIntent(scope, productDraft(base), base);
  call
    .mockResolvedValueOnce({ items: [], next_cursor: "native-next" })
    .mockResolvedValueOnce({ items: [base], next_cursor: null });
  expect(await readProductResult(intent, base.version_id)).toEqual(base);
  expect(call.mock.calls[1]![1].page.cursor).toBe("native-next");
  call.mockResolvedValue({ items: [{ ...base, id: scope.accountId }], next_cursor: null });
  await expect(readProductResult(intent, base.version_id)).rejects.toThrow(
    "PRODUCT_RESULT_UNAVAILABLE",
  );
  call.mockResolvedValue({
    operation: intent.operation,
    key: intent.request.operation_key,
    result_reference: { type: "sales", id: base.version_id },
  });
  await expect(readProductReceipt(intent)).rejects.toThrow("PRODUCT_RECEIPT_UNAVAILABLE");
});
it("keeps the product reader native and cursor-bound, without invented status or query fields", async () => {
  call.mockResolvedValue({ items: [base], next_cursor: null });
  await readProductsPage(scope, "cursor-one");
  expect(call.mock.calls[0]).toEqual([
    "products_list_v1",
    expect.objectContaining({
      org_id: scope.orgId,
      center_id: scope.centerId,
      include_timed_products: true,
      page: { limit: 20, cursor: "cursor-one" },
    }),
  ]);
  expect(call.mock.calls[0]![1]).not.toHaveProperty("query");
  expect(call.mock.calls[0]![1]).not.toHaveProperty("status");
});

it("compares every native term while accepting optional null projection members", () => {
  const value = structuredClone(base.terms);
  value.freeze.max_days = null;
  value.refund.used_unit_minor = null;
  value.scopes[0]!.event_id = null;
  expect(productTermsEqual(value, base.terms)).toBe(true);
  value.booking_mode = "priority";
  expect(productTermsEqual(value, base.terms)).toBe(false);
  value.booking_mode = base.terms.booking_mode;
  value.scopes[0]!.usage_targets = ["event"];
  expect(productTermsEqual(value, base.terms)).toBe(false);
});

it("compares quota values independently of JSON object member order", () => {
  const left = {
    ...structuredClone(base.terms),
    kind: "timed" as const,
    credits: null,
    quota: { period: "week" as const, limit: 2 },
  };
  const right = { ...structuredClone(left), quota: { limit: 2, period: "week" as const } };
  expect(productTermsEqual(left, right)).toBe(true);
  right.quota.limit = 3;
  expect(productTermsEqual(left, right)).toBe(false);
});

it("maps Grup/Özel/Atölye to native usage targets and narrows a single lesson format", () => {
  const open = structuredClone(base);
  delete open.terms.scopes[0]!.class_id;
  const draft = productDraft(open);
  expect(draft.scopes).toEqual(["group", "private"]);
  draft.scopes = ["private", "event"];
  draft.validityDays = "45";
  const narrowed = productIntent(scope, draft, open).request.terms;
  expect(narrowed.scopes[0]).toMatchObject({
    usage_targets: ["lesson", "event"],
    session_formats: ["private"],
  });
  expect(narrowed.suggested_validity_days).toBe(45);
  expect(productDraft({ terms: narrowed }).scopes).toEqual(["private", "event"]);
  draft.scopes = ["group", "private"];
  draft.validityDays = "";
  const both = productIntent(scope, draft, open).request.terms;
  expect(both.scopes[0]).not.toHaveProperty("session_formats");
  expect(both).not.toHaveProperty("suggested_validity_days");
  draft.validityDays = "3651";
  expect(() => productIntent(scope, draft, open)).toThrow();
});

it("reads the unarchived list for Tümü and asks history for newest rows first", async () => {
  const totals = { on_sale: 0, closed: 0, archived: 0, active_right_holders: 0, last_30_days: [] };
  call.mockResolvedValueOnce({ view: "products", items: [], next_cursor: null, totals });
  await readProductsManagementPage(scope, "all", "");
  expect(call.mock.calls[0]![1]).toMatchObject({ status: "not_archived" });
  call.mockResolvedValueOnce({ view: "sales", items: [], next_cursor: null, totals });
  await readProductHistory(scope, base.id, "sales");
  expect(call.mock.calls[1]![1]).toMatchObject({ view: "sales", order: "newest_first" });
});

it("saves and discards a package draft without the product version and rereads the draft", async () => {
  const source = managedBase();
  const draft = productDraft(source);
  draft.price = "150000";
  draft.versionNote = "  Aralık fiyatı ";
  const save = productDraftIntent(scope, draft, source, "save");
  expect(save.request).toMatchObject({
    product_id: base.id,
    draft: { action: "save" },
    version_note: "Aralık fiyatı",
    terms: { price_minor: "150000" },
  });
  expect(save.request).not.toHaveProperty("expected_version");
  const draftId = "019a7b00-0000-7000-8000-000000000031";
  call.mockResolvedValueOnce({
    view: "drafts",
    items: [
      {
        id: draftId,
        version: 1,
        target_product_id: base.id,
        terms: save.request.terms,
        version_note: "Aralık fiyatı",
      },
    ],
  });
  expect(await readProductResult(save, draftId)).toBeUndefined();
  call.mockResolvedValueOnce({
    view: "drafts",
    items: [{ id: draftId, version: 1, target_product_id: base.id, terms: base.terms }],
  });
  await expect(readProductResult(save, draftId)).rejects.toThrow("PRODUCT_RESULT_UNAVAILABLE");
  const discard = productDraftIntent(scope, draft, source, "discard", { id: draftId, version: 1 });
  expect(discard.request.draft).toEqual({ action: "discard", id: draftId, expected_version: 1 });
  expect(discard.request).not.toHaveProperty("version_note");
  call.mockResolvedValueOnce({ view: "drafts", items: [] });
  expect(await readProductResult(discard, draftId)).toBeUndefined();
  call.mockResolvedValueOnce({
    view: "drafts",
    items: [{ id: draftId, version: 1, target_product_id: base.id, terms: base.terms }],
  });
  await expect(readProductResult(discard, draftId)).rejects.toThrow("PRODUCT_RESULT_UNAVAILABLE");
  expect(() => productDraftIntent(scope, draft, source, "discard")).toThrow("PRODUCT_INVALID");
});

it("publishes a reviewed draft by consuming its exact version", () => {
  const source = managedBase();
  const intent = productIntent(scope, productDraft(source), source, [], [], {
    id: "019a7b00-0000-7000-8000-000000000031",
    version: 2,
  });
  expect(intent.request).toMatchObject({
    expected_version: 4,
    draft: { action: "publish", id: "019a7b00-0000-7000-8000-000000000031", expected_version: 2 },
  });
});
it("maps each package form problem to its own field with a user-facing message key", () => {
  const context = { editing: false, disciplineIds: ["d1"], usageCenterIds: [] };
  expect(productDraftErrors(productDraft(), context)).toEqual({
    name: "nameRequired",
    credits: "creditsInvalid",
    price: "priceRequired",
    scopeKind: "scopeRequired",
    scopes: "usageRequired",
    bookingMode: "bookingRequired",
    refundMethod: "refundRequired",
  });
  const draft = {
    ...productDraft(),
    name: "Yeni",
    kind: "timed" as const,
    price: "0",
    validityDays: "3651",
    scopeKind: "center_discipline" as const,
    disciplineId: "other",
    scopes: ["group" as const],
    quotaPeriod: "week" as const,
    freeze: true,
    bookingMode: "flexible" as const,
    refundMethod: "credit_ratio" as const,
  };
  expect(productDraftErrors(draft, context)).toEqual({
    validityDays: "validityInvalid",
    disciplineId: "disciplineRequired",
    quotaLimit: "quotaLimitInvalid",
    freezeDays: "freezeDaysInvalid",
    refundMethod: "refundTimedCreditRatio",
  });
  const fixed = {
    ...draft,
    validityDays: "30",
    disciplineId: "d1",
    quotaLimit: "2",
    freezeDays: "14",
    refundMethod: "used_at_unit_price" as const,
    currency: "TRY",
    refundUnit: "15.5",
  };
  expect(productDraftErrors(fixed, context)).toEqual({ refundUnit: "refundUnitInvalid" });
  expect(productDraftErrors({ ...fixed, refundUnit: "15,50" }, context)).toEqual({});
  // An existing package keeps its published scope, so only its own terms are checked.
  expect(
    productDraftErrors(
      { ...fixed, refundUnit: "15,50", scopeKind: "" },
      { ...context, editing: true },
    ),
  ).toEqual({});
});
