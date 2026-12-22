import type { TFunction } from "i18next";
import type { RunReason, useRunFacts } from "./audit-directory";
import type { AuditView, SessionLocation } from "@ftksaas/api-contracts";
import {
  accountModule,
  automationModule,
  deviceName,
  placeName,
  type AuditEntry,
} from "./audit-log";
import { auditLabels } from "./audit-labels";
import { requestText } from "./audit-request";
import { sourceNames, type AuditSubject } from "./audit-subject";
import { shortCode, type AuditText } from "./audit-text";

const instantPattern = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
type Change = NonNullable<AuditView["diff"]>["changes"][number];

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

/** İşlemin eski ve yeni değerleri. Her satır bir değişikliktir; kaynağın vermediği değer yazılmaz. */
function changeLines(t: TFunction, text: AuditText, changes: Change[]) {
  const labels = auditLabels(t);
  const find = (field: string) => changes.find((change) => change.field === field);
  const show = (field: string, value: Change["new_value"]) => {
    if (value === null) return t(($) => $.audit.notProvided);
    if (field === "state") return labels.recordState(String(value));
    if (typeof value === "string" && instantPattern.test(value)) return text.date(value);
    if (typeof value === "string" && datePattern.test(value)) return text.calendarDay(value);
    return typeof value === "number" ? value.toLocaleString("tr-TR") : String(value);
  };
  const moved = (field: string) => {
    const change = find(field);
    return change?.old_value != null && change.old_value !== change.new_value
      ? { from: show(field, change.old_value), to: show(field, change.new_value) }
      : undefined;
  };
  const lines: string[] = [];
  const results = changes.filter(({ field }) => field === "attendance_result");
  for (const { old_value, new_value, label } of results) {
    const change = t(($) => $.audit.changed, {
      from: labels.attendance(String(old_value)),
      to: labels.attendance(String(new_value)),
    });
    // Tek üyede ad kaydın konusunda yazar.
    lines.push(
      results.length > 1 && label
        ? t(($) => $.audit.titled, { name: label, subject: change })
        : change,
    );
  }
  const remaining = moved("remaining");
  const credit = find("credit_change")?.new_value;
  if (remaining) lines.push(t(($) => $.audit.remaining, remaining));
  else if (typeof credit === "number")
    lines.push(
      t(($) => $.audit.creditChange, {
        value: credit.toLocaleString("tr-TR", { signDisplay: "always" }),
      }),
    );
  const start = find("freeze_start_date")?.new_value;
  const end = find("freeze_end_date")?.new_value;
  if (start != null && end != null)
    lines.push(
      t(($) => $.audit.freezeDates, {
        from: show("freeze_start_date", start),
        to: show("freeze_end_date", end),
      }),
    );
  for (const field of ["end_date", "freeze_end_date", "ends_at"] as const) {
    const change = moved(field);
    // Başlangıcı taşınan seansın bitişi de taşınır; başlangıç kaydın konusunda yazar.
    if (change && !(field === "ends_at" && moved("starts_at")))
      lines.push(t(($) => $.audit.endMoved, change));
  }
  const price = find("price_minor");
  const currency = find("currency");
  if (typeof price?.new_value === "string" && typeof currency?.new_value === "string") {
    const to = text.amount(price.new_value, currency.new_value);
    if (typeof price.old_value !== "string" || typeof currency.old_value !== "string")
      lines.push(t(($) => $.audit.price, { value: to }));
    else {
      const from = text.amount(price.old_value, currency.old_value);
      lines.push(
        from === to
          ? t(($) => $.audit.priceKept, { value: to })
          : t(($) => $.audit.priceChanged, { from, to }),
      );
    }
  }
  return lines;
}

const describedFields = new Set([
  "attendance_result",
  "credit_change",
  "remaining",
  "freeze_start_date",
  "freeze_end_date",
  "freeze_days",
  "starts_at",
  "ends_at",
  "end_date",
  "price_minor",
  "currency",
  // Satır sürümü depolama sayacıdır.
  "version",
]);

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
  /** Cihaz ile oturumun yaklaşık yeri; ikisi de bilinmiyorsa boş kalır. */
  const origin = (userAgent: string | null, location: SessionLocation | null | undefined) => {
    const place = placeName(location);
    return (
      [deviceName(userAgent), place && t(($) => $.audit.approximatePlace, { place })]
        .filter(Boolean)
        .join(" · ") || undefined
    );
  };
  const abroad = (location: SessionLocation | null | undefined) =>
    location?.country_changed ? [t(($) => $.audit.countryChanged)] : [];
  return (entry: AuditEntry) => {
    const code = t(($) => $.audit.recordCode, { code: shortCode(entry.id) });
    if (entry.source === "session" || entry.source === "security") {
      const session = entry.source === "session" ? entry.row : entry.session;
      const device = origin(session?.user_agent ?? null, session?.location);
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
        details: [
          ...(entry.source === "session" && device ? [device] : []),
          ...abroad(session?.location),
        ],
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
    const attempt = row.result !== undefined && row.result !== "recorded";
    const subject = subjects.get(`${row.action}:${row.subject.id}`);
    const request = requestText(row.request_fields ?? [], labels, text);
    const changes = row.diff?.changes ?? [];
    const find = (field: string) => changes.find((change) => change.field === field);
    const known = [
      ...changeLines(t, text, changes),
      ...request.lines,
      ...text.details(subject, row.action),
    ];
    const start = find("starts_at");
    const moved =
      typeof start?.old_value === "string" &&
      typeof start.new_value === "string" &&
      start.old_value !== start.new_value
        ? { from: start.old_value, to: start.new_value }
        : undefined;
    const { title } = sourceNames(row);
    const days = find("freeze_days")?.new_value;
    const members = changes.filter(({ field }) => field === "attendance_result");
    const member = members.length === 1 ? members[0]?.label : row.subject_person_display;
    function name() {
      if (row.settings_sections?.length)
        return [...new Set(row.settings_sections.map(labels.settingsSection))]
          .sort((left, right) => left.localeCompare(right, "tr"))
          .join(", ");
      if (moved && title) return text.join(title, text.range(moved.from, moved.to));
      if (subject) {
        const shown = text.subject(subject, row.action);
        return subject.kind === "session" && !subject.person ? text.join(shown, member) : shown;
      }
      if (member && typeof days === "number")
        return text.join(
          member,
          t(($) => $.audit.days, { count: days }),
        );
      // Kaynak, ayrı başlığı olmayan konuda başlık yerine kişinin adını verir.
      if (member && title && title !== member)
        return row.subject.type === "attendance_closures"
          ? text.join(title, member)
          : text.join(member, title);
      return labels.subject(row.subject.type, title);
    }
    const shown = row.subject_deleted
      ? t(($) => $.audit.deletedSubject, { subject: name() })
      : name();
    const reason = row.reason && t(($) => $.audit.reasonLine, { reason: row.reason });
    const other = changes.flatMap(({ field, old_value, new_value }) =>
      // İlk durum, bilinen bir ayrıntıya bir şey eklemez.
      describedFields.has(field) || (known.length && old_value === null)
        ? []
        : [
            `${labels.field(field)}: ${
              old_value === null
                ? showState(labels, field, new_value)
                : t(($) => $.audit.changed, {
                    from: showState(labels, field, old_value),
                    to: showState(labels, field, new_value),
                  })
            }`,
          ],
    );
    const lines = [...other, ...known];
    return {
      code,
      action: attempt
        ? t(($) => $.audit.attempted, { name: labels.operation(row.action) })
        : moved
          ? t(($) => $.audit.sessionMoved)
          : labels.done(row.action),
      subject: subject?.kind === "money" ? shown : text.join(shown, request.amount),
      actor: labels.actor(row.actor_display, row.actor_state),
      module: row.module ?? undefined,
      device: row.actor_session
        ? origin(row.actor_session.device, row.actor_session.location)
        : row.actor_state === "system" || row.actor_display === "System"
          ? t(($) => $.audit.systemDevice)
          : undefined,
      details: [
        ...(row.failure_reason
          ? [t(($) => $.audit.fileFailures[row.failure_reason!])]
          : row.error_code
            ? [labels.error(row.error_code)]
            : []),
        // Tek satırlık değişiklik gerekçesiyle birlikte okunur.
        ...(lines.length === 1 && reason
          ? [t(($) => $.audit.joined, { first: lines[0], second: reason })]
          : [...lines, ...(reason ? [reason] : [])]),
        ...abroad(row.actor_session?.location),
      ],
    };
  };
}

function showState(
  labels: ReturnType<typeof auditLabels>,
  field: string,
  value: Change["new_value"],
) {
  if (field === "state") return labels.recordState(String(value));
  return typeof value === "number" ? value.toLocaleString("tr-TR") : String(value);
}
export type AuditEntryText = ReturnType<ReturnType<typeof auditEntryText>>;
