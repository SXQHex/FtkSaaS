import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type {
  AttendanceEntryView,
  PersonView,
  ReservationView,
  SessionView,
} from "@ftksaas/api-contracts";
import { BackendError, queryBackendRead } from "../../lib/backend";
import { gatheringBackend } from "../../lib/page-reads";
import { formatDisplayNumber } from "../../lib/display-number";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import type { TFunction } from "i18next";
import type { ProfileReservation } from "@/components/member-profile-view";
import { personHistoryIds } from "../people/people";

const reservationPageSize = 20;
type ReservationFilter = "all" | "upcoming" | "past";
type ReservationPageOptions = {
  sort?: "created_at_desc" | "starts_at_asc";
  includeSourceSummary?: boolean;
  includeSelfSummary?: boolean;
  sessionId?: string;
  limit?: number;
};
type ReservationReadOptions = ReservationPageOptions & {
  includeAttendance?: boolean | "past";
  includeTitle?: boolean;
};
type Session = Pick<
  SessionView,
  | "id"
  | "discipline_id"
  | "format"
  | "title"
  | "starts_at"
  | "ends_at"
  | "state"
  | "attendance_state"
  | "version"
>;
export interface MemberReservation {
  reservation: ReservationView;
  session?: Session;
  attendance?: Pick<AttendanceEntryView, "result">;
  attendanceAvailable: boolean;
}
function accessLost(error: unknown) {
  return (
    (error instanceof BackendError && ["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) ||
    (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
  );
}
function checkedSession(native: Session, id: string): Session {
  if (native.id !== id || Date.parse(native.starts_at) >= Date.parse(native.ends_at))
    throw new Error("PROFILE_SESSION_UNAVAILABLE");
  z.iso.datetime({ offset: true }).parse(native.starts_at);
  z.iso.datetime({ offset: true }).parse(native.ends_at);
  z.number().int().positive().safe().parse(native.version);
  z.uuid().parse(native.discipline_id);
  z.enum(["group", "private"]).parse(native.format);
  z.enum(["planned", "occurred", "cancelled"]).parse(native.state);
  z.enum(["open", "closed"]).parse(native.attendance_state);
  return {
    id: native.id,
    discipline_id: native.discipline_id,
    format: native.format,
    starts_at: native.starts_at,
    ends_at: native.ends_at,
    state: native.state,
    attendance_state: native.attendance_state,
    version: native.version,
    title: native.title?.trim() || undefined,
  };
}

function sessionFromReservation({ self_summary: summary, session_id }: ReservationView) {
  if (
    !summary ||
    summary.session_version === undefined ||
    summary.session_state === undefined ||
    summary.discipline_id === undefined ||
    summary.format === undefined
  )
    return;
  return checkedSession(
    {
      id: session_id,
      starts_at: summary.starts_at,
      ends_at: summary.ends_at,
      version: summary.session_version,
      state: summary.session_state,
      discipline_id: summary.discipline_id,
      format: summary.format,
      attendance_state: summary.attendance_state,
      title: summary.title,
    },
    session_id,
  );
}

export async function readMemberReservationPage(
  scope: ClientScope,
  personId: string,
  cursor?: string,
  timeFilter: ReservationFilter = "all",
  options: ReservationPageOptions = {},
  readContext?: AccountReadContext,
) {
  z.uuid().parse(personId);
  if (options.sessionId) z.uuid().parse(options.sessionId);
  const limit = options.limit ?? reservationPageSize;
  const backend = await gatheringBackend(scope, undefined, readContext),
    common = { client_api_version: 1 as const, org_id: scope.orgId, center_id: scope.centerId };
  const page = await queryBackendRead(
    backend,
    "reservation_list_v1",
    {
      ...common,
      request_id: uuidv7(),
      person_id: personId,
      ...(options.sessionId ? { session_id: options.sessionId } : {}),
      time_filter: timeFilter,
      ...(options.includeSourceSummary ? { include_source_summary: true } : {}),
      ...(options.includeSelfSummary ? { include_self_summary: true } : {}),
      page: { limit, sort: options.sort ?? "created_at_desc", ...(cursor ? { cursor } : {}) },
    },
    readContext?.signal,
  );
  z.iso.datetime({ offset: true }).parse(page.as_of);
  if (page.items.length > limit || (cursor && page.next_cursor === cursor))
    throw new Error("PROFILE_RESERVATIONS_UNAVAILABLE");
  const ids = new Set<string>();
  for (const row of page.items) {
    z.uuid().parse(row.id);
    z.uuid().parse(row.session_id);
    if (
      row.person_id !== personId ||
      (options.sessionId && row.session_id !== options.sessionId) ||
      ids.has(row.id)
    )
      throw new Error("PROFILE_RESERVATIONS_UNAVAILABLE");
    ids.add(row.id);
    z.enum(["active", "cancelled", "completed"]).parse(row.state);
    z.number().int().positive().safe().parse(row.version);
    if (row.source_summary?.status === "available" && row.source_summary.lesson_credit) {
      z.enum(["reserved", "consumed", "released"]).parse(row.source_summary.lesson_credit.state);
      z.string()
        .regex(/^[1-9][0-9]*$/)
        .parse(row.source_summary.lesson_credit.quantity);
    }
  }
  return { page, backend, common };
}

export async function readMemberReservations(
  scope: ClientScope,
  personId: string,
  cursor?: string,
  timeFilter: ReservationFilter = "all",
  options: ReservationReadOptions = {},
  readContext?: AccountReadContext,
) {
  const { page, backend, common } = await readMemberReservationPage(
    scope,
    personId,
    cursor,
    timeFilter,
    options,
    readContext,
  );
  const sessions = new Map<
    string,
    {
      session?: Session;
      entries?: Pick<AttendanceEntryView, "reservation_id" | "result">[];
    }
  >();
  const reservations = new Map<string, ReservationView[]>();
  for (const row of page.items) {
    const matches = reservations.get(row.session_id);
    if (matches) matches.push(row);
    else reservations.set(row.session_id, [row]);
  }
  const sessionIds = [...reservations.keys()];
  // Only hydrate this visible cursor page. Keep the native order and bound concurrent reads;
  // a Query reader's whole page fits one gathered request.
  const width = readContext ? reservationPageSize : 4;
  for (let i = 0; i < sessionIds.length; i += width)
    await Promise.all(
      sessionIds.slice(i, i + width).map(async (id) => {
        const rows = reservations.get(id)!;
        const projected = options.includeSelfSummary ? sessionFromReservation(rows[0]!) : undefined;
        let session: Session;
        try {
          session =
            projected ??
            checkedSession(
              await queryBackendRead(
                backend,
                "session_get_v1",
                {
                  ...common,
                  request_id: uuidv7(),
                  session_id: id,
                  ...(options.includeTitle ? { include_title: true } : {}),
                },
                readContext?.signal,
              ),
              id,
            );
        } catch (error) {
          if (accessLost(error)) throw error;
          if (!(error instanceof BackendError)) throw error;
          sessions.set(id, {});
          return;
        }
        if (
          options.includeAttendance === false ||
          (options.includeAttendance === "past" &&
            Date.parse(session.starts_at) >= Date.parse(page.as_of))
        ) {
          sessions.set(id, { session });
          return;
        }
        if (
          projected?.attendance_state === "closed" &&
          rows.every(
            ({ self_summary: summary }) =>
              summary?.session_version === projected.version &&
              summary.attendance_state === projected.attendance_state &&
              summary.attendance_result !== undefined,
          )
        ) {
          const entries = rows.flatMap(({ id: reservation_id, self_summary }) => {
            const result = self_summary!.attendance_result;
            return result === null
              ? []
              : [
                  {
                    reservation_id,
                    result: z.enum(["unmarked", "attended", "no_show", "blocked"]).parse(result),
                  },
                ];
          });
          sessions.set(id, { session, entries });
          return;
        }
        // Do not retain participant/contact metadata from SessionView or another member's roster entries.
        let entries: AttendanceEntryView[] | undefined;
        try {
          const attendance = await queryBackendRead(
            backend,
            "attendance_get_v1",
            {
              ...common,
              request_id: uuidv7(),
              session_id: id,
            },
            readContext?.signal,
          );
          if (
            attendance.session_id !== id ||
            attendance.session_version !== session.version ||
            attendance.closure_state !== session.attendance_state
          )
            throw new Error("PROFILE_ATTENDANCE_CHANGED");
          entries = attendance.entries.filter(
            (x) =>
              x.person_id === personId &&
              page.items.some((r) => r.id === x.reservation_id && r.session_id === id),
          );
          for (const row of entries)
            z.enum(["unmarked", "attended", "no_show", "blocked"]).parse(row.result);
        } catch (error) {
          if (accessLost(error)) throw error;
          if (!(error instanceof BackendError)) throw error;
        }
        sessions.set(id, { session, entries });
      }),
    );
  const items: MemberReservation[] = page.items.map((reservation) => {
    const source = sessions.get(reservation.session_id),
      entries = source?.entries?.filter((x) => x.reservation_id === reservation.id) ?? [];
    if (entries.length > 1) throw new Error("PROFILE_ATTENDANCE_UNAVAILABLE");
    return {
      reservation,
      session: source?.session,
      attendance: entries[0] ? { result: entries[0].result } : undefined,
      attendanceAvailable: source?.entries !== undefined,
    };
  });
  return {
    items,
    nextCursor: page.next_cursor,
    asOf: page.as_of,
    partial: items.some(
      (x) => !x.session || (options.includeAttendance !== false && !x.attendanceAvailable),
    ),
  };
}

export type ProfileReservationCursor = { personId: string; cursor?: string };

export async function readProfileReservations(
  scope: ClientScope,
  person: Pick<PersonView, "id" | "linked_person_ids">,
  position: ProfileReservationCursor | undefined,
  filter: ReservationFilter,
  options: Omit<ReservationReadOptions, "limit">,
  context: AccountReadContext,
) {
  // Apply moves active reservations to the survivor. Historical rows and
  // attendance retain their original person ID and their native read scope.
  const owners = filter === "upcoming" ? [person.id] : personHistoryIds(person);
  const start = owners.indexOf(position?.personId ?? person.id);
  if (start === -1) throw new Error("PROFILE_RESERVATIONS_UNAVAILABLE");
  const items: MemberReservation[] = [];
  const ids = new Set<string>();
  let partial = false;
  let cursor = position?.cursor;
  for (const personId of owners.slice(start)) {
    context.signal.throwIfAborted();
    const remaining = reservationPageSize - items.length;
    if (!remaining) {
      const { page } = await readMemberReservationPage(
        scope,
        personId,
        undefined,
        filter,
        { ...options, limit: 1 },
        context,
      );
      if (page.items.length) return { items, partial, nextCursor: { personId } };
      continue;
    }
    const page = await readMemberReservations(
      scope,
      personId,
      cursor,
      filter,
      { ...options, limit: remaining },
      context,
    );
    for (const row of page.items) {
      if (ids.has(row.reservation.id)) throw new Error("PROFILE_RESERVATIONS_UNAVAILABLE");
      ids.add(row.reservation.id);
      items.push(row);
    }
    partial ||= page.partial;
    if (page.nextCursor)
      return { items, partial, nextCursor: { personId, cursor: page.nextCursor } };
    cursor = undefined;
  }
  return { items, partial, nextCursor: null };
}
export function memberReservationRows(
  items: MemberReservation[],
  timezone: string,
  disciplines: { id: string; name: string }[],
  t: TFunction,
): ProfileReservation[] {
  const date = createDisplayDateTimeFormat({
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
    year: "numeric",
  });
  const startLabel = (start: string) => {
    const { weekday, day, month, hour, minute } = Object.fromEntries(
      date.formatToParts(new Date(start)).map(({ type, value }) => [type, value]),
    );
    return `${weekday}, ${day} ${month} ${hour}:${minute}`;
  };
  return items.map(({ reservation, session, attendance, attendanceAvailable }) => {
    const pending = reservation.state === "active" && session?.state === "planned";
    const source = reservation.source_summary;
    const lessonCredit = source?.status === "available" ? source.lesson_credit : undefined;
    const quantity = lessonCredit ? formatDisplayNumber(BigInt(lessonCredit.quantity)) : "";
    const credit = lessonCredit
      ? lessonCredit.state === "consumed"
        ? `-${quantity}`
        : lessonCredit.state === "released"
          ? t(($) => $.memberProfile.creditReleased, { quantity })
          : t(($) => $.memberProfile.creditReserved) +
            (lessonCredit.quantity === "1" ? "" : ` · ${quantity}`)
      : source?.status === "available" && source.kind === "timed"
        ? "-"
        : t(($) => $.memberProfile.unknown);
    return {
      id: reservation.id,
      lesson: session
        ? (session.title ??
          `${disciplines.find((x) => x.id === session.discipline_id)?.name ?? t(($) => $.products.disciplineScope)} · ${t(($) => $.schedule.formats[session.format])}`)
        : t(($) => $.memberProfile.unknown),
      date: session ? startLabel(session.starts_at) : t(($) => $.memberProfile.unknown),
      dateTime: session?.starts_at,
      reservation: t(($) => $.memberProfile.reservationStates[reservation.state]),
      reservationVariant: reservation.state === "active" ? "outline" : "secondary",
      attendance: !attendanceAvailable
        ? t(($) => $.memberProfile.unknown)
        : attendance
          ? session?.attendance_state !== "closed"
            ? t(($) => $.memberProfile.attendanceDraft, {
                result: t(($) => $.memberProfile.attendanceResults[attendance.result]),
              })
            : t(($) => $.memberProfile.attendanceResults[attendance.result])
          : pending
            ? t(($) => $.memberProfile.attendancePending)
            : "-",
      attendanceExplanation:
        attendanceAvailable && !attendance && !pending
          ? t(($) => $.memberProfile.attendanceNoEntry)
          : undefined,
      attendanceVariant: !attendanceAvailable
        ? undefined
        : session?.attendance_state === "closed" && attendance?.result === "attended"
          ? "success"
          : session?.attendance_state === "closed" && attendance?.result === "no_show"
            ? "destructive"
            : attendance || pending
              ? "secondary"
              : undefined,
      credit,
      creditMuted: lessonCredit?.state !== "consumed",
    };
  });
}

export async function readProfileReservation(
  scope: ClientScope,
  personId: string,
  id: string,
  sessionId: string,
  signal?: AbortSignal,
) {
  const backend = await scopedBackend(scope, signal),
    cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await backend.call("reservation_list_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      org_id: scope.orgId,
      center_id: scope.centerId,
      person_id: personId,
      session_id: sessionId,
      page: { limit: 20, ...(cursor ? { cursor } : {}) },
    });
    if (page.items.some((row) => row.person_id !== personId || row.session_id !== sessionId))
      throw new Error("PROFILE_CANCELLATION_UNAVAILABLE");
    const matches = page.items.filter((row) => row.id === id);
    if (matches.length > 1) throw new Error("PROFILE_CANCELLATION_UNAVAILABLE");
    if (matches[0]) {
      z.number().int().positive().safe().parse(matches[0].version);
      return matches[0];
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error("PROFILE_CANCELLATION_UNAVAILABLE");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  throw new Error("PROFILE_CANCELLATION_UNAVAILABLE");
}
