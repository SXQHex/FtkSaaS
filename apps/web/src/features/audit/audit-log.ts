import type {
  AccountSecurityEvent,
  AccountSessionView,
  AuditView,
  AutomationRunSummary,
  SessionLocation,
} from "@ftksaas/api-contracts";
import { readSecurityHistory } from "../account/security";
import { readSessions } from "../account/sessions";
import type { AuditRange } from "./audit-newest";

export type AuditResult = "recorded" | "failed" | "denied";
export const auditResults: AuditResult[] = ["recorded", "failed", "denied"];
/** Kişinin kendi hesabının giriş ve güvenlik kayıtları; merkez kaynağında bulunmaz. */
export const accountModule = "account" as const;
export const automationModule = "M17";

export type AuditEntry = { id: string; created_at: string; result: AuditResult } & (
  | { source: "record"; row: AuditView }
  | { source: "run"; row: AutomationRunSummary }
  | { source: "session"; row: AccountSessionView }
  | { source: "security"; row: AccountSecurityEvent; session?: AccountSessionView }
);

/** Kaynak kaydın kendisini kesinleşmiş sayar; işin sonucu ayrı alandan okunur. */
export function recordResult(state: string | null | undefined): AuditResult {
  if (state === "failed" || state === "failed_final") return "failed";
  return state === "denied" ? "denied" : "recorded";
}

/** İçe veya dışa aktarmanın nihai sonucu. Bilerek atlanan satır başarısızlık değildir. */
const jobFailed = ({ job_result, effects }: AuditView) =>
  job_result === "failed" ||
  job_result === "not_applied" ||
  (job_result === "partial" && !!effects?.rows_failed);

/** Kaydın işi İşlemler'de bulunduğu kimlik: içe ve dışa aktarmada iş kaydın konusudur. */
export const operationIdOf = (row: AuditView) =>
  row.action === "import_apply_v1" || row.action === "report_export_start_v1"
    ? row.subject.id
    : (row.operation_id ?? undefined);

export const recordEntry = (row: AuditView): AuditEntry => ({
  source: "record",
  id: row.id,
  created_at: row.created_at,
  // Reddedilen ve başarısız denemeler kaynakta ayrı tutulur; kesinleşmiş kayıt kendi işinin sonucunu taşır.
  result:
    row.result === "rejected"
      ? "denied"
      : row.result === "failed"
        ? "failed"
        : jobFailed(row)
          ? "failed"
          : recordResult(row.operation_state),
  row,
});

/** Çalışma başladığı anda tek satırla girer; bitince aynı satır nihai sonucu yazar, ikinci satır açılmaz. */
export const runEntries = (rows: AutomationRunSummary[]): AuditEntry[] =>
  rows.map((row) => ({
    source: "run",
    id: row.run_id,
    created_at: row.created_at,
    result: row.state === "failed" || row.state === "partial" ? "failed" : "recorded",
    row,
  }));

const maxPages = 10;
async function readAll<Item>(
  read: (cursor?: string) => Promise<{ items: Item[]; next_cursor: string | null }>,
) {
  const items: Item[] = [];
  let cursor: string | undefined;
  for (let count = 0; count < maxPages; count += 1) {
    const page = await read(cursor);
    items.push(...page.items);
    if (!page.next_cursor) return items;
    if (page.next_cursor === cursor) break;
    cursor = page.next_cursor;
  }
  throw Error("AUDIT_SOURCE_INVALID");
}

/** Kişinin kendi açık oturumlarının başlangıcı ile hesabının güvenlik olayları, en yeniden eskiye. */
export async function readOwnSecurity(signal?: AbortSignal): Promise<AuditEntry[]> {
  const [sessions, events] = await Promise.all([
    readAll((cursor) => readSessions(cursor, signal)),
    readAll((cursor) => readSecurityHistory(cursor, signal)),
  ]);
  const opened = new Map(sessions.map((row) => [row.session_id, row]));
  return [
    ...sessions.map((row): AuditEntry => ({
      source: "session",
      id: row.session_id,
      created_at: row.created_at,
      result: "recorded",
      row,
    })),
    ...events.map((row): AuditEntry => ({
      source: "security",
      id: row.id,
      created_at: row.at,
      result: "recorded",
      row,
      session: row.session_id ? opened.get(row.session_id) : undefined,
    })),
  ].sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
}

export const inRange = (entry: { created_at: string }, range: AuditRange | undefined) =>
  !range ||
  (Date.parse(entry.created_at) >= Date.parse(range.starts_at) &&
    Date.parse(entry.created_at) < Date.parse(range.ends_at));

const browsers: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const systems: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bLinux\b/, "Linux"],
];
/** Tarayıcı ve sistem adı; tanınmayan bilgi olduğu gibi kalır. */
export function deviceName(userAgent: string | null) {
  if (!userAgent) return undefined;
  const find = (rows: [RegExp, string][]) => rows.find(([pattern]) => pattern.test(userAgent))?.[1];
  return [find(browsers), find(systems)].filter(Boolean).join(", ") || userAgent;
}

/** Oturumun yaklaşık yeri. Ülke, şehir bilinmiyorsa veya önceki girişten farklıysa yazılır. */
export function placeName(location: SessionLocation | null | undefined) {
  if (!location) return undefined;
  const country =
    location.country && new Intl.DisplayNames(["tr"], { type: "region" }).of(location.country);
  return (
    [location.city, (!location.city || location.country_changed) && country]
      .filter(Boolean)
      .join(", ") || undefined
  );
}
