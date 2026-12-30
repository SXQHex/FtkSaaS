import type { QueryClient } from "@tanstack/react-query";
import { temporaryReadRetry } from "../../lib/backend";
import type { AccountReadContext } from "../../lib/scoped-backend";
import type { StudioScope } from "./studio";

/**
 * A panel's first read. It is always new, travels with the other opening reads, repeats once after a
 * temporary failure and stops when the panel closes.
 */
export function openingRead<T>(
  queries: QueryClient,
  { accountId, orgId, centerId }: StudioScope,
  key: readonly string[],
  signal: AbortSignal,
  read: (context: AccountReadContext) => Promise<T>,
) {
  const queryKey = ["studio-opening", accountId, orgId, centerId, ...key];
  signal.addEventListener("abort", () => void queries.cancelQueries({ queryKey, exact: true }), {
    once: true,
  });
  return queries.fetchQuery({
    queryKey,
    queryFn: read,
    staleTime: 0,
    gcTime: 0,
    ...temporaryReadRetry,
  });
}
