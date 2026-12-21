import type { TFunction } from "i18next";
import { formatMinorAmount } from "../../lib/money";
import { actionKey } from "./audit-labels";
import type { AuditSubject } from "./audit-subject";

/** UUIDv7'nin son hanesi rastgeledir; kısa kod kayıtları gözle eşleştirmek içindir. */
export const shortCode = (id: string) => id.replaceAll("-", "").slice(-4).toUpperCase();

export function auditText(t: TFunction, timeZone: string | undefined, now: string) {
  const format = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("tr-TR", { timeZone, ...options }).format(new Date(value));
  const same = (value: string, options: Intl.DateTimeFormatOptions) =>
    format(value, options) === format(now, options);
  const year = (value: string) =>
    same(value, { year: "numeric" }) ? {} : ({ year: "numeric" } as const);
  const day = (value: string) => format(value, { day: "numeric", month: "short", ...year(value) });
  const time = (value: string) => format(value, { hour: "2-digit", minute: "2-digit" });
  const date = (value: string) => `${day(value)} ${time(value)}`;
  const join = (first: string, second?: string | null) =>
    second ? t(($) => $.audit.joined, { first, second }) : first;
  const money = (subject: Extract<AuditSubject, { kind: "money" }>) =>
    formatMinorAmount(subject.amount.replace(/^-/, ""), subject.currency, {
      trimZeroFraction: true,
    });
  return {
    date,
    /** Bugünse yalnız saat. */
    near: (value: string) =>
      same(value, { year: "numeric", month: "numeric", day: "numeric" })
        ? time(value)
        : date(value),
    subject(subject: AuditSubject, operation: string) {
      if (subject.kind === "name")
        return subject.version === undefined
          ? subject.name
          : t(($) => $.audit.versioned, { name: subject.name, version: subject.version });
      if (subject.kind === "role") {
        const role = t(($) => $.workspace.roles[subject.role]);
        return subject.name ? join(subject.name, role) : role;
      }
      if (subject.kind === "money") {
        const name = subject.name ?? subject.product;
        return name ? join(name, money(subject)) : money(subject);
      }
      const title = subject.title ?? t(($) => $.audit.subjects.sessions);
      return actionKey(operation).startsWith("session_")
        ? join(title, date(subject.startsAt))
        : join(
            t(($) => $.audit.sessionOn, { title, date: day(subject.startsAt) }),
            subject.person,
          );
    },
    /** İşlem başlığında hakediş ödemesi yalnız kişiyle anılır. */
    title(subject: AuditSubject, operation: string) {
      return subject.kind === "money" &&
        subject.name &&
        actionKey(operation).startsWith("instructor_payment_")
        ? subject.name
        : this.subject(subject, operation);
    },
    details(subject: AuditSubject | undefined, operation: string) {
      if (subject?.kind === "money" && subject.method) {
        const { method } = subject;
        return [t(($) => $.audit.method, { name: t(($) => $.audit.methods[method]) })];
      }
      if (subject?.kind === "role" && actionKey(operation) === "role_assign")
        return [
          t(($) => $.audit.roleAssigned, { role: t(($) => $.workspace.roles[subject.role]) }),
        ];
      return [];
    },
  };
}
export type AuditText = ReturnType<typeof auditText>;
