import { majorAmountForInput, parseMajorAmount } from "../../lib/money";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { gatheringBackend } from "../../lib/page-reads";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import type {
  ProductView,
  ProductTerms,
  RequestProductPublish,
  RequestProductStateSet,
  ProductManagementEntry,
} from "@ftksaas/api-contracts";
import type { ProductDraft } from "./product-editor";
import type { ProductFilter } from "./products-view";

export async function readProductsManagementPage(
  scope: ClientScope,
  filter: ProductFilter,
  query: string,
  cursor?: string,
  context?: AccountReadContext,
) {
  const backend = await scopedBackend(scope, undefined, context);
  const result = await backend.call("products_management_list_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    view: "products",
    // The reference's "Tümü" lists every package that is not archived.
    status:
      filter === "on"
        ? "on_sale"
        : filter === "off"
          ? "closed"
          : filter === "all"
            ? "not_archived"
            : filter,
    include_timed_products: true,
    ...(query.trim() ? { query: query.trim() } : {}),
    page: { limit: 20, ...(cursor ? { cursor } : {}) },
  });
  if (result.view !== "products") throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
  const ids = new Set<string>();
  const items = result.items.map((row) => {
    if (!("active_right_holders" in row)) throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
    z.uuid().parse(row.id);
    z.uuid().parse(row.version_id);
    z.number().int().positive().parse(row.version);
    z.number().int().positive().parse(row.version_number);
    z.enum(["active", "inactive", "archived"]).parse(row.state);
    if (ids.has(row.id)) throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
    ids.add(row.id);
    return row;
  });
  return { ...result, items };
}

export async function readProductsPage(
  scope: ClientScope,
  cursor?: string,
  context?: AccountReadContext,
) {
  const backend = await gatheringBackend(scope, undefined, context);
  const result = await backend.call("products_list_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    include_timed_products: true,
    page: { limit: 20, ...(cursor ? { cursor } : {}) },
  });
  const ids = new Set<string>();
  for (const row of result.items) {
    z.uuid().parse(row.id);
    z.uuid().parse(row.version_id);
    if (ids.has(row.id)) throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
    ids.add(row.id);
  }
  return result;
}
export function pricePerLesson(priceMinor: string, credits?: number | null) {
  if (!credits || !Number.isSafeInteger(credits) || credits < 0 || !/^\d+$/.test(priceMinor))
    return null;
  const lessons = BigInt(credits);
  return ((BigInt(priceMinor) + lessons / 2n) / lessons).toString();
}

export type ProductUsage = "group" | "private" | "event";
export function productUsage(scopes: ProductTerms["scopes"]): ProductUsage[] {
  const usage = new Set<ProductUsage>();
  for (const row of scopes) {
    if (row.usage_targets.includes("lesson"))
      for (const format of row.session_formats ?? ["group", "private"]) usage.add(format);
    if (row.usage_targets.includes("event")) usage.add("event");
  }
  return (["group", "private", "event"] as const).filter((value) => usage.has(value));
}
// Class or event restricted scopes keep their published usage; only open scopes can be narrowed.
export function productScopesEditable(scopes: ProductTerms["scopes"]) {
  return scopes.every((row) => !row.class_id && !row.event_id);
}
export function productDraft(base?: Pick<ProductView, "terms">, note?: string): ProductDraft {
  const terms = base?.terms,
    first = terms?.scopes[0];
  return {
    name: terms?.name ?? "",
    kind: terms?.kind === "timed" ? "timed" : "credit",
    bookingMode: terms?.booking_mode ?? "",
    refundMethod: terms?.refund.method ?? "",
    refundUnit: terms?.refund.used_unit_minor
      ? majorAmountForInput(terms.refund.used_unit_minor, terms.currency)
      : "",
    extendsValidity: terms?.freeze.extends_validity ?? false,
    scopeKind:
      first?.scope_kind === "center_discipline" || first?.scope_kind === "center_all_disciplines"
        ? first.scope_kind
        : "",
    disciplineId: first?.discipline_id ?? "",
    credits: String(terms?.credits ?? ""),
    price: terms?.price_minor ?? "",
    currency: terms?.currency ?? "",
    scopes: terms ? productUsage(terms.scopes) : [],
    validityDays: String(terms?.suggested_validity_days ?? ""),
    versionNote: note ?? "",
    quotaPeriod: terms?.quota?.period ?? "none",
    quotaLimit: String(terms?.quota?.limit ?? ""),
    freeze: terms?.freeze.enabled ?? false,
    freezeDays: String(terms?.freeze.max_days ?? ""),
    onSale: false,
  };
}
/** Form fields that can carry an inline validation message, in screen order. */
export const productDraftFields = [
  "name",
  "credits",
  "validityDays",
  "price",
  "scopeKind",
  "disciplineId",
  "usageCenterIds",
  "scopes",
  "quotaLimit",
  "freezeDays",
  "bookingMode",
  "refundMethod",
  "refundUnit",
] as const;
export type ProductDraftField = (typeof productDraftFields)[number];
export type ProductDraftError =
  | "nameRequired"
  | "nameTooLong"
  | "creditsInvalid"
  | "validityInvalid"
  | "priceRequired"
  | "priceInvalid"
  | "scopeRequired"
  | "disciplineRequired"
  | "usageCentersRequired"
  | "usageRequired"
  | "quotaLimitInvalid"
  | "freezeDaysInvalid"
  | "bookingRequired"
  | "refundRequired"
  | "refundTimedCreditRatio"
  | "refundUnitInvalid";
const wholeNumber = (value: string, maximum: number) => {
  const trimmed = value.trim();
  return /^[1-9]\d*$/.test(trimmed) && Number(trimmed) <= maximum;
};
const minorAmount = (value: string) =>
  /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;
/**
 * Field-level checks for the package form. They mirror {@link productTerms}, which stays the
 * boundary that builds the request; messages are locale keys under `products.errors`.
 */
export function productDraftErrors(
  draft: ProductDraft,
  context: { editing: boolean; disciplineIds: string[]; usageCenterIds: string[] },
): Partial<Record<ProductDraftField, ProductDraftError>> {
  const issue = (field: ProductDraftField, message: ProductDraftError) => ({
    code: "custom" as const,
    path: [field],
    message,
    input: draft[field as keyof ProductDraft],
  });
  // Required fields carry their message in the rule; dependent rules run even when they fail.
  const fields = z.object({
    name: z
      .string()
      .trim()
      .min(1, "nameRequired" satisfies ProductDraftError)
      .max(2000, "nameTooLong" satisfies ProductDraftError),
    price: z
      .string()
      .min(1, "priceRequired" satisfies ProductDraftError)
      .refine(minorAmount, "priceInvalid" satisfies ProductDraftError),
    bookingMode: z.enum(["priority", "flexible"], "bookingRequired" satisfies ProductDraftError),
    refundMethod: z.enum(
      ["none", "credit_ratio", "used_at_unit_price", "time_ratio"],
      "refundRequired" satisfies ProductDraftError,
    ),
    scopes: z
      .array(z.enum(["group", "private", "event"]))
      .min(1, "usageRequired" satisfies ProductDraftError),
  });
  const dependent = z.unknown().superRefine((_, ctx) => {
    if (draft.kind === "credit" && !wholeNumber(draft.credits, 2147483647))
      ctx.addIssue(issue("credits", "creditsInvalid"));
    if (draft.validityDays.trim() && !wholeNumber(draft.validityDays, 3650))
      ctx.addIssue(issue("validityDays", "validityInvalid"));
    if (
      draft.kind === "timed" &&
      draft.quotaPeriod !== "none" &&
      !wholeNumber(draft.quotaLimit, Number.MAX_SAFE_INTEGER)
    )
      ctx.addIssue(issue("quotaLimit", "quotaLimitInvalid"));
    if (draft.freeze && !wholeNumber(draft.freezeDays, Number.MAX_SAFE_INTEGER))
      ctx.addIssue(issue("freezeDays", "freezeDaysInvalid"));
    if (draft.kind === "timed" && draft.refundMethod === "credit_ratio")
      ctx.addIssue(issue("refundMethod", "refundTimedCreditRatio"));
    if (
      draft.refundMethod === "used_at_unit_price" &&
      parseMajorAmount(draft.refundUnit, draft.currency) === undefined
    )
      ctx.addIssue(issue("refundUnit", "refundUnitInvalid"));
    if (context.editing) return;
    if (!draft.scopeKind) ctx.addIssue(issue("scopeKind", "scopeRequired"));
    else if (
      draft.scopeKind === "center_discipline" &&
      !context.disciplineIds.includes(draft.disciplineId)
    )
      ctx.addIssue(issue("disciplineId", "disciplineRequired"));
    else if (draft.scopeKind === "selected_centers") {
      const chosen = [...new Set(draft.usageCenterIds ?? [])];
      if (
        chosen.length === 0 ||
        context.usageCenterIds.length < 2 ||
        chosen.some((id) => !context.usageCenterIds.includes(id))
      )
        ctx.addIssue(issue("usageCenterIds", "usageCentersRequired"));
    }
  });
  const errors: Partial<Record<ProductDraftField, ProductDraftError>> = {};
  for (const result of [fields.safeParse(draft), dependent.safeParse(draft)]) {
    if (result.success) continue;
    const { fieldErrors } = z.flattenError(result.error);
    for (const field of productDraftFields) {
      const message = (fieldErrors as Partial<Record<string, string[]>>)[field]?.[0];
      if (message && !errors[field]) errors[field] = message as ProductDraftError;
    }
  }
  return errors;
}
const amount = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const positive = (value: string, maximum = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(maximum))
    .parse(value);
export interface ProductPublishIntent {
  scope: ClientScope;
  operation: "product_publish_v1";
  request: Omit<RequestProductPublish, "request_id">;
  base?: ProductView & { version?: number };
  /** Draft save/discard keeps the package unpublished; omitted publishes a version. */
  draftAction?: "save" | "discard";
}
export interface ProductDraftReference {
  id: string;
  version: number;
}
export interface ProductStateIntent {
  scope: ClientScope;
  operation: "product_state_set_v1";
  request: Omit<RequestProductStateSet, "request_id">;
}
export type ProductIntent = ProductPublishIntent | ProductStateIntent;
export function productStateIntent(
  scope: ClientScope,
  base: ProductManagementEntry,
  action: RequestProductStateSet["action"],
  reason: string,
): ProductStateIntent {
  const expected = action === "open" ? "active" : action === "close" ? "inactive" : "archived";
  if (base.state === expected) throw new Error("PRODUCT_INVALID");
  return {
    scope: { ...scope },
    operation: "product_state_set_v1",
    request: {
      client_api_version: 1,
      org_id: scope.orgId,
      center_id: scope.centerId,
      operation_key: uuidv7(),
      product_id: z.uuid().parse(base.id),
      expected_version: z.number().int().positive().parse(base.version),
      action,
      reason: z.string().trim().min(1).max(2000).parse(reason),
    },
  };
}
export async function readProductHistory(
  scope: ClientScope,
  productId: string,
  view: "versions" | "sales",
  cursor?: string,
  context?: AccountReadContext,
) {
  const backend = await scopedBackend(scope, undefined, context);
  const result = await backend.call("products_management_list_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    view,
    product_id: productId,
    include_timed_products: true,
    // The reference lists the newest version and sale first.
    order: "newest_first",
    page: { limit: 20, ...(cursor ? { cursor } : {}) },
  });
  if (result.view !== view) throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
  const ids = new Set<string>();
  for (const row of result.items) {
    if (
      (view === "versions" && (!("product_id" in row) || row.product_id !== productId)) ||
      (view === "sales" && !("product_version_id" in row)) ||
      ids.has(row.id)
    )
      throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
    ids.add(z.uuid().parse(row.id));
  }
  return result;
}
function productTerms(
  scope: ClientScope,
  draft: ProductDraft,
  base?: Pick<ProductView, "terms">,
  disciplineIds: string[] = [],
  usageCenterIds: string[] = [],
): ProductTerms {
  const name = z.string().trim().min(1).max(2000).parse(draft.name);
  const booking_mode = z.enum(["priority", "flexible"]).parse(draft.bookingMode);
  const method = z
    .enum(["none", "credit_ratio", "used_at_unit_price", "time_ratio"])
    .parse(draft.refundMethod);
  if (
    (draft.kind === "credit" && draft.quotaPeriod !== "none") ||
    (draft.kind === "timed" && method === "credit_ratio")
  )
    throw new Error("PRODUCT_INVALID");
  const usage = z
    .array(z.enum(["group", "private", "event"]))
    .min(1)
    .refine((values) => new Set(values).size === values.length)
    .parse(draft.scopes);
  const lesson = usage.includes("group") || usage.includes("private");
  const usage_targets = [
    ...(lesson ? (["lesson"] as const) : []),
    ...(usage.includes("event") ? (["event"] as const) : []),
  ] as ["lesson" | "event", ...("lesson" | "event")[]];
  // Both lesson formats is the native default, so the narrowing member is omitted.
  const formats = (["group", "private"] as const).filter((format) => usage.includes(format));
  const narrowing =
    formats.length === 1 ? { session_formats: [formats[0]!] as ["group"] | ["private"] } : {};
  let scopes: ProductTerms["scopes"];
  if (base) {
    scopes = structuredClone(base.terms.scopes);
    if (productScopesEditable(scopes))
      scopes = scopes.map((row) => {
        const { session_formats: _previous, ...rest } = row;
        return { ...rest, usage_targets, ...narrowing };
      }) as ProductTerms["scopes"];
  } else {
    if (draft.scopeKind === "selected_centers") {
      const [first, ...remaining] = [...new Set(draft.usageCenterIds ?? [])];
      if (
        !first ||
        usageCenterIds.length < 2 ||
        [first, ...remaining].some((id) => !usageCenterIds.includes(id))
      )
        throw new Error("PRODUCT_SCOPE_REQUIRED");
      const centerScope = (id: string) => ({
        scope_kind: "center_all_disciplines" as const,
        center_id: z.uuid().parse(id),
        discipline_id: null,
        usage_targets,
        ...narrowing,
      });
      scopes = [centerScope(first), ...remaining.map(centerScope)];
    } else if (draft.scopeKind === "center_all_disciplines")
      scopes = [
        {
          scope_kind: draft.scopeKind,
          center_id: scope.centerId,
          discipline_id: null,
          usage_targets,
          ...narrowing,
        },
      ];
    else if (draft.scopeKind === "center_discipline" && disciplineIds.includes(draft.disciplineId))
      scopes = [
        {
          scope_kind: draft.scopeKind,
          center_id: scope.centerId,
          discipline_id: z.uuid().parse(draft.disciplineId),
          usage_targets,
          ...narrowing,
        },
      ];
    else throw new Error("PRODUCT_SCOPE_REQUIRED");
  }
  return {
    name,
    kind: draft.kind === "timed" ? "timed" : "credits",
    booking_mode,
    credits: draft.kind === "credit" ? positive(draft.credits, 2147483647) : null,
    price_minor: amount.parse(draft.price),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .parse(draft.currency),
    freeze: {
      enabled: draft.freeze,
      extends_validity: draft.freeze && draft.extendsValidity,
      ...(draft.freeze ? { max_days: positive(draft.freezeDays) } : {}),
    },
    refund: {
      method,
      ...(method === "used_at_unit_price"
        ? { used_unit_minor: amount.parse(parseMajorAmount(draft.refundUnit, draft.currency)) }
        : {}),
    },
    quota:
      draft.kind === "timed" && draft.quotaPeriod !== "none"
        ? { period: draft.quotaPeriod, limit: positive(draft.quotaLimit) }
        : null,
    scopes,
    ...(draft.validityDays.trim()
      ? { suggested_validity_days: positive(draft.validityDays.trim(), 3650) }
      : {}),
  };
}
function versionNote(draft: ProductDraft) {
  const note = draft.versionNote.trim();
  return note ? { version_note: z.string().max(2000).parse(note) } : {};
}
export function productIntent(
  scope: ClientScope,
  draft: ProductDraft,
  base?: ProductView & { version?: number },
  disciplineIds: string[] = [],
  usageCenterIds: string[] = [],
  reviewedDraft?: ProductDraftReference,
): ProductPublishIntent {
  const terms = productTerms(scope, draft, base, disciplineIds, usageCenterIds);
  return {
    scope: { ...scope },
    operation: "product_publish_v1",
    ...(base ? { base: structuredClone(base) } : {}),
    request: {
      client_api_version: 1,
      org_id: scope.orgId,
      center_id: scope.centerId,
      operation_key: uuidv7(),
      ...(base
        ? { product_id: base.id, ...(base.version ? { expected_version: base.version } : {}) }
        : {}),
      terms,
      ...versionNote(draft),
      // Publishing the reviewed draft consumes it in the same native write.
      ...(reviewedDraft
        ? {
            draft: {
              action: "publish" as const,
              id: z.uuid().parse(reviewedDraft.id),
              expected_version: z.number().int().positive().parse(reviewedDraft.version),
            },
          }
        : {}),
    },
  };
}
// Unpublished package drafts never carry the product's concurrency version.
export function productDraftIntent(
  scope: ClientScope,
  draft: ProductDraft,
  base: ProductView,
  action: "save" | "discard",
  saved?: ProductDraftReference & { terms?: ProductTerms },
): ProductPublishIntent {
  if (action === "discard" && !saved) throw new Error("PRODUCT_INVALID");
  const terms =
    action === "discard" && saved?.terms
      ? structuredClone(saved.terms)
      : productTerms(scope, draft, base);
  const reference = saved
    ? {
        id: z.uuid().parse(saved.id),
        expected_version: z.number().int().positive().parse(saved.version),
      }
    : {};
  return {
    scope: { ...scope },
    operation: "product_publish_v1",
    draftAction: action,
    base: structuredClone(base),
    request: {
      client_api_version: 1,
      org_id: scope.orgId,
      center_id: scope.centerId,
      operation_key: uuidv7(),
      product_id: z.uuid().parse(base.id),
      terms,
      ...(action === "save" ? versionNote(draft) : {}),
      draft:
        action === "save"
          ? { action, ...reference }
          : { action, ...(reference as { id: string; expected_version: number }) },
    },
  };
}
export async function readProductDraft(
  scope: ClientScope,
  productId: string,
  expected: ProductDraftReference,
  context?: AccountReadContext,
) {
  const backend = await scopedBackend(scope, undefined, context);
  const result = await backend.call("products_management_list_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    view: "drafts",
    product_id: productId,
    include_timed_products: true,
    page: { limit: 1 },
  });
  const row = result.items[0];
  if (
    result.view !== "drafts" ||
    result.items.length !== 1 ||
    !row ||
    !("target_product_id" in row) ||
    row.target_product_id !== productId ||
    row.id !== expected.id ||
    row.version !== expected.version
  )
    throw new Error("PRODUCT_SOURCE_UNAVAILABLE");
  return row;
}
export async function writeProduct(intent: ProductIntent) {
  const backend = await scopedBackend(intent.scope);
  const result =
    intent.operation === "product_publish_v1"
      ? await backend.call(intent.operation, { ...intent.request, request_id: uuidv7() })
      : await backend.call(intent.operation, { ...intent.request, request_id: uuidv7() });
  z.uuid().parse(result.primary_id);
  return result;
}
export async function readProductReceipt(intent: ProductIntent) {
  const backend = await scopedBackend(intent.scope);
  const receipt = await backend.call("operation_status_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: intent.scope.orgId,
    operation: intent.operation,
    key: intent.request.operation_key,
  });
  if (
    receipt.operation !== intent.operation ||
    receipt.key !== intent.request.operation_key ||
    // Draft receipts name the draft, which the published entity enum does not list;
    // the exact draft readback below verifies it instead.
    (receipt.result_reference &&
      !(intent.operation === "product_publish_v1" && intent.draftAction) &&
      receipt.result_reference.type !==
        (intent.operation === "product_publish_v1" ? "product_versions" : "products"))
  )
    throw new Error("PRODUCT_RECEIPT_UNAVAILABLE");
  return receipt;
}
// Catalog projections may spell omitted optional members as null. Compare all
// contract terms without converting integer money or losing narrow scope keys.
export function productTermsEqual(left: ProductTerms, right: ProductTerms) {
  const normalize = (terms: ProductTerms) => ({
    name: terms.name,
    kind: terms.kind,
    booking_mode: terms.booking_mode,
    credits: terms.credits ?? null,
    price_minor: terms.price_minor,
    currency: terms.currency,
    freeze: {
      enabled: terms.freeze.enabled,
      extends_validity: terms.freeze.extends_validity,
      max_days: terms.freeze.max_days ?? null,
    },
    refund: { method: terms.refund.method, used_unit_minor: terms.refund.used_unit_minor ?? null },
    quota: terms.quota ? { period: terms.quota.period, limit: terms.quota.limit } : null,
    scopes: terms.scopes.map((row) => ({
      scope_kind: row.scope_kind,
      center_id: row.center_id,
      discipline_id: row.discipline_id,
      class_id: row.class_id ?? null,
      event_id: row.event_id ?? null,
      usage_targets: row.usage_targets,
      session_formats: row.session_formats ? [...row.session_formats].sort() : null,
    })),
    suggested_validity_days: terms.suggested_validity_days ?? null,
  });
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}
export async function readProductResult(
  intent: ProductIntent,
  versionId?: string,
  onHistoryFirstPage?: (page: Awaited<ReturnType<typeof readProductHistory>>) => void,
) {
  if (intent.operation === "product_state_set_v1") {
    const backend = await scopedBackend(intent.scope);
    const result = await backend.call("products_management_list_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: intent.scope.orgId,
      center_id: intent.scope.centerId,
      view: "products",
      product_id: intent.request.product_id,
      status: "all",
      include_timed_products: true,
      page: { limit: 1 },
    });
    const row = result.items[0];
    const expected =
      intent.request.action === "open"
        ? "active"
        : intent.request.action === "close"
          ? "inactive"
          : "archived";
    if (
      result.view !== "products" ||
      result.items.length !== 1 ||
      !row ||
      !("active_right_holders" in row) ||
      row.id !== intent.request.product_id ||
      row.state !== expected ||
      row.version <= intent.request.expected_version ||
      (versionId && versionId !== row.id)
    )
      throw new Error("PRODUCT_RESULT_UNAVAILABLE");
    return row;
  }
  if (intent.draftAction) {
    // Draft writes change no product or sale; the draft reader is the exact readback.
    const productId = z.uuid().parse(intent.request.product_id);
    const backend = await scopedBackend(intent.scope);
    const result = await backend.call("products_management_list_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: intent.scope.orgId,
      center_id: intent.scope.centerId,
      view: "drafts",
      product_id: productId,
      include_timed_products: true,
      page: { limit: 1 },
    });
    const row = result.items[0];
    if (result.view !== "drafts") throw new Error("PRODUCT_RESULT_UNAVAILABLE");
    if (intent.draftAction === "discard") {
      if (result.items.length !== 0) throw new Error("PRODUCT_RESULT_UNAVAILABLE");
      return undefined;
    }
    if (
      result.items.length !== 1 ||
      !row ||
      !("target_product_id" in row) ||
      row.id !== z.uuid().parse(versionId) ||
      row.target_product_id !== productId ||
      !productTermsEqual(row.terms, intent.request.terms) ||
      (row.version_note ?? "") !== (intent.request.version_note ?? "")
    )
      throw new Error("PRODUCT_RESULT_UNAVAILABLE");
    return undefined;
  }
  z.uuid().parse(versionId);
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    if (intent.base?.version) {
      const page = await readProductHistory(intent.scope, intent.base.id, "versions", cursor);
      if (!cursor) onHistoryFirstPage?.(page);
      const row = page.items.find((entry) => entry.id === versionId);
      if (row) {
        if (!("product_id" in row) || !productTermsEqual(row.terms, intent.request.terms))
          throw new Error("PRODUCT_RESULT_UNAVAILABLE");
        return { id: row.product_id, version_id: row.id, terms: row.terms };
      }
      cursor = page.next_cursor ?? undefined;
      if (cursor && seen.has(cursor)) throw new Error("PRODUCT_RESULT_UNAVAILABLE");
      if (cursor) seen.add(cursor);
      continue;
    }
    const page = await readProductsPage(intent.scope, cursor);
    const value = page.items.find((row) => row.version_id === versionId);
    if (value) {
      if (
        !productTermsEqual(value.terms, intent.request.terms) ||
        (intent.base && value.id !== intent.base.id)
      )
        throw new Error("PRODUCT_RESULT_UNAVAILABLE");
      return value;
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && seen.has(cursor)) throw new Error("PRODUCT_RESULT_UNAVAILABLE");
    if (cursor) seen.add(cursor);
  } while (cursor);
  throw new Error("PRODUCT_RESULT_UNAVAILABLE");
}
