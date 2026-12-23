import type { AuditResult } from "./audit-log";
import type { TFunction } from "i18next";
import type { AuditActorState } from "@ftksaas/api-contracts";

export type Labels<Value> = Readonly<Partial<Record<string, Value>>>;

export function own<Value>(labels: Labels<Value>, key: string): Value | undefined {
  return Object.hasOwn(labels, key) ? labels[key] : undefined;
}

// Önizleme ve uygulama aynı işin iki adımıdır; tek etiket paylaşırlar.
export function actionKey(operation: string) {
  return operation.replace(/_v\d+$/, "").replace(/_(?:preview|apply)$/, "");
}

/** Yayımlanmış kodların Türkçe karşılığı. Bilinmeyen kod gizlenmez, olduğu gibi gösterilir. */
export function auditLabels(t: TFunction) {
  const actions: Labels<{ done: string; name: string }> = t(($) => $.audit.actions, {
    returnObjects: true,
  });
  const events: Labels<string> = {
    ...t(($) => $.security.events, { returnObjects: true }),
    signed_in: t(($) => $.audit.signIn),
  };
  const subjects: Labels<string> = t(($) => $.audit.subjects, { returnObjects: true });
  const requestFields: Labels<string> = t(($) => $.audit.requestFields, { returnObjects: true });
  const states: Labels<string> = t(($) => $.audit.trackingStates, { returnObjects: true });
  const recordStates: Labels<string> = t(($) => $.audit.recordStates, { returnObjects: true });
  const settingsSections: Labels<string> = t(($) => $.audit.settingsSections, {
    returnObjects: true,
  });
  const attendance: Labels<string> = t(($) => $.audit.attendance, { returnObjects: true });
  const errors: Labels<string> = t(($) => $.audit.errors, { returnObjects: true });
  return {
    done: (operation: string) =>
      own(actions, actionKey(operation))?.done ?? own(events, operation) ?? operation,
    operation: (operation: string) => own(actions, actionKey(operation))?.name ?? operation,
    // Kaynak, güvenli başlık yokken başlık yerine tablo kodunu döndürür.
    subject: (type: string, title?: string) =>
      title && title !== type ? title : (own(subjects, type) ?? type),
    // Kaynak, kişisiz sistem kayıtlarını "System" adıyla döndürür.
    actor: (name: string, state?: AuditActorState) =>
      state === "deleted"
        ? t(($) => $.audit.deletedActor)
        : state === "system" || name === "System"
          ? t(($) => $.audit.system)
          : name,
    requestField: (name: string) => own(requestFields, name) ?? name,
    state: (state: string) => own(states, state) ?? state,
    recordState: (state: string) => own(recordStates, state) ?? own(states, state) ?? state,
    settingsSection: (code: string) => own(settingsSections, code) ?? code,
    attendance: (result: string) => own(attendance, result) ?? result,
    error: (code: string) => own(errors, code) ?? code,
  };
}

export function trackingTone(
  state: string,
): "success" | "destructive-outline" | "secondary" | "outline" {
  if (["succeeded", "applied", "completed"].includes(state)) return "success";
  if (["failed", "failed_final", "partial", "stuck"].includes(state)) return "destructive-outline";
  if (["expired", "invalidated", "superseded", "result_expired", "cancelled"].includes(state))
    return "secondary";
  return "outline";
}

export const resultTone = {
  recorded: "success",
  failed: "destructive-outline",
  denied: "outline",
} as const satisfies Record<AuditResult, string>;
