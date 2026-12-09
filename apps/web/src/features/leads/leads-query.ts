import { infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";
import type { ClientScope } from "../../lib/scoped-backend";
import { invalidateCachedFamilies } from "../../lib/cache-invalidation";
import { overviewWorkKey } from "../overview/overview-work";
import { reportKeys } from "../reports/reports-query";
import { readLeadAssignees } from "./leads-read";

export const leadsKeys = {
  directory: (scope: ClientScope) =>
    ["leads", scope.accountId, scope.orgId, scope.centerId] as const,
  followups: (scope: ClientScope) =>
    ["lead-followups", scope.accountId, scope.orgId, scope.centerId] as const,
  personFollowups: (scope: ClientScope) =>
    ["lead-person-work", scope.accountId, scope.orgId, scope.centerId] as const,
  sourceFollowups: (scope: ClientScope) =>
    ["lead-source-followups", scope.accountId, scope.orgId, scope.centerId] as const,
  applications: (scope: ClientScope) =>
    ["lead-applications", scope.accountId, scope.orgId, scope.centerId] as const,
  summary: (scope: ClientScope) =>
    ["lead-work-summary", scope.accountId, scope.orgId, scope.centerId] as const,
  /** lead_save_v1 directory:assignees (same key LeadsContent uses inline). */
  assignees: (scope: ClientScope) =>
    ["lead-assignees", scope.accountId, scope.orgId, scope.centerId] as const,
};

/**
 * Real CRM assignee catalog (WF16 lead_save_v1/directory:assignees), shared by the Adaylar owner
 * filter and the automation followup assignee. Same key and page shape as the existing inline
 * LeadsContent query, so both observers use one cache entry.
 * Source: https://tanstack.com/query/v5/docs/framework/react/guides/infinite-queries
 */
export function leadAssigneesQuery(scope: ClientScope) {
  return infiniteQueryOptions({
    queryKey: leadsKeys.assignees(scope),
    initialPageParam: undefined as string | undefined,
    queryFn: (context) => readLeadAssignees(scope, context.pageParam, context),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    retry: false,
  });
}

export function invalidateLeadPages(queries: QueryClient, scope: ClientScope) {
  return invalidateCachedFamilies(
    queries,
    [
      leadsKeys.directory(scope),
      leadsKeys.followups(scope),
      leadsKeys.sourceFollowups(scope),
      leadsKeys.personFollowups(scope),
      leadsKeys.applications(scope),
      leadsKeys.summary(scope),
      overviewWorkKey(scope),
      [...reportKeys.views(scope), "crm", "crm_conversion"],
    ],
    [leadsKeys.personFollowups(scope)],
  );
}

export function applicationDetailFamilies(
  queries: QueryClient,
  scope: Pick<ClientScope, "accountId" | "orgId">,
  id: string,
  verifiedCenterId?: string,
) {
  return queries
    .getQueryCache()
    .findAll({
      queryKey: ["lead-application", scope.accountId, scope.orgId],
      predicate: ({ queryKey }) => queryKey[4] === id && queryKey[3] !== verifiedCenterId,
    })
    .map(({ queryKey }) => queryKey);
}
