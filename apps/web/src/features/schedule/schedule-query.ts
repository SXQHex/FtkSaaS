import { queryOptions, type QueryClient } from "@tanstack/react-query";
import type { Interval } from "@ftksaas/api-contracts";
import { temporaryReadRetry } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import { readScheduleEditor, readScheduleRange, type ScheduleAccess } from "./schedule-read";
import { sessionInTimeZone } from "./schedule-time";
import { scheduleCacheKeys } from "./schedule-cache";

export function scheduleRangeQuery(
  scope: ClientScope,
  range?: Interval,
  filters: { roomId?: string; instructorId?: string } = {},
  managementLabels = false,
) {
  return queryOptions({
    queryKey: [
      ...scheduleCacheKeys.range(scope),
      range?.starts_at,
      range?.ends_at,
      filters.roomId,
      filters.instructorId,
      ...(managementLabels ? (["labels"] as const) : []),
    ] as const,
    queryFn: ({ signal, client }) => {
      if (!range) throw new Error("SCHEDULE_RANGE_INVALID");
      return readScheduleRange(
        scope,
        range,
        filters,
        signal,
        { client, signal },
        {
          managementLabels,
        },
      );
    },
    ...temporaryReadRetry,
  });
}

/** Opening a session always reads it again; simultaneous openings share one read. */
export function openScheduleEditor(
  queries: QueryClient,
  scope: ClientScope,
  sessionId: string,
  access: ScheduleAccess,
  timezone: string,
  startsAt?: string,
) {
  return queries.fetchQuery({
    queryKey: [...scheduleCacheKeys.editor(scope), sessionId, access, timezone],
    queryFn: async (context) => {
      const editor = await readScheduleEditor(scope, sessionId, context, access, startsAt);
      return { ...editor, session: await sessionInTimeZone(editor.session, timezone) };
    },
    staleTime: 0,
    gcTime: 0,
    ...temporaryReadRetry,
  });
}
