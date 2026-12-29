import type { AvailabilityRule, Interval } from "@ftksaas/api-contracts";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { getTemporal } from "../../lib/temporal";
import { readStudioAvailability, readStudioClosures } from "../studio/studio-reads";

export type ScheduleUnavailable = Interval & { reason: "hours" | "leave" | "closure" };

/** The instructor's weekly hours and leave, and the center's own closures. */
export async function readScheduleAvailability(
  scope: ClientScope,
  personId: string,
  readContext: AccountReadContext,
) {
  const person = { kind: "person", id: personId } as const;
  const [rules, exceptions] = await Promise.all([
    readStudioAvailability(scope, person, undefined, readContext),
    readStudioClosures(scope, [person, { kind: "center", id: scope.centerId }], readContext),
  ]);
  return {
    rules: rules.map((record) => record.rule),
    exceptions: exceptions
      .filter((item) => item.state === "active")
      .map((item) => ({
        ...item.interval,
        reason: item.resource.kind === "center" ? ("closure" as const) : ("leave" as const),
      })),
  };
}

/** Hours are the center's local hours, the end date is exclusive and a day without a rule is wholly available. */
export async function scheduleUnavailable(
  { rules, exceptions }: { rules: AvailabilityRule[]; exceptions: ScheduleUnavailable[] },
  range: Interval,
  centerTimezone: string,
): Promise<ScheduleUnavailable[]> {
  const temporal = await getTemporal();
  const from = Date.parse(range.starts_at),
    until = Date.parse(range.ends_at);
  const result = exceptions.filter(
    (item) => Date.parse(item.starts_at) < until && Date.parse(item.ends_at) > from,
  );
  let date = temporal.Instant.from(range.starts_at)
    .toZonedDateTimeISO(centerTimezone)
    .toPlainDate();
  for (;;) {
    const day = date.toString(),
      next = date.add({ days: 1 });
    const at = (time: string) =>
      (time.startsWith("24")
        ? next.toPlainDateTime("00:00")
        : date.toPlainDateTime(time)
      ).toZonedDateTime(centerTimezone, { disambiguation: "reject" }).epochMilliseconds;
    let open = date.toZonedDateTime(centerTimezone).epochMilliseconds;
    if (open >= until) return result;
    const dayRules = rules.filter(
      (rule) =>
        (rule.weekdays as number[]).includes(date.dayOfWeek) &&
        rule.valid_from <= day &&
        (!rule.valid_until || day < rule.valid_until),
    );
    if (dayRules.length) {
      const windows = dayRules
        .flatMap((rule) => {
          try {
            return [[at(rule.local_start), at(rule.local_end)] as const];
          } catch (failure) {
            // Like the server, a boundary the clock change skips or repeats opens no time.
            if (failure instanceof RangeError) return [];
            throw failure;
          }
        })
        .sort((a, b) => a[0] - b[0]);
      const end = next.toZonedDateTime(centerTimezone).epochMilliseconds;
      for (const [start, close] of [...windows, [end, end] as const]) {
        if (start > open)
          result.push({
            starts_at: new Date(open).toISOString(),
            ends_at: new Date(start).toISOString(),
            reason: "hours",
          });
        open = Math.max(open, close);
      }
    }
    date = next;
  }
}
