import type { ManagementSelector, Operations } from "@ftksaas/api-contracts";
import { v7 as uuidv7 } from "uuid";
import type { ClientScope } from "./scoped-backend";

export function managementStateRequest(
  scope: Pick<ClientScope, "orgId" | "centerId">,
  selector: ManagementSelector,
  page?: { limit: number; cursor?: string },
): Operations["management_state_get_v1"]["request"] {
  return {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    operation: selector.operation,
    selector,
    ...(page && { page: { limit: page.limit, ...(page.cursor ? { cursor: page.cursor } : {}) } }),
  };
}
