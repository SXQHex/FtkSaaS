import { useQueries } from "@tanstack/react-query";
import type { CrmFollowupDiscovery } from "@ftksaas/api-contracts";
import { keepsReadContent, temporaryReadRetry } from "@/lib/backend";
import type { ClientScope } from "@/lib/scoped-backend";
import { leadsKeys } from "./leads-query";
import { readLeadActivities } from "./leads-read";

export function useLeadFollowupOutcomes(
  scope: ClientScope,
  rows: CrmFollowupDiscovery[] | undefined,
  enabled: boolean,
) {
  const completed = (rows ?? [])
    .filter((row) => row.completed_at)
    .sort((left, right) => Date.parse(right.completed_at!) - Date.parse(left.completed_at!))
    .slice(0, 4);
  return useQueries({
    queries: completed.map((row) => ({
      queryKey: [
        ...leadsKeys.followups(scope),
        "completed",
        row.lead_id,
        row.activity_id,
        row.completed_at,
      ],
      queryFn: async (context) => {
        const result = await readLeadActivities(
          scope,
          row.lead_id,
          undefined,
          row.activity_id,
          context,
        );
        const activity = result.items[0];
        if (
          result.items.length !== 1 ||
          activity.id !== row.activity_id ||
          activity.state !== "completed" ||
          activity.values.kind !== "outcome"
        )
          throw new Error("LEAD_FOLLOWUP_UNAVAILABLE");
        return { id: activity.id, outcome: activity.values.outcome ?? null };
      },
      enabled,
      ...temporaryReadRetry,
    })),
    combine: (results) =>
      Object.fromEntries(
        results.flatMap((result) =>
          result.data && keepsReadContent(result)
            ? [[result.data.id, result.data.outcome] as const]
            : [],
        ),
      ),
  });
}
