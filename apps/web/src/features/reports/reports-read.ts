import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import { getTemporal } from "../../lib/temporal";
import type {
  Interval,
  ReportFilters,
  ReportKind,
  ReportRow,
  ReportView,
} from "@ftksaas/api-contracts";
import type { ReportRange } from "./reports-view";
export async function reportInterval(
  timezone: string,
  range: ReportRange | "7",
  from: string,
  to: string,
  anchor: string,
): Promise<Interval> {
  const temporal = await getTemporal();
  const today = temporal.Instant.from(anchor).toZonedDateTimeISO(timezone).toPlainDate();
  const start =
    range === "custom"
      ? temporal.PlainDate.from(from)
      : today.subtract({ days: Number(range) - 1 });
  const last = range === "custom" ? temporal.PlainDate.from(to) : today;
  if (temporal.PlainDate.compare(start, last) > 0 || start.until(last).days > 365)
    throw Error("REPORT_INTERVAL_INVALID");
  return {
    starts_at: start.toZonedDateTime(timezone).toInstant().toString(),
    ends_at: last.add({ days: 1 }).toZonedDateTime(timezone).toInstant().toString(),
  };
}
export const reportRowKey = (row: ReportRow) =>
  JSON.stringify([
    row.group_key,
    row.center_id,
    row.person_id,
    row.currency,
    row.session_id,
    row.product_version_id,
    row.period_start,
  ]);
const instant = z.iso.datetime({ offset: true }),
  count = z.number().int().nonnegative().safe();
const minor = z.string().regex(/^(0|-?[1-9][0-9]*)$/);
export async function readReport(
  scope: ClientScope,
  report: ReportKind,
  filters: ReportFilters,
  cursor?: string,
  readContext?: AccountReadContext,
): Promise<ReportView> {
  return readScopedReport(scope, report, filters, { cursor }, readContext);
}

export async function readScopedReport(
  scope: ClientScope,
  report: ReportKind,
  filters: ReportFilters,
  {
    cursor,
    aggregate = false,
    limit = 20,
    groupBy,
  }: { cursor?: string; aggregate?: boolean; limit?: number; groupBy?: "center" },
  readContext?: AccountReadContext,
): Promise<ReportView> {
  const ids = new Set(filters.center_ids);
  if (
    !ids.size ||
    ids.size !== filters.center_ids.length ||
    (!aggregate && (ids.size !== 1 || !ids.has(scope.centerId)))
  )
    throw Error("REPORT_SCOPE_INVALID");
  const data = await (
    await scopedBackend(scope, undefined, readContext)
  ).call("report_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    ...(aggregate ? {} : { center_id: scope.centerId }),
    report,
    ...(report === "crm_conversion" ? { include_crm_funnel: true } : {}),
    ...(groupBy ? { group_by: groupBy } : {}),
    filters: structuredClone(filters),
    ...(filters.detail === "debtors"
      ? {
          columns: [
            "group_key",
            "center_id",
            "person_id",
            "display_name",
            "currency",
            "amount_minor",
            "last_payment_at",
            "credits",
            "timed_count",
          ] as const,
        }
      : {}),
    page: { limit, ...(cursor ? { cursor } : {}) },
  });
  instant.parse(data.as_of);
  instant.parse(data.rows.as_of);
  if (
    data.report_kind !== report ||
    data.filters.detail !== filters.detail ||
    data.rows.items.length > limit ||
    (cursor && data.rows.next_cursor === cursor) ||
    data.filters.center_ids.length !== ids.size ||
    new Set(data.filters.center_ids).size !== ids.size ||
    !data.filters.center_ids.every((id) => ids.has(id)) ||
    data.rows.items.some((row) => row.center_id && !ids.has(row.center_id)) ||
    data.filters.interval.starts_at !== filters.interval.starts_at ||
    data.filters.interval.ends_at !== filters.interval.ends_at
  )
    throw Error("REPORT_SOURCE_INVALID");
  if (new Set(data.rows.items.map(reportRowKey)).size !== data.rows.items.length)
    throw Error("REPORT_SOURCE_INVALID");
  for (const row of [...data.rows.items, ...data.totals]) {
    z.string().parse(row.group_key);
    if (row.amount_minor != null) {
      minor.parse(row.amount_minor);
      if (!row.currency) throw Error("REPORT_SOURCE_INVALID");
    }
    if (row.currency != null)
      z.string()
        .regex(/^[A-Z]{3}$/)
        .parse(row.currency);
    if (row.count != null) count.parse(row.count);
    if (row.basis_count != null) count.parse(row.basis_count);
    if (row.ratio_bps != null) count.parse(row.ratio_bps);
  }
  for (const row of data.rows.items) {
    if (row.last_payment_at != null) instant.parse(row.last_payment_at);
    if (row.session_count != null) count.parse(row.session_count);
    if (row.credits != null) count.parse(row.credits);
    if (row.timed_count != null) count.parse(row.timed_count);
  }
  const funnel = data.crm_funnel;
  if (funnel) {
    const { cohort_count, converted_count, stages, sources } = funnel;
    count.parse(cohort_count);
    count.parse(converted_count);
    if (
      report !== "crm_conversion" ||
      converted_count > cohort_count ||
      new Set(stages.map((row) => row.stage_key)).size !== stages.length ||
      new Set(sources.map((row) => row.source)).size !== sources.length ||
      stages.some((row) => count.parse(row.count) > cohort_count) ||
      sources.some((row) => count.parse(row.converted_count) > count.parse(row.count)) ||
      sources.reduce((sum, row) => sum + row.count, 0) !== cohort_count ||
      sources.reduce((sum, row) => sum + row.converted_count, 0) !== converted_count
    )
      throw Error("REPORT_SOURCE_INVALID");
  }
  return data;
}
export async function readImportDirectory(
  scope: ClientScope,
  cursor?: string,
  readContext?: AccountReadContext,
) {
  const data = await (
    await scopedBackend(scope, undefined, readContext)
  ).call("import_directory_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    page: { limit: 20, ...(cursor ? { cursor } : {}) },
  });
  instant.parse(data.as_of);
  if (
    data.items.length > 20 ||
    new Set(data.items.map((row) => row.job_id)).size !== data.items.length ||
    (cursor && data.next_cursor === cursor)
  )
    throw Error("IMPORT_SOURCE_INVALID");
  if (data.limits) {
    count.positive().parse(data.limits.max_bytes);
    count.positive().parse(data.limits.max_rows);
  }
  for (const row of data.items) {
    z.uuid().parse(row.job_id);
    instant.parse(row.created_at);
    count.parse(row.progress_count);
    if (row.total_count !== null) count.parse(row.total_count);
  }
  return data;
}

// The server orders metrics independently. A page boundary can split one instructor
// or lesson, so finish the same cursor chain before building the grouped rows.
export async function completeRows<T>(
  read: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>,
  key: (item: T) => string,
) {
  const items: T[] = [];
  const cursors = new Set<string>();
  const keys = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    for (const row of page.items) {
      const id = key(row);
      if (keys.has(id)) throw Error("REPORT_SOURCE_INVALID");
      keys.add(id);
      items.push(row);
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor) {
      if (!page.items.length || cursors.has(cursor)) throw Error("REPORT_SOURCE_INVALID");
      cursors.add(cursor);
    }
  } while (cursor);
  return items;
}
export async function groupedReport(
  scope: ClientScope,
  report: ReportKind,
  filters: ReportFilters,
  context: AccountReadContext,
) {
  const read = (cursor?: string) =>
    readScopedReport(scope, report, filters, { cursor, limit: 200 }, context);
  const first = await read();
  if (!first.rows.next_cursor) return first;
  const items = await completeRows(
    async (cursor) => (cursor ? (await read(cursor)).rows : first.rows),
    reportRowKey,
  );
  return { ...first, rows: { ...first.rows, items, next_cursor: null } };
}

export async function readStageNames(scope: ClientScope, context: AccountReadContext) {
  const catalog = await (
    await scopedBackend(scope, undefined, context)
  ).call("leads_list_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    include_pipeline: true,
    page: { limit: 1, sort: "created_at_desc" },
  });
  return new Map(catalog.pipeline_catalog?.stages.map((stage) => [stage.key, stage.name]));
}
