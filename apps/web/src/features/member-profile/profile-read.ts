import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { gatheringBackend } from "../../lib/page-reads";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import type { EntitlementView, ProductView, DisciplineView } from "@ftksaas/api-contracts";
import { getTemporal } from "../../lib/temporal";
import { readProductsPage } from "../products/products";
import { personHistoryIds, readPerson } from "../people/people";

export const profilePersonOptions = { membershipDate: true, profileDetails: true } as const;

export async function readProfilePaymentPage(
  scope: ClientScope,
  personId: string,
  cursor: string | undefined,
  readContext: AccountReadContext,
) {
  const person = await readPerson(
    scope,
    personId,
    {
      profilePaymentPage: { limit: 20, ...(cursor ? { cursor } : {}) },
    },
    readContext,
  );
  const page = person.profile_payments;
  if (page?.status !== "available") return page ?? null;
  if (page.items.length > 20 || (cursor && page.next_cursor === cursor))
    throw new Error("PROFILE_PAYMENTS_UNAVAILABLE");
  for (const currency of page.currencies)
    z.string()
      .regex(/^[A-Z]{3}$/)
      .parse(currency);
  for (const entry of page.items) {
    z.uuid().parse(entry.id);
    z.string()
      .regex(/^[A-Z]{3}$/)
      .parse(entry.currency);
    z.string()
      .regex(/^(0|[1-9][0-9]{0,18})$/)
      .parse(entry.amount_minor);
    z.iso.datetime({ offset: true }).parse(entry.occurred_at);
  }
  return page;
}

export const profileRightsKey = (scope: ClientScope, personId: string) =>
  ["profile-rights", scope.accountId, scope.orgId, scope.centerId, personId] as const;

export async function entitlementOwners(
  backend: Awaited<ReturnType<typeof scopedBackend>>,
  scope: ClientScope,
  personId: string,
  rows: EntitlementView[],
) {
  if (rows.every((row) => row.person_id === personId)) return new Set([personId]);
  const person = await backend.call("person_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    person_id: personId,
  });
  return new Set(person.id === personId ? personHistoryIds(person) : []);
}

export async function readProfileRights(
  scope: ClientScope,
  personId: string,
  options: { includePurchaseSummary?: boolean } = {},
  readContext?: AccountReadContext,
): Promise<EntitlementView[]> {
  z.uuid().parse(personId);
  const backend = await gatheringBackend(scope, undefined, readContext);
  const rows = await backend.call("entitlements_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    person_id: personId,
    include_timed_rights: true,
    ...(options.includePurchaseSummary ? { include_purchase_summary: true } : {}),
  });
  const ids = new Set<string>(),
    T = await getTemporal(),
    owners = await entitlementOwners(backend, scope, personId, rows);
  for (const row of rows) {
    z.uuid().parse(row.sale_id);
    if (!owners.has(row.person_id) || ids.has(row.sale_id))
      throw new Error("PROFILE_RIGHTS_SOURCE_UNAVAILABLE");
    ids.add(row.sale_id);
    T.PlainDate.from(row.start_date);
    T.PlainDate.from(row.end_date);
    T.Now.instant().toZonedDateTimeISO(row.timezone);
    for (const field of ["available", "reserved", "consumed", "deficit"] as const)
      z.number().int().nonnegative().safe().parse(row[field]);
    if (row.product_version_id) z.uuid().parse(row.product_version_id);
    const freezes = new Set<string>();
    for (const freeze of row.freezes ?? []) {
      z.uuid().parse(freeze.id);
      if (freeze.org_id !== scope.orgId || freeze.sale_id !== row.sale_id || freezes.has(freeze.id))
        throw new Error("PROFILE_FREEZE_SOURCE_UNAVAILABLE");
      freezes.add(freeze.id);
      z.enum(["scheduled", "active", "ended", "cancelled"]).parse(freeze.state);
      z.iso.datetime({ offset: true }).parse(freeze.starts_at);
      z.iso.datetime({ offset: true }).parse(freeze.planned_end);
      if (Date.parse(freeze.starts_at) >= Date.parse(freeze.planned_end))
        throw new Error("PROFILE_FREEZE_SOURCE_UNAVAILABLE");
      if (freeze.actual_end) z.iso.datetime({ offset: true }).parse(freeze.actual_end);
      if (freeze.version !== undefined) z.number().int().positive().safe().parse(freeze.version);
    }
    for (const quota of row.quotas) {
      z.iso.datetime({ offset: true }).parse(quota.starts_at);
      z.iso.datetime({ offset: true }).parse(quota.ends_at);
      for (const n of [quota.limit, quota.reserved, quota.consumed])
        z.number().int().nonnegative().safe().parse(n);
    }
  }
  return rows;
}
export async function readProfileCatalog(
  scope: ClientScope,
  readContext?: AccountReadContext,
): Promise<ProductView[]> {
  const rows: ProductView[] = [],
    cursors = new Set<string>(),
    ids = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await readProductsPage(scope, cursor, readContext);
    for (const row of page.items) {
      if (ids.has(row.id)) throw new Error("PROFILE_PRODUCT_SOURCE_UNAVAILABLE");
      ids.add(row.id);
      rows.push(row);
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("PROFILE_PRODUCT_SOURCE_UNAVAILABLE");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return rows;
}

export async function readProfileDisciplines(
  scope: ClientScope,
  readContext?: AccountReadContext,
): Promise<DisciplineView[]> {
  const backend = await gatheringBackend(scope, undefined, readContext),
    rows: DisciplineView[] = [],
    ids = new Set<string>(),
    cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await backend.call("disciplines_list_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: scope.orgId,
      center_id: scope.centerId,
      page: { limit: 50, ...(cursor ? { cursor } : {}) },
    });
    for (const row of page.items) {
      z.uuid().parse(row.id);
      if (ids.has(row.id)) throw new Error("PROFILE_DISCIPLINE_SOURCE_UNAVAILABLE");
      ids.add(row.id);
      rows.push(row);
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("PROFILE_DISCIPLINE_SOURCE_UNAVAILABLE");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return rows;
}
