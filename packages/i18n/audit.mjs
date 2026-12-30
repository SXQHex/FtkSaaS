import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const readJson = (url) => JSON.parse(readFileSync(url, "utf8"));
const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const actionKey = (name) => name.replace(/(_preview|_apply)?_v[0-9]+$/, "");
// Preserve the already published report dictionary's serialization order.
const legacyTrackingOrder = [
  "pending",
  "in_progress",
  "running",
  "partial",
  "retry_wait",
  "succeeded",
  "failed",
  "failed_final",
  "cancelled",
  "current",
  "applied",
  "expired",
  "invalidated",
  "superseded",
  "result_expired",
  "withdrawal_period",
  "stuck",
  "completed",
];

function auditStates(tracking, record) {
  for (const key of Object.keys(tracking)) {
    if (Object.hasOwn(record, key)) throw Error("DUPLICATE_SHARED_STATE: " + key);
  }
  const states = { ...tracking, ...record };
  return Object.fromEntries(
    [...new Set([...legacyTrackingOrder, ...Object.keys(states)])]
      .filter((key) => Object.hasOwn(states, key))
      .map((key) => [key, states[key]]),
  );
}

// The shared UI resource is a projection, not a second copy of the frontend catalog.
function auditLocaleReader(common) {
  const used = new Set();
  const at = (...path) => {
    let value = common;
    for (const key of path) {
      if (!value || typeof value !== "object" || !Object.hasOwn(value, key))
        throw Error("MISSING_SHARED_TRANSLATION: " + path.join("."));
      value = value[key];
    }
    return value;
  };
  const take = (...path) => {
    const value = at(...path);
    used.add(JSON.stringify(path));
    return value;
  };
  function check(value = common, path = []) {
    if (used.has(JSON.stringify(path))) return;
    if (!value || typeof value !== "object" || Object.keys(value).length === 0)
      throw Error("UNUSED_SHARED_TRANSLATION: " + path.join("."));
    for (const [key, child] of Object.entries(value)) check(child, [...path, key]);
  }
  return { at, take, check };
}

export function buildAuditDictionary(common, extra, contract) {
  const { at, take, check } = auditLocaleReader(common);
  const audit = (...path) => take("audit", ...path);
  const headers = extra.headers;
  const labels = {
    action: Object.fromEntries(
      Object.keys(at("audit", "actions")).map((code) => [code, audit("actions", code, "name")]),
    ),
    module: audit("modules"),
    result: {
      recorded: audit("results", "recorded"),
      rejected: audit("results", "denied"),
      failed: audit("results", "failed"),
    },
    subject: audit("subjects"),
    field: audit("fields"),
    error: audit("errors"),
    state: auditStates(audit("trackingStates"), audit("recordStates")),
    event: { ...take("security", "events"), signed_in: audit("signIn") },
    actor: { system: audit("system"), deleted: audit("deletedActor") },
    ...Object.fromEntries(
      Object.entries(audit("values")).map(([field, entries]) => [`value:${field}`, entries]),
    ),
    "value:role": take("workspace", "roles"),
    "value:duty": take("workspace", "roles"),
    "value:attendance_result": audit("attendance"),
    "value:required_for": take("documents", "gates"),
    "value:acceptance_context": take("documents", "gates"),
    "value:model": take("studio", "payModels"),
    "value:mode": take("memberClasses", "modes"),
    "value:trigger": take("automation", "triggers"),
    "value:plan": take("settings", "subscriptionPlans"),
    "value:plan_period": take("settings", "subscriptionPeriods"),
    "value:policy_key": take("settings", "nativePolicies", "keys"),
    "value:payment_method": take("earnings", "methods"),
    "value:report_kind": {
      audit_log: audit("records"),
      organization_data: audit("organizationData"),
    },
  };
  const dictionary = {
    labels,
    headers: [
      headers.id,
      audit("time"),
      audit("module"),
      audit("action"),
      headers.actor,
      headers.subjectType,
      headers.subjectId,
      headers.subject,
      audit("result"),
      headers.state,
      audit("actor"),
      audit("detailLabels", "reason"),
      headers.recordCode,
      headers.changes,
      headers.error,
    ],
    weekdays: weekdays.map((day) => take("schedule", "weekdays", day)),
    boolean: { true: audit("yes"), false: audit("no") },
  };
  check();
  for (const op of contract["x-contract"].operations) {
    if (
      op.operation_contract.kind !== "read" &&
      !Object.hasOwn(labels.action, actionKey(op.name))
    ) {
      throw Error(`MISSING_AUDIT_ACTION: ${op.name}`);
    }
  }
  for (const event of contract.$defs.AuditAccountEvent.enum) {
    if (!Object.hasOwn(labels.event, event)) throw Error(`MISSING_AUDIT_EVENT: ${event}`);
  }
  const nonempty = (value) => typeof value === "string" && value.trim().length > 0;
  if (
    !Object.values(labels).every((group) => group && Object.values(group).every(nonempty)) ||
    !dictionary.headers.every(nonempty) ||
    !dictionary.weekdays.every(nonempty) ||
    !Object.values(dictionary.boolean).every(nonempty)
  )
    throw Error("INCOMPLETE_AUDIT_DICTIONARY");
  return dictionary;
}

export function auditDictionary(language) {
  if (!/^[a-z]{2,8}(-[a-z0-9]{1,8})*$/.test(language)) throw Error("INVALID_LOCALE");
  return buildAuditDictionary(
    readJson(new URL(`./locales/${language}/common.json`, import.meta.url)),
    readJson(new URL(`./locales/${language}/audit-export.json`, import.meta.url)),
    readJson(new URL("../api-contracts/schema/contract.json", import.meta.url)),
  );
}

export function auditPublication(language, version) {
  if (!Number.isSafeInteger(version) || version < 1) throw Error("INVALID_AUDIT_VERSION");
  const text = JSON.stringify(auditDictionary(language));
  return {
    scope_key: "platform",
    code: "report.audit",
    channel: "report",
    language,
    version,
    source_version: createHash("sha256").update(text).digest("hex"),
    content: { text },
  };
}
