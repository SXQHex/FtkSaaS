import { useEffect, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { ReportFilters, ReportKind } from "@ftksaas/api-contracts";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { EventCommandNotice } from "../events/event-command-notice";
import { ReportExportSheet, type ExportReportKind } from "./report-sheets";
import {
  reportsCommon,
  writeReportJob,
  reportJobReceipt,
  readReportJob,
  type ReportJobIntent,
} from "./reports-command";
export function ReportExportEditor({
  scope,
  review: initialReview,
  starter,
  basicSales,
  canReadDebtors,
  onClose,
  onLockChange,
  onAccessLost,
  onSaved,
}: {
  scope: ClientScope;
  starter: boolean;
  basicSales: boolean;
  canReadDebtors: boolean;
  review:
    | { filters: ReportFilters; period: string; days: number; kind: ExportReportKind }
    | { retry: { id: string; date: string } };
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [review] = useState(initialReview);
  const retry = "retry" in review ? review.retry : undefined;
  const [kind, setKind] = useState<ExportReportKind | "">("kind" in review ? review.kind : "");
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState(false);
  const command = useMemberCommand({
    write: writeReportJob,
    readReceipt: reportJobReceipt,
    readResult: readReportJob,
    onAccessLost,
    onRefresh: async () => onSaved(),
  });
  useEffect(() => {
    onLockChange(command.locked);
    return () => onLockChange(false);
  }, [command.locked, onLockChange]);
  useCompletion(command.state === "saved" ? t(($) => $.reports.exportStarted) : undefined, onClose);
  const names: Partial<Record<ExportReportKind, ReportKind>> = {
    summary: "sales",
    collections: "collections_debts",
    debtors: canReadDebtors ? "collections_debts" : undefined,
    earnings: starter ? undefined : "instructor_balances",
    crm: "crm_conversion",
  };
  function start() {
    const report = kind ? names[kind] : undefined;
    if (!reviewed || command.locked || command.state === "saved") return;
    const base = { ...reportsCommon(scope), operation_key: uuidv7() };
    if ("retry" in review) {
      void command.start({
        scope: { ...scope },
        operation: "report_export_start_v1",
        request: { ...base, retry_job_id: review.retry.id },
      });
      return;
    }
    if (!report) {
      setError(true);
      return;
    }
    const intent: ReportJobIntent = {
      scope: { ...scope },
      operation: "report_export_start_v1",
      request: {
        ...base,
        report,
        filters: {
          ...structuredClone(review.filters),
          ...(kind === "debtors"
            ? { detail: "debtors" as const }
            : kind === "summary" && !basicSales
              ? { detail: "sales_occupancy" as const }
              : {}),
        },
        format: "csv",
        ...((report === "sales" && basicSales) || report === "instructor_balances"
          ? {
              columns: [
                "group_key",
                "display_name",
                "product_name",
                "period_start",
                "currency",
                "count",
                "amount_minor",
              ] as const,
            }
          : {}),
      },
    };
    void command.start(intent);
  }
  return (
    <ReportExportSheet
      kind={kind}
      onKind={(value) => {
        if (!command.locked) {
          command.reset();
          setKind(value);
          setReviewed(false);
          setError(false);
        }
      }}
      period={"period" in review ? review.period : review.retry.date}
      retry={Boolean(retry)}
      days={"days" in review ? review.days : undefined}
      fileDescription={t(($) =>
        kind === "debtors" ? $.reports.debtorFileHint : $.reports.exportFileHint,
      )}
      preparation={t(($) => $.reports.exportAsync)}
      reviewed={reviewed}
      onReviewed={setReviewed}
      onStart={start}
      onClose={onClose}
      locked={command.locked}
      pending={command.busy}
      canStart={
        Boolean(retry || (kind && names[kind])) &&
        reviewed &&
        !command.unavailable &&
        command.state !== "saved"
      }
      basicSales={basicSales}
      unsupported={(["debtors", "earnings"] as const).filter((key) => !names[key])}
      error={error ? t(($) => $.reports.chooseExport) : undefined}
      notice={
        <>
          {retry && <p className="text-sm">{t(($) => $.reports.exportRetryScope)}</p>}
          <EventCommandNotice command={command} onReload={() => command.reset()} />
        </>
      }
    />
  );
}
