import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const readJson = (url) => JSON.parse(readFileSync(url, "utf8"));
const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const actionKey = (name) => name.replace(/(_preview|_apply)?_v[0-9]+$/, "");

export function auditDictionary(language) {
  if (!/^[a-z]{2,8}(-[a-z0-9]{1,8})*$/.test(language)) throw Error("INVALID_LOCALE");
  const common = readJson(new URL(`./locales/${language}/common.json`, import.meta.url));
  const extra = readJson(new URL(`./locales/${language}/audit-export.json`, import.meta.url));
  const { audit } = common;
  const headers = extra.headers;
  const labels = {
    action: Object.fromEntries(
      Object.entries(audit.actions).map(([code, item]) => [code, item.name]),
    ),
    module: audit.modules,
    result: {
      recorded: audit.results.recorded,
      rejected: audit.results.denied,
      failed: audit.results.failed,
    },
    subject: audit.subjects,
    field: audit.fields,
    error: audit.errors,
    state: { ...audit.trackingStates, ...audit.recordStates },
    event: { ...common.security.events, signed_in: audit.signIn },
    actor: { system: audit.system, deleted: audit.deletedActor },
    ...Object.fromEntries(
      Object.entries(audit.values).map(([field, entries]) => [`value:${field}`, entries]),
    ),
    "value:role": common.workspace.roles,
    "value:duty": common.workspace.roles,
    "value:attendance_result": audit.attendance,
    "value:required_for": common.documents.gates,
    "value:acceptance_context": common.documents.gates,
    "value:model": common.studio.payModels,
    "value:mode": common.memberClasses.modes,
    "value:trigger": common.automation.triggers,
    "value:plan": common.settings.subscriptionPlans,
    "value:plan_period": common.settings.subscriptionPeriods,
    "value:policy_key": common.settings.nativePolicies.keys,
    "value:payment_method": common.earnings.methods,
    "value:report_kind": { audit_log: audit.records, organization_data: audit.organizationData },
  };
  const dictionary = {
    labels,
    headers: [
      headers.id,
      audit.time,
      audit.module,
      audit.action,
      headers.actor,
      headers.subjectType,
      headers.subjectId,
      headers.subject,
      audit.result,
      headers.state,
      audit.actor,
      audit.detailLabels.reason,
      headers.recordCode,
      headers.changes,
      headers.error,
    ],
    weekdays: weekdays.map((day) => common.schedule.weekdays[day]),
    boolean: { true: audit.yes, false: audit.no },
  };
  const contract = readJson(new URL("../api-contracts/schema/contract.json", import.meta.url));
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
