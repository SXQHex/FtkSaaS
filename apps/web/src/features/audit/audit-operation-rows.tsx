import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import type {
  AccountDeletionSummary,
  AutomationRunSummary,
  NotificationDispatchSummary,
  OrganizationDeletionSummary,
  TrackingDirectoryItem,
  TrackingReportFile,
} from "@ftksaas/api-contracts";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import type { ImportRerun } from "../reports/report-import-editor";
import { reportFileName } from "../reports/reports-presentation";
import {
  isDirectExport,
  isImportRestart,
  isOwn,
  isPartialImport,
  isRetryable,
} from "./audit-directory";
import { dispatchText } from "./audit-dispatch";
import { runFailure } from "./audit-entry-text";
import { auditLabels, trackingTone } from "./audit-labels";
import { sourceNames } from "./audit-subject";
import { shortCode, type AuditText } from "./audit-text";
import type { AuditOperationRow } from "./audit-view";

export const operationRowId = ({ kind, id }: Pick<TrackingDirectoryItem, "kind" | "id">) =>
  `${kind}:${id}`;

/** Aynı içe aktarma üye veya aday listesi taşır; türü dosyanın eşlemesinde yazar. */
const importsLeads = (row: TrackingDirectoryItem) =>
  row.import_source?.mapping.kind === "crm_applications";
const formatCount = (value: number) => value.toLocaleString("tr-TR");
// Rounded down so that an unfinished job never reads as %100.
const formatProgress = (processed: number, total: number) =>
  new Intl.NumberFormat("tr-TR", { style: "percent" }).format(
    Math.floor((processed / total) * 100) / 100,
  );

export function auditOperationRows(
  operations: TrackingDirectoryItem[],
  {
    t,
    text,
    now,
    locked,
    importHref,
    onDownload,
    onRetryDispatch,
    onRetryExport,
    onRetryReport,
    onRetryRun,
    onRerunImport,
  }: {
    t: TFunction;
    text: AuditText;
    now: string;
    locked: boolean;
    importHref: string;
    onDownload: (row: TrackingDirectoryItem) => void;
    onRetryDispatch: (row: TrackingDirectoryItem) => void;
    onRetryExport: (row: TrackingDirectoryItem) => void;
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
  const sentence = (part: string | undefined) => part && `${part}.`;
  const ratio = (processed: number, total: number) =>
    t(($) => $.audit.processedRatio, {
      processed: formatCount(processed),
      total: formatCount(total),
    });
  /** Süren işte yüzde, sonucu belli olan parçalı işte sayı yazar. */
  const progress = (processed: number, total: number | null, counted: boolean) => ({
    count: processed,
    total: total || undefined,
    label:
      total === null
        ? t(($) => $.audit.processed, { processed: formatCount(processed) })
        : t(($) => $.audit.processedTotal, {
            processed: formatCount(processed),
            total: formatCount(total),
          }),
    ratio: !total
      ? undefined
      : counted
        ? ratio(processed, total)
        : formatProgress(processed, total),
  });
  /** Bütün satırların ortak kısmı. İşi başkası başlattıysa adı yazar. */
  const base = (row: TrackingDirectoryItem, state: string, title: string) => ({
    id: operationRowId(row),
    title,
    context: text.join(
      code(row.id),
      isOwn(row) ||
        row.kind === "account_deletion" ||
        row.kind === "automation_run" ||
        (!row.actor_display && row.actor_state !== "system")
        ? undefined
        : labels.actor(row.actor_display ?? t(($) => $.audit.unknownActor), row.actor_state),
    ),
    state: labels.state(state),
    stateTone: trackingTone(state),
  });

  function runDone(kind: AutomationRunSummary["action_kind"], count: number) {
    const sent = { count };
    return !count
      ? t(($) => $.audit.runs.nothing)
      : kind === "send_reminder"
        ? t(($) => $.audit.runs.notifySucceeded, sent)
        : kind === "create_followup"
          ? t(($) => $.audit.runs.followupSucceeded, sent)
          : t(($) => $.audit.runs.unknownSucceeded, sent);
  }

  function runRow(row: TrackingDirectoryItem, run: AutomationRunSummary): AuditOperationRow {
    const kind = run.action_kind;
    const state = run.state === "in_progress" ? "running" : run.state;
    const partial = state === "partial";
    const processed = partial ? run.succeeded_count : run.job_count - run.in_progress_count;
    const name = { name: run.automation_name };
    return {
      ...base(
        row,
        state,
        kind === "send_reminder"
          ? t(($) => $.audit.runs.notify, name)
          : kind === "create_followup"
            ? t(($) => $.audit.runs.followup, name)
            : t(($) => $.audit.runs.unknown, name),
      ),
      note:
        run.failed_count > 0
          ? `${runFailure(t, run)}.`
          : state === "succeeded"
            ? runDone(kind, run.succeeded_count)
            : state === "cancelled"
              ? t(($) => $.audit.runs.cancelled)
              : "",
      progress:
        (partial || state === "running") && run.job_count > 0
          ? progress(processed, run.job_count, partial)
          : undefined,
      action:
        row.can_retry !== false && (partial || state === "failed") && run.retry_available_count > 0
          ? button(partial ? t(($) => $.audit.retryFailed) : t(($) => $.audit.retry), () =>
              onRetryRun(run),
            )
          : undefined,
    };
  }

  /** "Seans iptali bildirimi: Salsa orta, 6 Kas 18:00" */
  function dispatchRow(
    row: TrackingDirectoryItem,
    dispatch: NotificationDispatchSummary,
  ): AuditOperationRow {
    const { title } = sourceNames(row);
    const startsAt = row.subject_context?.starts_at;
    const subject = title ?? labels.subject(row.subject?.type ?? "sessions");
    const sent = dispatchText(t, dispatch);
    const { state, recipient_count: total, email_failed_count: failed } = dispatch;
    const unfinished = state === "partial" || state === "failed";
    return {
      ...base(
        row,
        state,
        t(($) => $.audit.titled, {
          name: t(($) => $.audit.dispatch.kinds[dispatch.kind]),
          subject: startsAt
            ? t(($) => $.audit.sessionOn, { title: subject, date: text.date(startsAt) })
            : subject,
        }),
      ),
      note: note([
        // Hedefteki gibi eksik kalan iş önce kime ulaşmadığını söyler.
        sentence(sent.failed),
        !unfinished && sentence(sent.notified),
        sentence(sent.emails),
        row.reason && t(($) => $.audit.reasonLine, { reason: row.reason }),
      ]),
      progress:
        state === "running"
          ? progress(total - dispatch.email_pending_count, total, false)
          : state === "partial"
            ? progress(total - failed, total, true)
            : undefined,
      action:
        row.can_retry && dispatch.retryable_count > 0
          ? button(
              state === "failed" ? t(($) => $.audit.retry) : t(($) => $.audit.retryFailed),
              () => onRetryDispatch(row),
            )
          : undefined,
    };
  }

  /** Silmenin neden durduğu ve platforma söylenecek destek kodu. */
  const deletionReason = ({
    state,
    reason,
    support_reference,
  }: AccountDeletionSummary | OrganizationDeletionSummary) =>
    note([
      reason && t(($) => $.audit.deletion.reasons[reason]),
      state === "stuck" && t(($) => $.audit.deletion.support, { code: support_reference }),
      state === "retry_wait" && t(($) => $.audit.autoRetryNote),
    ]);
  const nextAttempt = (at: string | null) =>
    at ? t(($) => $.audit.nextAttempt, { time: text.near(at) }) : undefined;

  /** Yönetici üyenin silme işini yalnız izler; düğmesi yoktur. */
  function accountRow(
    row: TrackingDirectoryItem,
    deletion: AccountDeletionSummary,
  ): AuditOperationRow {
    const { title, person } = sourceNames(row);
    const until = deletion.cancellable_until;
    return {
      ...base(
        row,
        deletion.state,
        t(($) => $.audit.titled, {
          name: labels.operation(row.operation),
          subject: person ?? title ?? labels.subject("people"),
        }),
      ),
      note:
        deletionReason(deletion) ||
        (deletion.state === "withdrawal_period"
          ? until
            ? t(($) => $.audit.deletion.withdrawableUntil, { time: text.date(until) })
            : t(($) => $.audit.deletion.withdrawable)
          : deletion.state === "running"
            ? t(($) => $.audit.deletion.running)
            : deletion.state === "cancelled"
              ? t(($) => $.audit.deletion.withdrawn)
              : deletion.state === "completed"
                ? deletion.completed_at
                  ? t(($) => $.audit.deletion.completedAt, {
                      time: text.date(deletion.completed_at),
                    })
                  : t(($) => $.audit.deletion.completed)
                : ""),
      detail: nextAttempt(deletion.next_attempt_at),
    };
  }

  function organizationRow(
    row: TrackingDirectoryItem,
    deletion: OrganizationDeletionSummary,
  ): AuditOperationRow {
    const { title } = sourceNames(row);
    const done = deletion.steps.filter(({ state }) => state === "completed").length;
    const left = deletion.steps
      .filter(({ state }) => state !== "completed")
      .map(({ step }) => t(($) => $.audit.deletion.steps[step]));
    const open = deletion.state !== "completed" && deletion.state !== "cancelled";
    const name = labels.operation(row.operation);
    return {
      ...base(
        row,
        deletion.state,
        title ? t(($) => $.audit.titled, { name, subject: title }) : name,
      ),
      note: note([
        deletionReason(deletion),
        open && !!left.length && t(($) => $.audit.deletion.left, { steps: left.join(", ") }),
        deletion.state === "cancelled" && t(($) => $.audit.cancelledNote),
        !!deletion.completed_at &&
          t(($) => $.audit.deletion.completedAt, { time: text.date(deletion.completed_at) }),
      ]),
      detail: nextAttempt(deletion.next_attempt_at),
      progress:
        open && deletion.steps.length ? progress(done, deletion.steps.length, true) : undefined,
    };
  }

  /** "Denetim kaydı (son 30 gün)" */
  function exportName(file: TrackingReportFile) {
    const name = reportFileName(file, t);
    if (file.report_kind !== "audit_log") return name;
    return file.interval
      ? t(($) => $.audit.exportDays, {
          name,
          count: text.dayCount(file.interval.starts_at, file.interval.ends_at),
        })
      : t(($) => $.audit.exportAll, { name });
  }

  function jobTitle(row: TrackingDirectoryItem) {
    if (row.report_file)
      return t(($) => $.audit.reportTitle, { name: exportName(row.report_file) });
    const name = importsLeads(row) ? t(($) => $.audit.leadImport) : labels.operation(row.operation);
    const file = row.file_name ?? row.import_source?.file_name;
    return file ? t(($) => $.audit.titled, { name, subject: file }) : name;
  }

  function importNote(row: TrackingDirectoryItem) {
    const result = row.import_result;
    if (!result) return undefined;
    const applied = result.applied_rows + result.replayed_rows;
    const count = { applied: formatCount(applied) };
    if (result.outcome === "partial")
      return t(($) => $.audit.importPartial, {
        ...count,
        left: formatCount(result.total_rows - applied),
      });
    if (result.outcome === "complete")
      return importsLeads(row)
        ? t(($) => $.audit.leadsApplied, count)
        : row.import_source?.mapping.kind === "students"
          ? t(($) => $.audit.membersApplied, count)
          : t(($) => $.audit.importApplied, count);
    return !row.safe_error_code && !row.failure_reason ? t(($) => $.audit.importNone) : undefined;
  }

  const isFileReady = (row: TrackingDirectoryItem) =>
    row.state === "succeeded" &&
    !!row.report_file?.expires_at &&
    !row.report_file.deleted_at &&
    Date.parse(row.report_file.expires_at) > Date.parse(now);

  function fileNote(row: TrackingDirectoryItem) {
    const expires = row.report_file?.expires_at;
    if (row.state !== "succeeded" || !expires) return undefined;
    if (!isFileReady(row)) return t(($) => $.audit.reportRemoved);
    if (!isDirectExport(row)) return t(($) => $.audit.reportReady);
    return isOwn(row)
      ? t(($) => $.audit.exportReady, { time: text.date(expires) })
      : t(($) => $.audit.exportReadyOther);
  }

  function jobAction(row: TrackingDirectoryItem): ReactNode {
    const own = isOwn(row);
    const canRetry = row.can_retry ?? own;
    const source = row.import_source?.rerun_available ? row.import_source : undefined;
    const retry = t(($) => $.audit.retry);
    if (source && canRetry && isImportRestart(row))
      return button(retry, () => onRerunImport(source));
    if (own && isImportRestart(row))
      return locked ? undefined : (
        <LinkButton variant="outline-subtle" size="sm" className="rounded-md" href={importHref}>
          {retry}
        </LinkButton>
      );
    if (canRetry && isRetryable(row))
      return button(retry, () =>
        isDirectExport(row)
          ? onRetryExport(row)
          : onRetryReport({ id: row.id, date: text.date(row.created_at) }),
      );
    // Dosyayı kaynak yalnız başlatana verir.
    if (own && isDirectExport(row) && isFileReady(row))
      return button(
        t(($) => $.audit.download),
        () => onDownload(row),
      );
    return undefined;
  }

  function jobRow(row: TrackingDirectoryItem): AuditOperationRow {
    const result = row.import_result;
    const partial = isPartialImport(row);
    const processed =
      partial && result ? result.applied_rows + result.replayed_rows : row.progress_count;
    const total = partial && result ? result.total_rows : row.total_count;
    const state = partial ? "partial" : row.state;
    const told = note([
      row.failure_reason === "timeout"
        ? result?.outcome === "not_applied"
          ? t(($) => $.audit.importTimeout)
          : t(($) => $.audit.timeout)
        : row.safe_error_code && `${labels.error(row.safe_error_code)}.`,
      // Dosyanın boyut sınırı dönem kısaltılarak aşılır.
      row.kind === "audit_export" &&
        row.state === "failed" &&
        row.safe_error_code === "PLAN_LIMIT_REACHED" &&
        t(($) => $.audit.exportShorten),
      row.state === "retry_wait" && t(($) => $.audit.autoRetryNote),
      importNote(row),
      fileNote(row),
    ]);
    return {
      ...base(row, state, jobTitle(row)),
      action: jobAction(row),
      note:
        told ||
        (state === "succeeded"
          ? row.operation === "import_rows_process_v1"
            ? t(($) => $.audit.importDone)
            : t(($) => $.audit.fileDone)
          : state === "failed"
            ? t(($) => $.audit.noFailureReason)
            : state === "cancelled"
              ? t(($) => $.audit.cancelledNote)
              : ""),
      detail: row.next_attempt_at
        ? [
            nextAttempt(row.next_attempt_at),
            !!row.attempts && !!row.max_attempts && ratio(row.attempts, row.max_attempts),
          ]
            .filter(Boolean)
            .join(" · ")
        : undefined,
      progress:
        (partial || row.state === "running" || (row.state === "retry_wait" && total === null)) &&
        processed !== null
          ? progress(processed, total, partial)
          : undefined,
    };
  }

  return operations.map((row) =>
    row.automation_run
      ? runRow(row, row.automation_run)
      : row.notification_dispatch
        ? dispatchRow(row, row.notification_dispatch)
        : row.account_deletion
          ? accountRow(row, row.account_deletion)
          : row.organization_deletion
            ? organizationRow(row, row.organization_deletion)
            : jobRow(row),
  );
}
