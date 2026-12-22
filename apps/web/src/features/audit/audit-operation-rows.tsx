import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import type {
  AuditView,
  AutomationRunSummary,
  TrackingDirectoryItem,
} from "@ftksaas/api-contracts";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import type { ImportRerun } from "../reports/report-import-editor";
import { reportFileName } from "../reports/reports-presentation";
import { PreviewCountdown } from "./audit-countdown";
import {
  isImportRestart,
  isOwn,
  isPartialImport,
  isRetryable,
  type AuditOperation,
  type useRunFacts,
} from "./audit-directory";
import { runFailure, type AuditEntryText } from "./audit-entry-text";
import { actionKey, auditLabels, trackingTone } from "./audit-labels";
import { recordEntry, type AuditEntry } from "./audit-log";
import {
  operationReference,
  sourceNames,
  type AuditSubject,
  type SessionChange,
} from "./audit-subject";
import { shortCode, type AuditText } from "./audit-text";
import { sessionChangeTime } from "./audit-time";
import type { AuditOperationRow } from "./audit-view";

export const operationRowId = (operation: Pick<AuditOperation, "source"> & { id: string }) =>
  `${operation.source}:${operation.id}`;
export type PreviewItem = TrackingDirectoryItem & { expires_at: string };

const isNamed = (row: AuditView) =>
  !!sourceNames(row).title || !!row.subject_person_display || !!row.settings_sections?.length;
const formatCount = (value: number) => value.toLocaleString("tr-TR");
// Rounded down so that an unfinished job never reads as %100.
const formatProgress = (processed: number, total: number) =>
  new Intl.NumberFormat("tr-TR", { style: "percent" }).format(
    Math.floor((processed / total) * 100) / 100,
  );

/** Satır kendi ayrıntısını taşıyorsa denetim kaydı gibi anlatılır. */
const detailOf = (row: TrackingDirectoryItem): AuditView | undefined =>
  row.diff === undefined || !row.subject
    ? undefined
    : {
        ...row,
        failure_reason: undefined,
        action: row.operation,
        subject: row.subject,
        subject_title: row.subject_title ?? undefined,
        actor_display: row.actor_display ?? "",
        reason: row.reason ?? null,
        diff: row.diff,
      };

export function auditOperationRows(
  operations: AuditOperation[],
  {
    t,
    text,
    timezone,
    now,
    locked,
    importHref,
    subjects,
    records,
    describe,
    changes,
    facts,
    onPreview,
    onPreviewEnd,
    onRetryReport,
    onRetryRun,
    onRerunImport,
  }: {
    t: TFunction;
    text: AuditText;
    timezone: string;
    now: string;
    locked: boolean;
    importHref: string;
    subjects: Map<string, AuditSubject>;
    /** İşlemin denetim kaydı; konusu ve ayrıntısı oradan okunur. */
    records: Map<string, AuditView>;
    describe: (entry: AuditEntry) => AuditEntryText;
    changes: Map<string, SessionChange>;
    facts: ReturnType<typeof useRunFacts>;
    onPreview: (item: PreviewItem) => void;
    onPreviewEnd: () => void;
    onRetryReport: (item: { id: string; date: string }) => void;
    onRetryRun: (run: AutomationRunSummary) => void;
    onRerunImport: (source: ImportRerun) => void;
  },
): AuditOperationRow[] {
  const labels = auditLabels(t);
  const button = (label: string, onPress: () => void) => (
    <Button
      variant="outline-subtle"
      size="sm"
      className="rounded-md"
      isDisabled={locked}
      onPress={onPress}
    >
      {label}
    </Button>
  );
  const code = (id: string) => t(($) => $.audit.operationCode, { code: shortCode(id) });
  const note = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" ");
  const progressLabel = (processed: number, total: number | null) =>
    total === null
      ? t(($) => $.audit.processed, { processed: formatCount(processed) })
      : t(($) => $.audit.processedTotal, {
          processed: formatCount(processed),
          total: formatCount(total),
        });
  const ratio = (processed: number, total: number) =>
    t(($) => $.audit.processedRatio, {
      processed: formatCount(processed),
      total: formatCount(total),
    });

  function runRow(row: AutomationRunSummary, canRetry = true): AuditOperationRow {
    const kind = facts.kinds.get(row.run_id);
    const reasons = facts.reasons.get(row.run_id);
    const state = row.state === "in_progress" ? "running" : row.state;
    const partial = state === "partial";
    const processed = partial ? row.succeeded_count : row.job_count - row.in_progress_count;
    const name = { name: row.automation_name };
    return {
      id: operationRowId({ source: "run", id: row.run_id }),
      title:
        kind === "send_reminder"
          ? t(($) => $.audit.runs.notify, name)
          : kind === "create_followup"
            ? t(($) => $.audit.runs.followup, name)
            : t(($) => $.audit.runs.unknown, name),
      context: code(row.run_id),
      state: labels.state(state),
      stateTone: trackingTone(state),
      note: row.failed_count > 0 ? `${runFailure(t, kind, row.failed_count, reasons)}.` : "",
      progress:
        (partial || state === "running") && row.job_count > 0
          ? {
              count: processed,
              total: row.job_count,
              label: progressLabel(processed, row.job_count),
              ratio: partial
                ? ratio(processed, row.job_count)
                : formatProgress(processed, row.job_count),
            }
          : undefined,
      action:
        canRetry && (partial || state === "failed") && row.retry_available_count > 0
          ? button(partial ? t(($) => $.audit.runs.retryFailed) : t(($) => $.audit.retry), () =>
              onRetryRun(row),
            )
          : undefined,
    };
  }

  const recordOf = (row: TrackingDirectoryItem) => detailOf(row) ?? records.get(row.id);

  function subjectOf(row: TrackingDirectoryItem) {
    const reference = operationReference(row, records.get(row.id));
    return reference && subjects.get(`${row.operation}:${reference.id}`);
  }

  /** Satırın konusu; kaydın adı bilinmiyorsa boş kalır. */
  function trackingSubject(row: TrackingDirectoryItem) {
    const subject = subjectOf(row);
    const detail = detailOf(row);
    if (subject && (!detail || subject.kind === "money")) return text.title(subject, row.operation);
    const record = detail ?? records.get(row.id);
    if (record && isNamed(record)) return describe(recordEntry(record)).subject;
    const { title, person } = sourceNames(row);
    const name = person ? text.join(person, title) : title;
    return row.subject_deleted && row.subject
      ? t(($) => $.audit.deletedSubject, { subject: name ?? labels.subject(row.subject.type) })
      : name;
  }

  function trackingTitle(row: TrackingDirectoryItem) {
    if (row.report_file)
      return t(($) => $.audit.reportTitle, { name: reportFileName(row.report_file!, t) });
    const name = labels.operation(row.operation);
    const file = row.file_name ?? row.import_source?.file_name;
    if (file) return t(($) => $.audit.titled, { name, subject: file });
    const change = changes.get(row.id);
    if (change?.title && change.count === 1) {
      const subject = t(($) => $.audit.sessionOn, {
        title: change.title,
        date: sessionChangeTime({ starts_at: change.from }, change.to, timezone),
      });
      return Date.parse(change.from) === Date.parse(change.to)
        ? t(($) => $.audit.titled, { name, subject })
        : t(($) => $.audit.sessionMove, { subject });
    }
    const subject = trackingSubject(row);
    return subject ? t(($) => $.audit.titled, { name, subject }) : name;
  }

  function changeNote(change: SessionChange) {
    const notify =
      change.recipients === undefined
        ? t(($) => $.audit.changeNotifyUnread)
        : change.recipients
          ? t(($) => $.audit.changeNotify, { count: change.recipients })
          : t(($) => $.audit.changeNotifyNone);
    return change.conflict
      ? t(($) => $.audit.changeConflict, { notify })
      : change.blocked
        ? t(($) => $.audit.changeBlocked, { notify })
        : t(($) => $.audit.changeClear, { notify });
  }

  /** Önizlemeyi uygulatmayan nedenler; tanınmayan kod yazılmaz. */
  function blockers(row: TrackingDirectoryItem) {
    if (!row.blockers?.count) return [];
    const reasons = row.blockers.codes.flatMap((name) => {
      const reason = labels.error(name);
      return reason === name ? [] : [reason];
    });
    return [
      reasons.length
        ? t(($) => $.audit.blockersLine, { reasons: reasons.join(", ") })
        : t(($) => $.audit.blocked),
    ];
  }

  /** Değişiklikler, tutar, etki ve gerekçe; önizlemede engeller ile uygulayan işlem de. */
  function trackingDetails(row: TrackingDirectoryItem) {
    const record = recordOf(row);
    return [
      ...(record ? describe(recordEntry(record)).details : []),
      ...blockers(row),
      ...(row.applied_operation_id
        ? [t(($) => $.audit.appliedBy, { code: code(row.applied_operation_id) })]
        : []),
    ].join(" · ");
  }

  function trackingRow(row: TrackingDirectoryItem): AuditOperationRow {
    const record = records.get(row.id);
    const result = row.import_result;
    const partial = isPartialImport(row);
    const applied = result ? result.applied_rows + result.replayed_rows : 0;
    const processed = partial ? applied : row.progress_count;
    const total = partial && result ? result.total_rows : row.total_count;
    const reportFile = row.report_file;
    // Yanıtı artık saklanmayan işlem, kaydı kesinleşmişse tamamlanmıştır.
    const completed =
      row.state === "result_expired" &&
      (row.recorded_state ?? record?.operation_state) === "succeeded";
    const state = partial ? "partial" : completed ? "succeeded" : row.state;
    const currentUntil =
      row.kind === "preview" && row.state === "current" ? row.expires_at : undefined;
    const change = currentUntil ? changes.get(row.id) : undefined;
    const subject = subjectOf(row);
    const version = subject?.kind === "name" ? subject.version : undefined;
    const own = isOwn(row);
    const canRetry = row.can_retry ?? own;
    const actor = own
      ? undefined
      : labels.actor(row.actor_display ?? t(($) => $.audit.unknownActor), row.actor_state);
    // Süresi dolan önizlemenin dosyası yalnız sahibinin adına yeniden okunur.
    const source = own && row.import_source?.rerun_available ? row.import_source : undefined;
    let action: ReactNode;
    if (source && canRetry && isImportRestart(row))
      action = button(
        t(($) => $.audit.retry),
        () => onRerunImport(source),
      );
    else if (source && row.kind === "preview" && row.state === "expired")
      action = button(
        t(($) => $.audit.renewPreview),
        () => onRerunImport(source),
      );
    else if (own && isImportRestart(row))
      action = locked ? undefined : (
        <LinkButton variant="outline-subtle" size="sm" className="rounded-md" href={importHref}>
          {t(($) => $.audit.retry)}
        </LinkButton>
      );
    else if (canRetry && isRetryable(row))
      action = button(
        t(($) => $.audit.retry),
        () => onRetryReport({ id: row.id, date: text.date(row.created_at) }),
      );
    else if (currentUntil && (row.can_apply ?? own))
      action = button(
        t(($) => $.audit.openPreview),
        () => onPreview({ ...row, expires_at: currentUntil }),
      );
    const notes = note([
      change && changeNote(change),
      row.failure_reason === "timeout"
        ? result?.outcome === "not_applied"
          ? t(($) => $.audit.importTimeout)
          : t(($) => $.audit.timeout)
        : row.safe_error_code && `${labels.error(row.safe_error_code)}.`,
      row.state === "retry_wait" && t(($) => $.audit.autoRetryNote),
      result &&
        (partial
          ? t(($) => $.audit.importPartial, {
              applied: formatCount(applied),
              left: formatCount(result.total_rows - applied),
            })
          : result.outcome === "complete"
            ? t(($) => $.audit.importApplied, { applied: formatCount(applied) })
            : !row.safe_error_code && !row.failure_reason && t(($) => $.audit.importNone)),
      row.state === "succeeded" &&
        !!reportFile?.expires_at &&
        !reportFile.deleted_at &&
        Date.parse(reportFile.expires_at) > Date.parse(now) &&
        t(($) => $.audit.reportReady),
      row.state === "succeeded" &&
        actionKey(row.operation) === "product_publish" &&
        (version === undefined
          ? t(($) => $.audit.productPublished)
          : t(($) => $.audit.productPublishedVersion, { version })),
      row.state === "failed" &&
        actionKey(row.operation) === "sale_refund" &&
        t(($) => $.audit.refundFailed),
      row.kind === "preview" && row.state === "expired" && t(($) => $.audit.expiredNote),
    ]);
    const expired = row.kind === "preview" && row.state === "expired";
    return {
      id: operationRowId({ source: "tracking", id: row.id }),
      title: trackingTitle(row),
      context: text.join(code(row.id), actor),
      state: labels.state(state),
      stateTone: trackingTone(state),
      action,
      // İşleme özgü açıklama yoksa kaydın değişiklikleri ve gerekçesi yazar.
      note: expired ? note([notes, trackingDetails(row)]) : notes || trackingDetails(row),
      detail: currentUntil ? (
        <PreviewCountdown until={currentUntil} onEnd={onPreviewEnd} />
      ) : row.next_attempt_at ? (
        [
          t(($) => $.audit.nextAttempt, { time: text.near(row.next_attempt_at) }),
          !!row.attempts && !!row.max_attempts && ratio(row.attempts, row.max_attempts),
        ]
          .filter(Boolean)
          .join(" · ")
      ) : undefined,
      progress:
        (partial || row.state === "running" || (row.state === "retry_wait" && total === null)) &&
        processed !== null
          ? {
              count: processed,
              total: total || undefined,
              label: progressLabel(processed, total),
              ratio: !total
                ? undefined
                : partial
                  ? ratio(processed, total)
                  : formatProgress(processed, total),
            }
          : undefined,
    };
  }

  return operations.map((operation) =>
    operation.source === "run"
      ? runRow(operation.row, operation.canRetry)
      : trackingRow(operation.row),
  );
}
