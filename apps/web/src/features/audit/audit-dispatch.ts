import type { TFunction } from "i18next";
import type { NotificationDispatchSummary } from "@ftksaas/api-contracts";

/** Adı tek tek yazılan en çok kişi; kalanlar sayıyla söylenir. */
const namedRecipients = 3;

/** Seans veya etkinlik bildiriminin kime ulaştığı; İşlemler satırı ile kaydın yan sayfası aynı cümleleri kullanır. */
export function dispatchText(t: TFunction, dispatch: NotificationDispatchSummary) {
  const {
    email_delivered_count: delivered,
    email_pending_count: pending,
    email_off_count: off,
    email_unavailable_count: unavailable,
    email_failed_count: failed,
    failed_recipients: people,
  } = dispatch;
  const emails = [
    !!delivered && t(($) => $.audit.dispatch.delivered, { count: delivered }),
    !!pending && t(($) => $.audit.dispatch.pending, { count: pending }),
    !!off && t(($) => $.audit.dispatch.off, { count: off }),
    !!unavailable && t(($) => $.audit.dispatch.unavailable, { count: unavailable }),
  ].filter((part) => typeof part === "string");
  const named = people.slice(0, namedRecipients).map(({ display_name, reason }) =>
    t(($) => $.audit.dispatch.person, {
      name: display_name,
      reason: t(($) => $.audit.dispatch.reasons[reason]),
    }),
  );
  const others = failed - named.length;
  return {
    /** "9 üyeye bildirim gitti" */
    notified: dispatch.in_app_count
      ? t(($) => $.audit.notified, { count: dispatch.in_app_count })
      : undefined,
    /** "E-posta: 7 üyeye ulaştı, 2 üye kapatmış" */
    emails: emails.length
      ? t(($) => $.audit.dispatch.emails, { parts: emails.join(", ") })
      : undefined,
    /** "2 üyeye e-posta ulaşmadı: Ada Örnek (geçici ret), Can Örnek (geçersiz adres)" */
    failed: !failed
      ? undefined
      : named.length
        ? t(($) => $.audit.dispatch.failedPeople, {
            count: failed,
            people: [
              ...named,
              ...(others > 0 ? [t(($) => $.audit.dispatch.others, { count: others })] : []),
            ].join(", "),
          })
        : t(($) => $.audit.dispatch.failed, { count: failed }),
  };
}
