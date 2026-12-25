import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import { getTemporal } from "../../lib/temporal";
import { readNewest, type AuditRange } from "./audit-newest";
import { runIsConsistent } from "../automation/automation-discovery";
import type {
  AuditAction,
  NotificationDispatchSummary,
  RequestAuditCenterExport,
  RequestTrackingDirectoryGet,
  TrackingDirectory,
  TrackingDirectoryItem,
  TrackingKind,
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
  "SECURITY",
] as const;
const instant = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative().safe();
/** Durum kartları; kaynak her kartın saydığı satırları aynı adla listeler. */
export type OperationFilter = "attention" | "running" | "retry";
export type AuditOutcome = "recorded" | "rejected" | "failed" | "all";
const maxActions = 100;
/** Aranan metin ve görünen adı ona uyan işlem kodları. */
export type AuditSearch = Pick<AuditInput, "query" | "actions">;
export type AuditInput = {
  query?: string;
  /** Türkçe adı aranan metne uyan işlem ve olaylar; kaynak yalnız kodları bilir. */
  actions?: AuditAction[];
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
type AuditRequest = Omit<RequestAuditCenterExport, "operation_key">;
function actionsFor(input: AuditInput): Pick<AuditRequest, "query_actions"> {
  const [first, ...rest] = (input.actions ?? []).slice(0, maxActions);
  return first ? { query_actions: [first, ...rest] } : {};
}
async function auditRequest(scope: ClientScope, input: AuditInput): Promise<AuditRequest> {
  const request: AuditRequest = auditScope(scope);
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
    if (
      row.automation_run ? row.automation_run.run_id !== row.id : row.action === "automation_run_v1"
    )
      throw Error("AUDIT_SOURCE_INVALID");
    if (row.automation_run && !runIsConsistent(row.automation_run))
      throw Error("AUDIT_SOURCE_INVALID");
    if (row.notification_dispatch) validateDispatch(row.notification_dispatch);
    // Kaynak adsız konuda tablo kodu yerine boş değer de döndürebilir.
    z.string().nullish().parse(row.subject_title);
  }
  return data;
}
/** Dosyayı arka planda hazırlatır. Yanıtı alınamayan istek aynı anahtarla yinelenirse ikinci iş açılmaz. */
export async function startAuditExport(scope: ClientScope, input: AuditInput, key: string) {
  const { job_id } = await (
    await scopedBackend(scope)
  ).call("audit_center_export_v1", {
    ...(await auditRequest(scope, input)),
    ...(input.outcome ? { outcome: input.outcome } : {}),
    operation_key: key,
  });
  return z.uuid().parse(job_id);
}
/** Başarısız dışa aktarmayı kendi süzgeçleriyle yeniden başlatır. Organizasyon verisi bir merkeze bağlı değildir. */
export async function retryExport(
  scope: ClientScope,
  { id, kind }: Pick<TrackingDirectoryItem, "id" | "kind">,
  key: string,
) {
  const { center_id, ...common } = auditScope(scope);
  const { job_id } = await (
    await scopedBackend(scope)
  ).call("report_export_start_v1", {
    ...common,
    center_id: kind === "organization_export" ? null : center_id,
    retry_job_id: id,
    operation_key: key,
  });
  return z.uuid().parse(job_id);
}
/** Ulaşmayan e-postaları yeniden sıraya alır; sıraya giren sayıyı döndürür. */
export async function retryDispatch(scope: ClientScope, id: string, key: string) {
  const data = await (
    await scopedBackend(scope)
  ).call("notification_dispatch_retry_v1", {
    ...auditScope(scope),
    dispatch_id: id,
    operation_key: key,
  });
  if (data.dispatch_id !== id) throw Error("AUDIT_SOURCE_INVALID");
  return count.parse(data.queued_count);
}
/** `tracked`, başlatıldıktan sonra kendi başına süren işlerdir; önizleme ve anlık işlemleri içermez. */
type TrackingRead = NonNullable<RequestTrackingDirectoryGet["kind"]>;
const isSet = (kind: TrackingRead) => kind === "all" || kind === "tracked";
const trackingKinds = z.enum([
  "operation",
  "preview",
  "job",
  "automation_run",
  "audit_export",
  "organization_export",
  "notification_dispatch",
  "account_deletion",
  "organization_deletion",
] satisfies TrackingKind[]);

/** Kişi başına tek e-posta sonucu vardır; toplamı tutmayan gönderim ekrana yazılmaz. */
function validateDispatch(dispatch: NotificationDispatchSummary) {
  z.enum(["running", "succeeded", "partial", "failed"]).parse(dispatch.state);
  const emails = [
    dispatch.email_delivered_count,
    dispatch.email_pending_count,
    dispatch.email_failed_count,
    dispatch.email_off_count,
    dispatch.email_unavailable_count,
  ];
  for (const value of [
    ...emails,
    dispatch.recipient_count,
    dispatch.in_app_count,
    dispatch.retryable_count,
  ])
    count.parse(value);
  if (emails.reduce((sum, value) => sum + value, 0) !== dispatch.recipient_count)
    throw Error("AUDIT_SOURCE_INVALID");
}

export async function readTracking(
  scope: ClientScope,
  input: AuditInput & {
    kind?: TrackingRead;
    state?: string;
    card?: OperationFilter;
  },
  context?: AccountReadContext,
): Promise<TrackingDirectory> {
  const range = await auditInterval(input);
  const kind = input.kind ?? "all";
  const data = await (
    await scopedBackend(scope, undefined, context)
  ).call("tracking_directory_get_v1", {
    ...auditScope(scope),
    page: pageFor(input),
    kind,
    // Tek türü okuyan, özet için diğer satırları okutmaz; `tracked` zaten yalnız kendi kümesini sayar.
    ...(!isSet(kind) ? { summary_scope: "kind" as const } : {}),
    ...(range ? { interval: range } : {}),
    ...(input.query?.trim()
      ? { query: z.string().max(200).parse(input.query.trim()), ...actionsFor(input) }
      : {}),
    ...(input.state?.trim() ? { state: input.state.trim() } : {}),
    ...(input.card ? { card: input.card } : {}),
  });
  validatePage(data, input.cursor, input.limit);
  if (new Set(data.items.map((row) => `${row.kind}:${row.id}`)).size !== data.items.length)
    throw Error("AUDIT_SOURCE_INVALID");
  const { needs_attention: attention, cards, ...totals } = data.summary;
  for (const value of [
    ...Object.values(totals),
    ...Object.values(attention ?? {}),
    ...Object.values(cards ?? {}),
  ])
    count.parse(value);
  for (const row of data.items) {
    trackingKinds.parse(row.kind);
    if (
      row.kind === "automation_run"
        ? row.automation_run?.run_id !== row.id ||
          row.automation_run.center_id !== scope.centerId ||
          !runIsConsistent(row.automation_run)
        : row.automation_run
    )
      throw Error("AUDIT_SOURCE_INVALID");
    // Satır türünün kendi ayrıntısı olmadan sonucu ve kişileri anlatılamaz.
    if (
      (row.kind === "notification_dispatch") !== !!row.notification_dispatch ||
      (row.kind === "account_deletion") !== !!row.account_deletion ||
      (row.kind === "organization_deletion") !== !!row.organization_deletion
    )
      throw Error("AUDIT_SOURCE_INVALID");
    if (row.notification_dispatch) validateDispatch(row.notification_dispatch);
    if (!isSet(kind) && row.kind !== kind) throw Error("AUDIT_SOURCE_INVALID");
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
  kind: TrackingRead,
  range?: AuditRange,
  context?: AccountReadContext,
  search?: AuditSearch,
  card?: OperationFilter,
) {
  return readNewest(
    (window, cursor) =>
      readTracking(
        scope,
        {
          period: "all",
          ...search,
          card,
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
