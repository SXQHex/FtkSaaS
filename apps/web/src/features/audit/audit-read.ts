import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import { getTemporal } from "../../lib/temporal";
import { createReadSlots } from "../../lib/read-slots";
import { readNewest, type AuditRange } from "./audit-newest";
import { runIsConsistent } from "../automation/automation-discovery";
import type {
  AuditView,
  OperationName,
  RequestAuditCenterExport,
  TrackingDirectory,
  TrackingDirectoryItem,
} from "@ftksaas/api-contracts";
export const auditModules = [
  "M01",
  "M02",
  "M03",
  "M04",
  "M05",
  "M06",
  "M07",
  "M08",
  "M09",
  "M10",
  "M11",
  "M12",
  "M13",
  "M14",
  "M17",
  "X",
] as const;
const instant = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative().safe();
export type AuditOutcome = "recorded" | "rejected" | "failed" | "all";
const maxActions = 100;
/** Aranan metin ve görünen adı ona uyan işlem kodları. */
export type AuditSearch = Pick<AuditInput, "query" | "actions">;
export type AuditInput = {
  query?: string;
  /** Türkçe adı aranan metne uyan işlemler; kaynak yalnız kodları bilir. */
  actions?: OperationName[];
  module?: string;
  result?: string;
  outcome?: AuditOutcome;
  /** Yalnız en yeni sayfayı isteyen okumalar kullanır; kaynağın varsayılanı eskiden yeniyedir. */
  newestFirst?: boolean;
  cursor?: string;
  limit?: number;
  /** Dönemin yerine geçen açık aralık. */
  range?: AuditRange;
} & (
  | { period: "all"; anchor?: string; timezone?: string }
  | { period: "1" | "7" | "30"; anchor: string; timezone: string }
);
export async function auditInterval(input: AuditInput): Promise<AuditRange | undefined> {
  if (input.range) return input.range;
  if (input.period === "all") return undefined;
  const temporal = await getTemporal();
  const end = temporal.Instant.from(input.anchor);
  const start = end
    .toZonedDateTimeISO(input.timezone)
    .startOfDay()
    .subtract({ days: Number(input.period) - 1 })
    .toInstant();
  // At precisely midnight a valid nonempty interval is still required.
  return {
    starts_at: start.toString(),
    ends_at: end.equals(start) ? end.add({ nanoseconds: 1 }).toString() : end.toString(),
  };
}
function auditScope(scope: ClientScope) {
  return {
    client_api_version: 1 as const,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
  };
}
function pageFor({ cursor, limit = 20, newestFirst }: AuditInput) {
  return {
    limit,
    ...(newestFirst ? { sort: "created_at_desc" as const } : {}),
    ...(cursor ? { cursor } : {}),
  };
}
function validatePage(
  data: { as_of: string; next_cursor?: string | null; items: { id: string; created_at: string }[] },
  cursor?: string,
  limit = 20,
) {
  instant.parse(data.as_of);
  if (data.items.length > limit || (cursor && data.next_cursor === cursor))
    throw Error("AUDIT_SOURCE_INVALID");
  for (const item of data.items) {
    z.uuid().parse(item.id);
    instant.parse(item.created_at);
  }
}
function actionsFor(input: AuditInput): Pick<RequestAuditCenterExport, "query_actions"> {
  const [first, ...rest] = (input.actions ?? []).slice(0, maxActions);
  return first ? { query_actions: [first, ...rest] } : {};
}
async function auditRequest(
  scope: ClientScope,
  input: AuditInput,
): Promise<RequestAuditCenterExport> {
  const request: RequestAuditCenterExport = auditScope(scope);
  const range = await auditInterval(input);
  if (range) request.interval = range;
  if (input.query?.trim()) {
    // Ekrandaki kısa kod "AU-1A2B" biçimindedir; kaynak kodu # ile arar.
    request.query = z
      .string()
      .max(200)
      .parse(input.query.trim().replace(/^AU-(?=[0-9a-f]{4,32}$)/i, "#"));
    Object.assign(request, actionsFor(input));
  }
  if (input.module) request.module = z.enum(auditModules).parse(input.module);
  if (input.result) request.result = z.literal("recorded").parse(input.result);
  return request;
}
export async function readAudit(
  scope: ClientScope,
  input: AuditInput,
  context?: AccountReadContext,
) {
  const request = await auditRequest(scope, input);
  const outcome = input.outcome ?? "recorded";
  const data = await (
    await scopedBackend(scope, undefined, context)
  ).call("audit_list_v1", {
    ...request,
    outcome,
    page: pageFor(input),
  });
  validatePage(data, input.cursor, input.limit);
  if (new Set(data.items.map((row) => row.id)).size !== data.items.length)
    throw Error("AUDIT_SOURCE_INVALID");
  for (const row of data.items) {
    const result = z.enum(["recorded", "rejected", "failed"]).parse(row.result);
    if (outcome !== "all" && result !== outcome) throw Error("AUDIT_SOURCE_INVALID");
    if (input.module && row.module !== input.module) throw Error("AUDIT_SOURCE_INVALID");
    z.string().parse(row.actor_display);
    // Kaynak adsız konuda tablo kodu yerine boş değer de döndürebilir.
    z.string().nullish().parse(row.subject_title);
  }
  return data;
}
export async function readAuditCsv(scope: ClientScope, input: AuditInput) {
  const request = await auditRequest(scope, input);
  const data = await (await scopedBackend(scope)).call("audit_center_export_v1", request);
  if (data.filename !== `audit-${scope.centerId}.csv` || data.mime !== "text/csv")
    throw Error("AUDIT_SOURCE_INVALID");
  instant.parse(data.as_of);
  count.parse(data.row_count);
  z.string().min(1).parse(data.csv);
  return data;
}
export async function readTracking(
  scope: ClientScope,
  input: AuditInput & {
    kind?: "all" | TrackingDirectoryItem["kind"];
    state?: string;
  },
  context?: AccountReadContext,
): Promise<TrackingDirectory> {
  const range = await auditInterval(input);
  const data = await (
    await scopedBackend(scope, undefined, context)
  ).call("tracking_directory_get_v1", {
    ...auditScope(scope),
    page: pageFor(input),
    kind: input.kind ?? "all",
    // Özeti yalnız dizinin tamamını listeleyen okuma kullanır; tek türü okuyan, diğer satırları okutmaz.
    ...(input.kind && input.kind !== "all" ? { summary_scope: "kind" as const } : {}),
    ...(range ? { interval: range } : {}),
    ...(input.query?.trim()
      ? { query: z.string().max(200).parse(input.query.trim()), ...actionsFor(input) }
      : {}),
    ...(input.state?.trim() ? { state: input.state.trim() } : {}),
  });
  validatePage(data, input.cursor, input.limit);
  if (new Set(data.items.map((row) => `${row.kind}:${row.id}`)).size !== data.items.length)
    throw Error("AUDIT_SOURCE_INVALID");
  const { needs_attention: attention, ...totals } = data.summary;
  for (const value of [...Object.values(totals), ...Object.values(attention ?? {})])
    count.parse(value);
  for (const row of data.items) {
    z.enum(["operation", "preview", "job", "automation_run"]).parse(row.kind);
    if (
      row.kind === "automation_run"
        ? row.automation_run?.run_id !== row.id ||
          row.automation_run.center_id !== scope.centerId ||
          !runIsConsistent(row.automation_run)
        : row.automation_run
    )
      throw Error("AUDIT_SOURCE_INVALID");
    if (input.kind && input.kind !== "all" && row.kind !== input.kind)
      throw Error("AUDIT_SOURCE_INVALID");
    if (input.state && row.state !== input.state) throw Error("AUDIT_SOURCE_INVALID");
    if (row.expires_at) instant.parse(row.expires_at);
    if (row.next_attempt_at) instant.parse(row.next_attempt_at);
    if (row.progress_count !== null) count.parse(row.progress_count);
    if (row.total_count !== null) count.parse(row.total_count);
    if (row.attempts !== undefined) count.parse(row.attempts);
    if (row.max_attempts !== undefined) count.parse(row.max_attempts);
    const result = row.import_result;
    if (result) {
      const {
        total_rows,
        applied_rows,
        replayed_rows,
        skipped_rows,
        failed_rows,
        unprocessed_rows,
      } = result;
      z.enum(["complete", "partial", "not_applied"]).parse(result.outcome);
      const counts = [applied_rows, replayed_rows, skipped_rows, failed_rows, unprocessed_rows];
      for (const value of [total_rows, ...counts]) count.parse(value);
      if (
        row.kind !== "job" ||
        row.operation !== "import_rows_process_v1" ||
        (row.state !== "succeeded" && row.state !== "failed") ||
        counts.reduce((sum, value) => sum + value, 0) !== total_rows
      )
        throw Error("AUDIT_SOURCE_INVALID");
    }
    if (
      row.progress_count !== null &&
      row.total_count !== null &&
      row.progress_count > row.total_count
    )
      throw Error("AUDIT_SOURCE_INVALID");
  }
  return data;
}
/** Süresi dolmamış kendi önizlemesi; kaynak özgün yetkiyi yeniden denetler. */
export async function readOwnPreview(scope: ClientScope, id: string, context?: AccountReadContext) {
  const data = await (
    await scopedBackend(scope, undefined, context)
  ).call("preview_get_v1", { ...auditScope(scope), preview_id: id });
  if (data.id !== id) throw Error("AUDIT_SOURCE_INVALID");
  instant.parse(data.expires_at);
  return data;
}

/** Tek istekte okunabilen en çok satır. */
const newestLimit = 200;

export async function readNewestAudit(
  scope: ClientScope,
  input: AuditInput,
  range?: AuditRange,
  context?: AccountReadContext,
) {
  return readNewest(
    (window, cursor) =>
      readAudit(
        scope,
        { ...input, range: window, cursor, limit: newestLimit, newestFirst: true },
        context,
      ),
    range ?? (await auditInterval(input)),
  );
}

export function readNewestTracking(
  scope: ClientScope,
  kind: "all" | "automation_run",
  range?: AuditRange,
  context?: AccountReadContext,
  search?: AuditSearch,
) {
  return readNewest(
    (window, cursor) =>
      readTracking(
        scope,
        {
          period: "all",
          ...search,
          kind,
          range: window,
          cursor,
          limit: newestLimit,
          newestFirst: true,
        },
        context,
      ),
    range,
  );
}

/** Kaydın işlem bittikten hemen sonra yazılabileceği süre. */
const recordDelay = 5 * 60_000;
const maxRecordPages = 5;

/** İşlemlerin denetim kayıtları: konuyu, eski ve yeni değerleri ve gerekçeyi taşır. */
export async function readOperationRecords(
  scope: ClientScope,
  operations: { id: string; created_at: string }[],
  context?: AccountReadContext,
) {
  const missing = new Set(operations.map(({ id }) => id));
  const times = operations.map(({ created_at }) => Date.parse(created_at));
  const range = {
    starts_at: new Date(Math.min(...times)).toISOString(),
    ends_at: new Date(Math.max(...times) + recordDelay).toISOString(),
  };
  const records = new Map<string, AuditView>();
  let cursor: string | undefined;
  for (let page = 0; page < maxRecordPages && missing.size; page += 1) {
    const data = await readAudit(
      scope,
      { period: "all", range, cursor, limit: newestLimit, newestFirst: true },
      context,
    );
    for (const row of data.items)
      if (row.operation_id && missing.delete(row.operation_id)) records.set(row.operation_id, row);
    cursor = data.next_cursor ?? undefined;
    if (!cursor) break;
  }
  return records;
}

export type OperationFilter = "attention" | "running" | "retry";
type StateRead = {
  kind: TrackingDirectoryItem["kind"];
  state: string;
  query?: string;
};
const filterReads: Record<OperationFilter, StateRead[]> = {
  attention: [
    { kind: "preview", state: "current" },
    { kind: "job", state: "failed" },
    // Tamamlanan içe aktarmanın bir bölümü uygulanmamış olabilir.
    { kind: "job", state: "succeeded", query: "import_rows_process_v1" },
    { kind: "automation_run", state: "failed" },
    { kind: "automation_run", state: "partial" },
  ],
  running: [
    { kind: "job", state: "pending" },
    { kind: "job", state: "running" },
    { kind: "automation_run", state: "in_progress" },
  ],
  retry: [{ kind: "job", state: "retry_wait" }],
};
const maxFilterPages = 5;
const withFilterSlot = createReadSlots(3);

/** Durum kartının saydığı işlemler, en yeniden eskiye. Kart ile liste aynı durumları kapsar. */
export async function readFilteredTracking(
  scope: ClientScope,
  filter: OperationFilter,
  hasRuns: boolean,
  context?: AccountReadContext,
  search?: AuditSearch,
) {
  const reads = filterReads[filter].filter(({ kind }) => hasRuns || kind !== "automation_run");
  const lists = await Promise.all(
    reads.map((read) =>
      withFilterSlot(async () => {
        const items: TrackingDirectoryItem[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < maxFilterPages; page += 1) {
          const data = await readTracking(
            scope,
            { period: "all", ...read, ...search, cursor, limit: newestLimit, newestFirst: true },
            context,
          );
          items.push(...data.items);
          cursor = data.next_cursor ?? undefined;
          if (!cursor) break;
        }
        return items;
      }),
    ),
  );
  // Okumalar arasında durumu değişen satır iki listede de bulunabilir.
  const rows = new Map(lists.flat().map((row) => [`${row.kind}:${row.id}`, row]));
  return [...rows.values()].sort(
    (left, right) => Date.parse(right.created_at) - Date.parse(left.created_at),
  );
}

/** Kaynağın özetinde ayrı yazılmayan çalışma sayısı. */
export async function countRuns(
  scope: ClientScope,
  state: "in_progress" | "succeeded",
  context?: AccountReadContext,
) {
  const page = await readTracking(
    scope,
    { period: "all", kind: "automation_run", state, limit: 1 },
    context,
  );
  return count.parse(page.total_count);
}

/**
 * Satırlarına geçilmeden başarısız olan içe aktarmalar. Yeniden denenebilirler, fakat sonucu
 * oluşmadığı için kaynağın dikkat sayısına girmezler.
 */
export async function countUnstartedImports(scope: ClientScope, context?: AccountReadContext) {
  const operation = "import_rows_process_v1";
  const page = await readTracking(
    scope,
    { period: "all", kind: "job", state: "failed", query: operation, limit: newestLimit },
    context,
  );
  return {
    count: page.items.filter((row) => row.operation === operation && !row.import_result).length,
    more: !!page.next_cursor,
  };
}
