import type { TFunction } from "i18next";
import type { AuditView, AutomationRunSummary, SessionLocation } from "@ftksaas/api-contracts";
import { runReasons } from "./audit-directory";
import { dispatchText } from "./audit-dispatch";
import {
  automationModule,
  deviceName,
  placeName,
  securityModule,
  type AuditEntry,
} from "./audit-log";
import {
  auditChangeText,
  isMoved,
  isStated,
  plainFields,
  type FieldChange,
} from "./audit-change-text";
import { actionKey, auditLabels } from "./audit-labels";
import { requestText } from "./audit-request";
import { isMethod, sourceNames, type AuditSubject } from "./audit-subject";
import { shortCode, type AuditText } from "./audit-text";

export function runFailure(t: TFunction, run: AutomationRunSummary) {
  const failed = { count: run.failed_count };
  const text =
    run.action_kind === "send_reminder"
      ? t(($) => $.audit.runs.notifyFailed, failed)
      : run.action_kind === "create_followup"
        ? t(($) => $.audit.runs.followupFailed, failed)
        : t(($) => $.audit.runs.unknownFailed, failed);
  const reasons = runReasons(run);
  return reasons.length
    ? t(($) => $.audit.runs.because, {
        text,
        reason: reasons.map((reason) => t(($) => $.audit.runs.reasons[reason])).join(", "),
      })
    : text;
}

/** Başlatıldığında kayda giren, sonucu dosyası olan işler. */
const exportActions = [
  "report_export_start_v1",
  "audit_center_export_v1",
  "organization_export_start_v1",
  "report_build_v1",
];

/** İçe aktarmanın son sayıları; aktarılan ve atlanan sıfır olsa da yazılır. */
function importCounts(t: TFunction, effects: AuditView["effects"]) {
  if (!effects) return [];
  const { rows_applied, rows_skipped, rows_failed } = effects;
  const parts = [
    typeof rows_applied === "number" && t(($) => $.audit.rowsApplied, { count: rows_applied }),
    typeof rows_skipped === "number" && t(($) => $.audit.rowsSkipped, { count: rows_skipped }),
    !!rows_failed && t(($) => $.audit.rowsFailed, { count: rows_failed }),
  ].filter((part) => typeof part === "string");
  return parts.length ? [parts.join(", ")] : [];
}

/** Aynı sonucu alan üyeler, sayıları çoksa tek satırda toplanır. */
const maxResultLines = 3;

/** Kendi cümlesi olan değişiklikler. Yazılan alanlar `written` içindedir, diğerleri genel satırla yazılır. */
function changeSentences(t: TFunction, text: AuditText, changes: FieldChange[], action: string) {
  const labels = auditLabels(t);
  const written = new Set<string>();
  const lines: string[] = [];
  const find = (field: string) => changes.find((change) => change.field === field);
  const results = changes.filter(({ field }) => field === "attendance_result");
  const outcome = ({ old_value, new_value }: FieldChange) => {
    const to = new_value === null ? t(($) => $.audit.none) : labels.attendance(String(new_value));
    return old_value === null || old_value === new_value
      ? to
      : t(($) => $.audit.changed, { from: labels.attendance(String(old_value)), to });
  };
  if (results.length > maxResultLines) {
    const groups = Map.groupBy(results, outcome);
    for (const [name, members] of groups)
      lines.push(
        t(($) => $.audit.fieldValue, {
          label: name,
          value: members.flatMap(({ label }) => label ?? []).join(", ") || members.length,
        }),
      );
  } else
    for (const change of results)
      // Tek üyede ad kaydın konusunda yazar.
      lines.push(
        results.length > 1 && change.label
          ? t(($) => $.audit.titled, { name: change.label, subject: outcome(change) })
          : outcome(change),
      );
  if (results.length) written.add("attendance_result");
  const remaining = find("remaining");
  const credit = find("credit_change")?.new_value;
  if (remaining && isMoved(remaining)) {
    lines.push(
      t(($) => $.audit.remaining, {
        from: Number(remaining.old_value).toLocaleString("tr-TR"),
        to: Number(remaining.new_value).toLocaleString("tr-TR"),
      }),
    );
    written.add("remaining").add("credit_change");
  } else if (typeof credit === "number") {
    lines.push(
      t(($) => $.audit.creditChange, {
        value: credit.toLocaleString("tr-TR", { signDisplay: "always" }),
      }),
    );
    written.add("credit_change");
  }
  const start = find("freeze_start_date");
  const end = find("freeze_end_date");
  if (
    start &&
    end &&
    isStated(start) &&
    isStated(end) &&
    typeof start.new_value === "string" &&
    typeof end.new_value === "string"
  ) {
    lines.push(
      t(($) => $.audit.freezeDates, {
        from: text.calendarDay(start.new_value),
        to: text.calendarDay(end.new_value),
      }),
    );
    written.add("freeze_start_date").add("freeze_end_date");
  }
  const shownName = find("display_name");
  if (
    actionKey(action) === "account_profile_update" &&
    typeof shownName?.old_value === "string" &&
    typeof shownName.new_value === "string"
  ) {
    lines.push(t(($) => $.audit.changed, { from: shownName.old_value, to: shownName.new_value }));
    // Görünen ad, ad ile soyadı zaten taşır.
    written.add("display_name").add("given_name").add("family_name");
  }
  // Silmenin durumu işlemin adında yazar.
  written.add("deletion_state");
  // Bağlantının açıldığı veya kapandığı işlemin adında yazar.
  if (actionKey(action).startsWith("calendar_link_")) written.add("state");
  const price = find("price_minor");
  const currency = find("currency");
  if (
    actionKey(action) === "product_publish" &&
    typeof price?.new_value === "string" &&
    typeof currency?.new_value === "string"
  ) {
    written.add("price_minor");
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
  return { lines, written };
}

/** Kaydın listede ve ayrıntıda görünen metinleri; kaynağın vermediği alan boş kalır. */
export function auditEntryText({
  t,
  text,
  subjects,
}: {
  t: TFunction;
  text: AuditText;
  subjects: Map<string, AuditSubject>;
}) {
  const labels = auditLabels(t);
  const changeText = auditChangeText(t, text);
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
    if (entry.source === "run") {
      const { row } = entry;
      const kind = row.action_kind;
      const name = { name: row.automation_name, count: row.target_count };
      // Süren çalışmanın sayıları ara durumdur; ilerleme İşlemler'de izlenir.
      const running = row.state === "in_progress";
      const started = running || row.state === "cancelled";
      return {
        code,
        action:
          kind === "send_reminder"
            ? t(($) => (started ? $.audit.runs.notifyStarted : $.audit.runs.notifyDone))
            : kind === "create_followup"
              ? t(($) => (started ? $.audit.runs.followupStarted : $.audit.runs.followupDone))
              : t(($) => (started ? $.audit.runs.unknownStarted : $.audit.runs.unknownDone)),
        subject:
          kind === "send_reminder"
            ? t(($) => $.audit.runs.recipients, name)
            : t(($) => $.audit.runs.people, name),
        actor: row.initiator_display_name ?? t(($) => $.audit.system),
        module: automationModule,
        device: row.initiator_kind === "automation" ? t(($) => $.audit.systemDevice) : undefined,
        reason: undefined,
        details: running
          ? []
          : [
              [
                ...(row.state === "cancelled" ? [t(($) => $.audit.runs.cancelled)] : []),
                kind === "send_reminder"
                  ? t(($) => $.audit.runs.sent, { count: row.succeeded_count })
                  : t(($) => $.audit.runs.completed, { count: row.succeeded_count }),
                ...(row.failed_count ? [runFailure(t, row)] : []),
              ].join(" "),
            ],
      };
    }
    const { row } = entry;
    if (row.module === securityModule) {
      const device = origin(row.actor_session?.device ?? null, row.actor_session?.location);
      const closed = row.action === "other_sessions_revoked" && row.affected_session_count;
      return {
        code,
        action: labels.done(row.action),
        subject: t(($) => $.audit.subjects.accounts),
        actor: labels.actor(row.actor_display, row.actor_state),
        module: securityModule,
        device,
        reason: undefined,
        details: [
          ...(row.action === "signed_in" && device ? [device] : []),
          ...(closed ? [t(($) => $.audit.sessionsClosed, { count: closed })] : []),
          ...abroad(row.actor_session?.location),
        ],
      };
    }
    const attempt = row.result !== undefined && row.result !== "recorded";
    const subject = subjects.get(`${row.action}:${row.subject.id}`);
    const request = requestText(row.request_fields ?? [], labels, text);
    const changes = row.diff?.changes ?? [];
    const find = (field: string) => changes.find((change) => change.field === field);
    const start = find("starts_at");
    // Etkinlik ve kapalı saat de başlangıç taşır; konusunda saat yazan yalnız seanstır.
    const moved =
      row.subject.type === "sessions" &&
      typeof start?.old_value === "string" &&
      typeof start.new_value === "string" &&
      start.old_value !== start.new_value
        ? { from: start.old_value, to: start.new_value }
        : undefined;
    const { title } = sourceNames(row);
    const days = find("freeze_days")?.new_value;
    const members = changes.filter(({ field }) => field === "attendance_result");
    const member =
      (members.length === 1 ? members[0]?.label : undefined) ?? row.subject_person_display;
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
    const amount = row.amount && text.amount(row.amount.amount_minor, row.amount.currency);
    const heading =
      subject?.kind === "money" ? shown : text.join(shown, request.amount ?? amount ?? undefined);
    const sentences = changeSentences(t, text, changes, row.action);
    const method = isMethod(row.amount?.method) ? row.amount.method : undefined;
    /** Konuda veya kendi cümlesinde yazan bilgi ikinci kez yazılmaz. */
    const repeated = (change: FieldChange) => {
      const { field, new_value } = change;
      if (sentences.written.has(field)) return true;
      // Satır sürümü depolama sayacıdır; para birimi tutarın içinde yazar.
      if (field === "version" || field === "currency" || field === "value.currency") return true;
      if (field === "freeze_days") return typeof days === "number" && !!member;
      if (field === "starts_at" || field === "ends_at")
        return moved ? !!title : subject?.kind === "session" && isStated(change);
      if (field === "capacity_maximum") {
        const capacity = find("capacity");
        return capacity?.new_value === new_value && capacity.old_value === change.old_value;
      }
      if (!isStated(change)) return false;
      if (field === "payment_method") return !!method;
      if (field === "role") return subject?.kind === "role";
      return typeof new_value === "string" && plainFields.has(field) && heading.includes(new_value);
    };
    const left = changes.filter((change) => !repeated(change));
    const known = [
      ...sentences.lines,
      ...request.lines,
      ...(subject?.kind !== "money" && method
        ? [t(($) => $.audit.method, { name: t(($) => $.audit.methods[method]) })]
        : text.details(subject, row.action)),
    ];
    // İlk durum, bilinen bir ayrıntıya bir şey eklemez.
    const news = left.filter(({ field, old_value }) => field !== "state" || old_value !== null);
    const other = changeText.lines(known.length || news.length ? news : left, changes, row.amount);
    const imported = row.action === "import_apply_v1" && !!row.job_result;
    const sent = row.notification_dispatch && dispatchText(t, row.notification_dispatch);
    const lines = [
      ...other,
      ...known,
      ...(imported ? importCounts(t, row.effects) : changeText.effects(row.effects)),
      ...(sent
        ? [!row.effects?.members_notified && sent.notified, sent.emails, sent.failed].filter(
            (line) => typeof line === "string",
          )
        : []),
      ...(exportActions.includes(row.action) && row.job_result === "failed"
        ? [t(($) => $.audit.exportFileFailed)]
        : []),
      ...(row.contains_personal_data ? [t(($) => $.audit.personalData)] : []),
    ];
    return {
      code,
      action: attempt
        ? t(($) => $.audit.attempted, { name: labels.operation(row.action) })
        : moved
          ? t(($) => $.audit.sessionMoved)
          : imported
            ? t(($) =>
                row.job_result === "not_applied"
                  ? $.audit.membersNotImported
                  : $.audit.membersImported,
              )
            : // Silme, talebiyle ve bitişiyle iki ayrı kayıttır.
              find("deletion_state")?.new_value === "completed"
              ? t(($) => $.audit.deletion.done)
              : labels.done(row.action),
      subject: heading,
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
        ...lines,
        ...abroad(row.actor_session?.location),
      ],
      reason: row.reason ?? undefined,
    };
  };
}

export type AuditEntryText = ReturnType<ReturnType<typeof auditEntryText>>;
