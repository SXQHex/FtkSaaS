import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import type { ReservationView } from "@ftksaas/api-contracts";
import { temporaryReadRetry } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { sessionDetailKeys } from "../session-detail/session-detail-query";
import { readSessionParticipants } from "../session-detail/session-detail-read";

/** The first page of the session page's own member list, so opening that page reads nothing twice. */
export function useSessionParticipants(scope: ClientScope, sessionId: string) {
  return useQuery({
    queryKey: sessionDetailKeys.participants(scope, sessionId),
    queryFn: (context) => readSessionParticipants(scope, sessionId, undefined, undefined, context),
    ...temporaryReadRetry,
  });
}

/** Package and remaining right behind a reservation. */
export function reservationRight({ source_summary: summary }: ReservationView, t: TFunction) {
  if (!summary) return t(($) => $.sessionDetail.unknown);
  if (summary.status !== "available")
    return t(($) => $.sessionDetail.sourceStatuses[summary.status]);
  return summary.kind === "timed" || summary.available_credits == null
    ? summary.product_name
    : t(($) => $.sessionDetail.productWithRemainingRights, {
        name: summary.product_name,
        available: summary.available_credits,
      });
}
