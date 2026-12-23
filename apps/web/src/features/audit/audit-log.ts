import type {
  AuditAccountEvent,
  AuditView,
  AutomationRunSummary,
  SessionLocation,
} from "@ftksaas/api-contracts";

export type AuditResult = "recorded" | "failed" | "denied";
export const auditResults: AuditResult[] = ["recorded", "failed", "denied"];
/** Merkezdeki kişilerin giriş ve hesap güvenliği kayıtları. */
export const securityModule = "SECURITY";
/** Güvenlik kayıtlarının kodları; birim testi listeyi sözleşmeyle eşitler. */
export const accountEvents: AuditAccountEvent[] = [
  "signed_in",
  "session_labelled",
  "session_revoked",
  "other_sessions_revoked",
  "totp_enabled",
  "totp_disabled",
  "email_changed",
  "phone_changed",
  "identity_linked",
  "identity_unlinked",
];
export const automationModule = "M17";

export type AuditEntry = {
  id: string;
  created_at: string;
  result: AuditResult;
  /** Kaydın İşlemler'deki satırları; yalnız okuyanın orada gördükleri gelir. */
  tracking: NonNullable<AuditView["tracking_items"]>;
} & ({ source: "record"; row: AuditView } | { source: "run"; row: AutomationRunSummary });

/** Çalışma tek satırla girer; bitince aynı satır nihai sonucu yazar. Kısmen tamamlanan çalışma başarılı sayılmaz. */
const runResult = ({ state }: AutomationRunSummary): AuditResult =>
  state === "partial" || state === "failed" ? "failed" : "recorded";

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

export const recordEntry = (row: AuditView): AuditEntry =>
  row.automation_run
    ? {
        source: "run",
        id: row.id,
        created_at: row.created_at,
        result: runResult(row.automation_run),
        tracking: row.tracking_items ?? [],
        row: row.automation_run,
      }
    : {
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
        tracking: row.tracking_items ?? [],
        row,
      };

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
