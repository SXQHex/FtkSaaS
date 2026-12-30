import type { AccountReadContext } from "../../lib/scoped-backend";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { managementStateRequest } from "../../lib/management-state-request";
import { studioBackend, type StudioScope } from "./studio";
import type { ManagementStateView, ResourceRef, StudioResource } from "@ftksaas/api-contracts";

export type LeaveDecision = "approve" | "reject";

export type ResourceLifecycleSelection = { id: string; label: string } & (
  | { kind: "rule"; resource: ResourceRef }
  | { kind: "closure"; resource: StudioResource; decision?: LeaveDecision }
);
export interface ResourceLifecycleBase {
  scope: StudioScope;
  selection: ResourceLifecycleSelection;
  current: ManagementStateView;
  version: number;
  active: boolean;
}
export interface ResourceLifecycleIntent {
  scope: StudioScope;
  selection: ResourceLifecycleSelection;
  version: number;
  reason: string;
  key: string;
}
export async function readResourceLifecycle(
  scope: StudioScope,
  selection: ResourceLifecycleSelection,
  readContext?: AccountReadContext,
): Promise<ResourceLifecycleBase> {
  const backend = await studioBackend(scope, undefined, readContext);
  const selector =
    selection.kind === "rule"
      ? {
          operation: "availability_save_v1" as const,
          key: { resource: selection.resource, rule_id: selection.id },
        }
      : {
          operation: "availability_exception_save_v1" as const,
          key: { resource: selection.resource },
        };
  let cursor: string | undefined;
  let current: ManagementStateView | undefined;
  do {
    const page = await backend.call(
      "management_state_get_v1",
      managementStateRequest(scope, selector, { limit: 50, cursor }),
    );
    const matches = page.items.filter((item) => item.entity?.id === selection.id);
    if (matches.length > 1) throw new Error("STUDIO_UNAVAILABLE");
    current = matches[0];
    if (current) break;
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  const projection = current?.current;
  const entityType = selection.kind === "rule" ? "availability_rules" : "availability_exceptions";
  if (
    !current?.exists ||
    current.operation !== selector.operation ||
    current.entity?.type !== entityType ||
    projection?.operation !== selector.operation
  )
    throw new Error("STUDIO_UNAVAILABLE");
  if (
    (projection.operation === "availability_save_v1" && !projection.values.rule) ||
    (projection.operation === "availability_exception_save_v1" && !projection.values.interval)
  )
    throw new Error("STUDIO_UNAVAILABLE");
  const values = projection.values;
  if (
    values.resource?.kind !== selection.resource.kind ||
    values.resource.id !== selection.resource.id
  )
    throw new Error("STUDIO_UNAVAILABLE");
  const id =
    "rule_id" in values
      ? values.rule_id
      : "exception_id" in values
        ? values.exception_id
        : undefined;
  if (id !== selection.id) throw new Error("STUDIO_UNAVAILABLE");
  const states =
    selection.kind === "rule"
      ? ["active", "inactive"]
      : ["active", "cancelled", "pending", "rejected"];
  if (typeof current.state !== "string" || !states.includes(current.state))
    throw new Error("STUDIO_UNAVAILABLE");
  const versions = current.versions.filter(
    (entry) =>
      entry.entity.type === (selection.kind === "rule" ? "availability_rules" : "centers") &&
      entry.entity.id === (selection.kind === "rule" ? selection.id : scope.centerId),
  );
  const version = versions[0]?.version;
  if (versions.length !== 1 || !version || !Number.isSafeInteger(version) || version < 1)
    throw new Error("STUDIO_UNAVAILABLE");
  return {
    scope: { ...scope },
    selection: structuredClone(selection),
    current,
    version,
    active: current.state === "active",
  };
}

export function canRunResourceLifecycle(base: ResourceLifecycleBase) {
  return base.selection.kind === "closure" && base.selection.decision
    ? base.selection.resource.kind === "person" && base.current.state === "pending"
    : base.active;
}

export function resourceLifecycleIntent(
  base: ResourceLifecycleBase,
  reason: string,
): ResourceLifecycleIntent {
  if (!canRunResourceLifecycle(base)) throw new Error("STUDIO_LIFECYCLE_CLOSED");
  return {
    scope: { ...base.scope },
    selection: structuredClone(base.selection),
    version: base.version,
    reason: z.string().trim().min(1, "REASON_REQUIRED").parse(reason),
    key: uuidv7(),
  };
}
export async function writeResourceLifecycle(intent: ResourceLifecycleIntent) {
  const backend = await studioBackend(intent.scope);
  const common = {
    client_api_version: 1 as const,
    request_id: uuidv7(),
    org_id: intent.scope.orgId,
    center_id: intent.scope.centerId,
    operation_key: intent.key,
    expected_version: intent.version,
    reason: intent.reason,
  };
  const receipt =
    intent.selection.kind === "rule"
      ? await backend.call("availability_save_v1", {
          ...common,
          resource: intent.selection.resource,
          action: "retire",
          rule_id: intent.selection.id,
        })
      : await backend.call("availability_exception_save_v1", {
          ...common,
          resource: intent.selection.resource,
          action: intent.selection.decision ?? "cancel",
          exception_id: intent.selection.id,
        });
  if (receipt.primary_id !== intent.selection.id) throw new Error("STUDIO_ACK_UNAVAILABLE");
}
export async function rereadResourceLifecycle(intent: ResourceLifecycleIntent) {
  const current = await readResourceLifecycle(intent.scope, intent.selection);
  const decision = intent.selection.kind === "closure" ? intent.selection.decision : undefined;
  const state =
    intent.selection.kind === "rule"
      ? "inactive"
      : decision === "approve"
        ? "active"
        : decision === "reject"
          ? "rejected"
          : "cancelled";
  if (current.current.state !== state || current.version <= intent.version)
    throw new Error("STUDIO_LIFECYCLE_UNREAD");
  return current;
}
