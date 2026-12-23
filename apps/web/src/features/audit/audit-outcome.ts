import type { TFunction } from "i18next";
import type { AuditView, TrackingDirectoryItem } from "@ftksaas/api-contracts";
import { actionKey, auditLabels, own, type Labels } from "./audit-labels";
import type { AuditText } from "./audit-text";

type Diff = AuditView["diff"];
type Effects = AuditView["effects"];

/** Programın haftalık saati ile geçerli olduğu günler. */
export type ProgramSchedule = {
  weekdays: number[];
  /** "14:30" */
  start: string;
  from?: string;
  /** Kaynaktaki bitiş dahil değildir; burada son geçerli gün yazar. */
  to?: string;
  minutes?: number;
};

/** Programın bitiş günü kaynakta dahil değildir; ekranda son geçerli gün yazar. */
export const dayBefore = (value: string) =>
  new Date(Date.parse(`${value}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function programSchedule(source: {
  weekdays: number[];
  local_start: string;
  starts_on?: string;
  ends_on?: string;
  duration_minutes?: number;
}): ProgramSchedule {
  return {
    weekdays: source.weekdays,
    start: source.local_start.slice(0, 5),
    from: source.starts_on,
    to: source.ends_on && dayBefore(source.ends_on),
    minutes: source.duration_minutes,
  };
}

/** Satırın kendi değişikliklerindeki program saati. */
export function sourceSchedule(diff: Diff | undefined): ProgramSchedule | undefined {
  const value = (name: string) => diff?.changes.find(({ field }) => field === name)?.new_value;
  const weekdays = value("weekdays");
  const start = value("local_start");
  if (typeof weekdays !== "string" || typeof start !== "string") return undefined;
  const text = (name: string) => {
    const found = value(name);
    return typeof found === "string" ? found : undefined;
  };
  const minutes = value("duration_minutes");
  return programSchedule({
    weekdays: weekdays.split(",").map(Number),
    local_start: start,
    starts_on: text("starts_on"),
    ends_on: text("ends_on"),
    duration_minutes: typeof minutes === "number" ? minutes : undefined,
  });
}

/** Sonuç cümlesinin veya başlığın zaten söylediği alanlar. */
const told: Labels<readonly string[]> = {
  program: ["weekdays", "local_start", "starts_on", "ends_on", "duration_minutes"],
};
export function untoldChanges(operation: string, diff: Diff | undefined, scheduled: boolean): Diff {
  if (!diff) return null;
  const skipped = scheduled ? (own(told, actionKey(operation)) ?? []) : [];
  return {
    ...diff,
    changes: diff.changes.filter(({ field }) => field !== "state" && !skipped.includes(field)),
  };
}

/** Paket yayını yalnız taslağı kaydettiyse satışa açılan bir sürüm yoktur. */
export const isDraft = (row: Pick<TrackingDirectoryItem, "subject" | "diff">) =>
  row.subject?.type === "product_drafts" ||
  !!row.diff?.changes.some(
    ({ field, new_value }) => field === "publication" && new_value === "draft",
  );

/** Tek seansın kendi işlemi, sonuç cümlesinde yeterince anlatılır. */
const ownEffect: Labels<string> = {
  session_cancel: "sessions_cancelled",
  session_change: "sessions_changed",
};

/** İşlemin sonucunu veya önizlemenin etkisini hedefin cümle düzeniyle yazar. */
export function auditOutcome(t: TFunction, text: AuditText) {
  const labels = auditLabels(t);
  const list = { returnObjects: true } as const;
  const doneEffects: Labels<string> = t(($) => $.audit.effectsDone, list);
  const plannedEffects: Labels<string> = t(($) => $.audit.effectsPlanned, list);
  const outcomes: Labels<string> = t(($) => $.audit.outcomes, list);

  function phrases(names: Labels<string>, operation: string, effects: Effects) {
    const parts = Object.entries<number | null | undefined>({ ...effects }).flatMap(
      ([key, count]) => {
        const name = own(names, key);
        if (!name || !count) return [];
        if (count === 1 && own(ownEffect, actionKey(operation)) === key) return [];
        return [
          {
            key,
            text: t(($) => $.audit.effectCount, { value: count.toLocaleString("tr-TR"), name }),
          },
        ];
      },
    );
    return {
      notified: parts.find(({ key }) => key === "members_notified")?.text,
      others: parts.filter(({ key }) => key !== "members_notified").map((part) => part.text),
    };
  }
  const sentence = (parts: string[]) => (parts.length ? `${parts.join(", ")}.` : "");

  return {
    /** "Seans taşındı, 12 üyeye bildirim gitti." */
    done(operation: string, effects: Effects, moved = false) {
      const { notified, others } = phrases(doneEffects, operation, effects);
      const result = moved
        ? t(($) => $.audit.sessionMoved)
        : (own(outcomes, actionKey(operation)) ?? labels.done(operation));
      return [sentence([result, ...(notified ? [notified] : [])]), sentence(others)]
        .filter(Boolean)
        .join(" ");
    },
    /** "12 üyeye bildirim gider, çakışma yok." Engeller ayrıca adıyla yazılır. */
    planned(row: Pick<TrackingDirectoryItem, "operation" | "blockers">, effects: Effects) {
      const { notified, others } = phrases(plannedEffects, row.operation, effects);
      const clear =
        row.blockers?.count === 0 &&
        (/^(?:session|program)_/.test(row.operation)
          ? t(($) => $.audit.noConflict)
          : t(($) => $.audit.noBlocker));
      const parts = [...others, ...(notified ? [notified] : []), ...(clear ? [clear] : [])];
      const [first] = parts;
      return first
        ? sentence([first.charAt(0).toLocaleUpperCase("tr") + first.slice(1), ...parts.slice(1)])
        : t(($) => $.audit.awaitingApproval);
    },
    /** "Pzt ve Çar 14:30" */
    weekly({ weekdays, start }: ProgramSchedule) {
      const day = new Intl.DateTimeFormat("tr-TR", { weekday: "short", timeZone: "UTC" });
      // 1 Ocak 2024 pazartesidir; kaynak haftayı 1 ile pazartesiden başlatır.
      const names = weekdays.map((value) => day.format(Date.UTC(2024, 0, value)));
      return `${new Intl.ListFormat("tr-TR", { type: "conjunction" }).format(names)} ${start}`;
    },
    /** "17 Ara ile 9 Şub 2027 arası, 60 dakika" */
    span({ from, to, minutes }: ProgramSchedule) {
      return [
        from &&
          to &&
          t(($) => $.audit.programSpan, { from: text.calendarDay(from), to: text.calendarDay(to) }),
        minutes && t(($) => $.audit.programMinutes, { value: minutes.toLocaleString("tr-TR") }),
      ]
        .filter(Boolean)
        .join(", ");
    },
  };
}
