import type { TFunction } from "i18next";
import type { RunReason, useRunFacts } from "./audit-directory";
import { accountModule, automationModule, deviceName, type AuditEntry } from "./audit-log";
import { auditLabels } from "./audit-labels";
import type { AuditSubject } from "./audit-subject";
import { shortCode, type AuditText } from "./audit-text";

const instantPattern = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/;

export function runFailure(
  t: TFunction,
  kind: "send_reminder" | "create_followup" | undefined,
  count: number,
  reason: RunReason | undefined,
) {
  const failed = { count };
  const text =
    kind === "send_reminder"
      ? t(($) => $.audit.runs.notifyFailed, failed)
      : kind === "create_followup"
        ? t(($) => $.audit.runs.followupFailed, failed)
        : t(($) => $.audit.runs.unknownFailed, failed);
  return reason
    ? t(($) => $.audit.runs.because, { text, reason: t(($) => $.audit.runs.reasons[reason]) })
    : text;
}

/** Kaydın listede ve ayrıntıda görünen metinleri; kaynağın vermediği alan boş kalır. */
export function auditEntryText({
  t,
  text,
  subjects,
  facts,
  self,
}: {
  t: TFunction;
  text: AuditText;
  subjects: Map<string, AuditSubject>;
  facts: ReturnType<typeof useRunFacts>;
  self: string;
}) {
  const labels = auditLabels(t);
  return (entry: AuditEntry) => {
    const code = t(($) => $.audit.recordCode, { code: shortCode(entry.id) });
    if (entry.source === "session" || entry.source === "security") {
      const device = deviceName(
        entry.source === "session" ? entry.row.user_agent : entry.userAgent,
      );
      return {
        code,
        action:
          entry.source === "session"
            ? t(($) => $.audit.signIn)
            : t(($) => $.security.events[entry.row.action]),
        subject: t(($) => $.audit.subjects.accounts),
        actor: self,
        module: accountModule,
        device,
        details: entry.source === "session" && device ? [device] : [],
      };
    }
    if (entry.source === "run") {
      const { row } = entry;
      const kind = facts.kinds.get(row.automation_id);
      const reason = facts.reasons.get(row.run_id);
      const name = { name: row.automation_name, count: row.target_count };
      return {
        code,
        action:
          kind === "send_reminder"
            ? t(($) => $.audit.runs.notifyDone)
            : kind === "create_followup"
              ? t(($) => $.audit.runs.followupDone)
              : t(($) => $.audit.runs.unknownDone),
        subject:
          kind === "send_reminder"
            ? t(($) => $.audit.runs.recipients, name)
            : t(($) => $.audit.runs.people, name),
        actor: row.initiator_display_name ?? t(($) => $.audit.system),
        module: automationModule,
        device: row.initiator_kind === "automation" ? t(($) => $.audit.systemDevice) : undefined,
        details: [
          [
            kind === "send_reminder"
              ? t(($) => $.audit.runs.sent, { count: row.succeeded_count })
              : t(($) => $.audit.runs.completed, { count: row.succeeded_count }),
            ...(row.failed_count ? [runFailure(t, kind, row.failed_count, reason)] : []),
          ].join(" "),
        ],
      };
    }
    const { row } = entry;
    const subject = subjects.get(`${row.action}:${row.subject.id}`);
    const known = text.details(subject, row.action);
    const changes = row.diff?.changes ?? [];
    const show = (field: string, value: (typeof changes)[number]["new_value"]) =>
      value === null
        ? t(($) => $.audit.notProvided)
        : field === "state"
          ? labels.recordState(String(value))
          : typeof value === "string" && instantPattern.test(value)
            ? text.date(value)
            : String(value);
    return {
      code,
      action: changes.some(({ field, old_value }) => field === "starts_at" && old_value !== null)
        ? t(($) => $.audit.sessionMoved)
        : entry.result === "denied"
          ? t(($) => $.audit.attempted, { name: labels.operation(row.action) })
          : labels.done(row.action),
      subject: subject
        ? text.subject(subject, row.action)
        : labels.subject(row.subject.type, row.subject_title),
      actor: labels.actor(row.actor_display),
      module: row.module ?? undefined,
      device: row.actor_display === "System" ? t(($) => $.audit.systemDevice) : undefined,
      details: [
        ...changes.flatMap(({ field, old_value, new_value }) =>
          // Satır sürümü depolama sayacıdır; ilk durum, bilinen bir ayrıntıya bir şey eklemez.
          field === "version" || (known.length && old_value === null)
            ? []
            : [
                `${labels.field(field)}: ${
                  old_value === null
                    ? show(field, new_value)
                    : `${show(field, old_value)} → ${show(field, new_value)}`
                }`,
              ],
        ),
        ...known,
        ...(row.reason ? [t(($) => $.audit.reasonLine, { reason: row.reason })] : []),
      ],
    };
  };
}
export type AuditEntryText = ReturnType<ReturnType<typeof auditEntryText>>;
