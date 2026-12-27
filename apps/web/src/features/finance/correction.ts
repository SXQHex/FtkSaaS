import { resolveLocalDateTime } from "../../lib/local-date-time";
import { readFinanceOperationReceipt } from "./finance-receipt";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { scopedBackend, type ClientScope } from "../../lib/scoped-backend";
import type {
  CashSummary,
  Preview,
  RequestCollectionCorrectApply,
  CashCorrection,
  CollectionActionImpact,
  ManualCollectionPayment,
} from "@ftksaas/api-contracts";
import { getTemporal } from "../../lib/temporal";
import { collectionPaymentSchema, readFinancePage, type FinanceSelection } from "./finance";
import type { FinanceDraft } from "@/components/finance-action-sheet";
export interface CorrectionBase {
  scope: ClientScope;
  selection: FinanceSelection;
  movement: CashSummary;
  version: number;
  asOf: string;
}
export interface CorrectionReview {
  base: CorrectionBase;
  correction: CashCorrection;
  collectionAction?: CollectionActionImpact;
  reason: string;
  preview: Preview;
}
export interface CorrectionIntent {
  scope: ClientScope;
  selection: FinanceSelection;
  operation: "collection_correct_apply_v1";
  base: CorrectionBase;
  correction: CashCorrection;
  collectionAction?: CollectionActionImpact;
  request: Omit<RequestCollectionCorrectApply, "request_id">;
}
async function movement(
  scope: ClientScope,
  selection: FinanceSelection,
  id: string,
  onFirstPage?: (view: Awaited<ReturnType<typeof readFinancePage>>) => void,
  firstPage?: Awaited<ReturnType<typeof readFinancePage>>,
  signal?: AbortSignal,
) {
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const data =
      (!cursor && firstPage) || (await readFinancePage(scope, selection, cursor, signal));
    if (!cursor) onFirstPage?.(data);
    const row = data.movements.items.find((x) => x.id === id);
    if (row) return { data, row };
    cursor = data.movements.next_cursor ?? undefined;
    if (cursor && seen.has(cursor)) throw new Error("FINANCE_SOURCE_UNAVAILABLE");
    if (cursor) seen.add(cursor);
  } while (cursor);
  throw new Error("FINANCE_SOURCE_UNAVAILABLE");
}
export async function readCorrectionBase(
  scope: ClientScope,
  selection: FinanceSelection,
  id: string,
  signal?: AbortSignal,
): Promise<CorrectionBase> {
  z.uuid().parse(id);
  const backend = await scopedBackend(scope, signal);
  const page = await backend.call("management_state_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    operation: "collection_correct_preview_v1",
    selector: { operation: "collection_correct_preview_v1", key: { cash_movement_id: id } },
    page: { limit: 1 },
  });
  const item = Array.isArray(page?.items) ? page.items[0] : undefined,
    versions = Array.isArray(item?.versions)
      ? item.versions.filter((x) => x?.entity?.type === "cash_movements" && x.entity.id === id)
      : [];
  if (
    item?.exists !== true ||
    page.items.length !== 1 ||
    page.next_cursor ||
    item.entity?.type !== "cash_movements" ||
    item.entity.id !== id ||
    item.current?.operation !== "collection_correct_preview_v1" ||
    item.current.values?.cash_movement_id !== id ||
    versions.length !== 1 ||
    !Number.isSafeInteger(versions[0]!.version) ||
    versions[0]!.version < 1
  )
    throw new Error("FINANCE_AUTHORITY_UNAVAILABLE");
  const { data, row } = await movement(scope, selection, id, undefined, undefined, signal);
  if (
    row.kind !== "collection" ||
    row.cancelled ||
    row.previous_id ||
    row.currency !== selection.currency
  )
    throw new Error("FINANCE_SOURCE_UNAVAILABLE");
  return {
    scope: { ...scope },
    selection: { ...selection },
    movement: structuredClone(row),
    version: versions[0]!.version,
    asOf: data.movements.as_of,
  };
}
export type CollectionAction = CollectionActionImpact["action"];
type Payment = ManualCollectionPayment | null | undefined;

function samePayment(left: Payment, right: Payment) {
  return (
    (left?.method ?? null) === (right?.method ?? null) &&
    (left?.reference ?? null) === (right?.reference ?? null)
  );
}

const signedMoney = z.string().regex(/^(?:0|-?[1-9][0-9]{0,18})$/);
const collectionImpactSchema = z.object({
  action: z.enum(["cancel", "change_method"]),
  cash_movement_id: z.uuid(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  remaining_minor: signedMoney.refine((value) => {
    const amount = BigInt(value);
    return amount >= 0n && amount <= 9223372036854775807n;
  }),
  current_payment: collectionPaymentSchema.nullable(),
  new_payment: collectionPaymentSchema.nullable(),
  refund_delta_minor: signedMoney,
  debt_allocation_delta_minor: signedMoney,
  member_credit_delta_minor: signedMoney,
});

async function correctionTime(occurredAt: string, timezone: string) {
  const temporal = await getTemporal();
  try {
    return resolveLocalDateTime(temporal, occurredAt, timezone).toInstant().toString();
  } catch {
    throw new Error("FINANCE_TIME_INVALID");
  }
}

function validatePreview(preview: Preview) {
  z.uuid().parse(preview.id);
  z.string().min(1).parse(preview.token);
  z.iso.datetime({ offset: true }).parse(preview.expires_at);
}

export async function previewCollectionAction(
  base: CorrectionBase,
  timezone: string,
  draft: FinanceDraft,
  action: CollectionAction,
): Promise<CorrectionReview> {
  const { reason } = z.object({ reason: z.string().trim().min(1) }).parse(draft);
  const payment =
    action === "change_method"
      ? z
          .object({
            method: collectionPaymentSchema.shape.method,
            reference: z.string().trim(),
          })
          .refine((value) => value.method === "cash" || value.reference.length > 0, {
            path: ["reference"],
          })
          .parse(draft)
      : undefined;
  const newPayment = payment && {
    method: payment.method,
    ...(payment.method !== "cash" ? { reference: payment.reference } : {}),
  };
  const occurred_at =
    action === "cancel"
      ? base.asOf
      : await correctionTime(
          z.object({ occurredAt: z.string().min(1) }).parse(draft).occurredAt,
          timezone,
        );
  const backend = await scopedBackend(base.scope);
  const preview = await backend.call("collection_correct_preview_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: base.scope.orgId,
    center_id: base.scope.centerId,
    cash_movement_id: base.movement.id,
    reason,
    action,
    occurred_at,
    ...(newPayment ? { payment: newPayment } : {}),
  });
  validatePreview(preview);
  const impact = collectionImpactSchema.parse(preview.collection_action);
  if (
    impact.action !== action ||
    impact.cash_movement_id !== base.movement.id ||
    impact.currency !== base.selection.currency ||
    !samePayment(impact.new_payment, newPayment) ||
    (action === "change_method" &&
      [
        impact.refund_delta_minor,
        impact.debt_allocation_delta_minor,
        impact.member_credit_delta_minor,
      ].some((delta) => delta !== "0")) ||
    (!preview.blockers.length && impact.remaining_minor === "0")
  )
    throw new Error("FINANCE_PREVIEW_UNAVAILABLE");
  return {
    base: structuredClone(base),
    correction: {
      amount_minor: impact.remaining_minor,
      currency: impact.currency,
      direction: "decrease",
      occurred_at,
    },
    collectionAction: impact,
    reason,
    preview,
  };
}

export async function previewCorrection(
  base: CorrectionBase,
  timezone: string,
  draft: FinanceDraft,
): Promise<CorrectionReview> {
  const value = z
    .object({
      personId: z.uuid(),
      currency: z.string().regex(/^[A-Z]{3}$/),
      amount: z
        .string()
        .regex(/^[1-9][0-9]{0,18}$/)
        .refine((v) => BigInt(v) <= 9223372036854775807n),
      direction: z.enum(["increase", "decrease"]),
      reason: z.string().trim().min(1),
      occurredAt: z.string().min(1),
    })
    .parse(draft);
  if (
    value.personId !== base.selection.personId ||
    value.currency !== base.selection.currency ||
    value.currency !== base.movement.currency
  )
    throw new Error("FINANCE_SCOPE_CHANGED");
  const occurred_at = await correctionTime(value.occurredAt, timezone);
  const correction: CashCorrection = {
      amount_minor: value.amount,
      currency: value.currency,
      direction: value.direction,
      occurred_at,
    },
    backend = await scopedBackend(base.scope);
  const preview = await backend.call("collection_correct_preview_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: base.scope.orgId,
    center_id: base.scope.centerId,
    cash_movement_id: base.movement.id,
    correction,
    reason: value.reason,
  });
  validatePreview(preview);
  // Show every native effect. Bind the root and person effects to the reviewed
  // scope; debt allocation deltas come from the server, never client arithmetic.
  const cashEffects = preview.effects.filter((effect) => effect.entity.type === "cash_movements");
  const creditEffects = preview.effects.filter((effect) => effect.entity.type === "people");
  const money = z
    .string()
    .regex(/^(0|[1-9][0-9]{0,18})$/)
    .refine((v) => BigInt(v) <= 9223372036854775807n);
  if (
    cashEffects.length !== 1 ||
    creditEffects.length !== 1 ||
    cashEffects[0]!.entity.id !== base.movement.id ||
    cashEffects[0]!.action !== "adjust" ||
    cashEffects[0]!.amount_minor !== correction.amount_minor ||
    cashEffects[0]!.reason !== value.reason ||
    creditEffects[0]!.entity.id !== base.selection.personId ||
    creditEffects[0]!.action !== (correction.direction === "decrease" ? "reverse" : "create") ||
    preview.effects.some(
      (effect) =>
        !z.uuid().safeParse(effect.entity.id).success ||
        !money.safeParse(effect.amount_minor).success ||
        effect.currency !== correction.currency ||
        !["cash_movements", "people", "debts"].includes(effect.entity.type) ||
        (effect.entity.type === "debts" &&
          effect.action !== (correction.direction === "decrease" ? "reverse" : "adjust")),
    )
  )
    throw new Error("FINANCE_PREVIEW_UNAVAILABLE");
  return { base: structuredClone(base), correction, reason: value.reason, preview };
}
export function correctionIntent(review: CorrectionReview): CorrectionIntent {
  if (review.preview.blockers.length || Date.parse(review.preview.expires_at) <= Date.now())
    throw new Error("FINANCE_PREVIEW_STALE");
  return {
    scope: { ...review.base.scope },
    selection: { ...review.base.selection },
    base: structuredClone(review.base),
    correction: { ...review.correction },
    collectionAction: review.collectionAction && structuredClone(review.collectionAction),
    operation: "collection_correct_apply_v1",
    request: {
      client_api_version: 1,
      org_id: review.base.scope.orgId,
      center_id: review.base.scope.centerId,
      operation_key: uuidv7(),
      preview: { id: review.preview.id, token: review.preview.token },
    },
  };
}
export async function writeCorrection(intent: CorrectionIntent) {
  const backend = await scopedBackend(intent.scope);
  const result = await backend.call(intent.operation, { ...intent.request, request_id: uuidv7() });
  z.uuid().parse(result.primary_id);
  return result;
}
export function readCorrectionReceipt(intent: CorrectionIntent) {
  return readFinanceOperationReceipt(intent);
}
export async function readCorrectionResult(
  intent: CorrectionIntent,
  id?: string,
  onFirstPage?: (view: Awaited<ReturnType<typeof readFinancePage>>) => void,
) {
  z.uuid().parse(id);
  if (id === intent.base.movement.id) throw new Error("FINANCE_RESULT_UNAVAILABLE");
  let firstPage: Awaited<ReturnType<typeof readFinancePage>> | undefined;
  const { data, row } = await movement(intent.scope, intent.selection, id!, (page) => {
    firstPage = page;
    onFirstPage?.(page);
  });
  if (
    row.previous_id !== intent.base.movement.id ||
    row.kind !==
      (intent.correction.direction === "increase" ? "correction_in" : "correction_out") ||
    row.amount_minor !== intent.correction.amount_minor ||
    row.currency !== intent.correction.currency ||
    Date.parse(row.occurred_at) !== Date.parse(intent.correction.occurred_at) ||
    (intent.collectionAction && !samePayment(row.payment, intent.collectionAction.current_payment))
  )
    throw new Error("FINANCE_RESULT_UNAVAILABLE");
  const original = (
    await movement(intent.scope, intent.selection, intent.base.movement.id, undefined, firstPage)
  ).row;
  if (
    original.kind !== "collection" ||
    (intent.collectionAction?.action === "cancel" && original.cancelled === false) ||
    original.amount_minor !== intent.base.movement.amount_minor ||
    original.currency !== intent.base.movement.currency ||
    Date.parse(original.occurred_at) !== Date.parse(intent.base.movement.occurred_at) ||
    !samePayment(original.payment, intent.base.movement.payment) ||
    (intent.collectionAction?.action === "change_method" &&
      !samePayment(original.current_payment, intent.collectionAction.new_payment))
  )
    throw new Error("FINANCE_RESULT_UNAVAILABLE");
  return data;
}
