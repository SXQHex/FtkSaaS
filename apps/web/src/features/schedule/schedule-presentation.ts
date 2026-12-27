import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type { TFunction } from "i18next";
import { getTemporal } from "../../lib/temporal";
import type { SessionView, ResourceRef } from "@ftksaas/api-contracts";
import type { ScheduleReadItem, readScheduleSources } from "./schedule-read";
import type { ScheduleEvent } from "./schedule-view";
import type { ScheduleSessionDraft, ScheduleSessionPanel } from "./schedule-session-sheet";

const weekdays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

type Sources = Awaited<ReturnType<typeof readScheduleSources>>;
export function scheduleEvents(
  entries: ScheduleReadItem[],
  sources: Sources,
  now: number,
): ScheduleEvent[] {
  const rooms = new Map(sources.resources.rooms.map((room) => [room.id, room.name]));
  const instructors = new Map(
    sources.instructors.map((item) => [item.person.id, item.person.display_name]),
  );
  const disciplineNames = new Map(sources.resources.disciplines.map(({ id, name }) => [id, name]));
  const classDisciplines = new Map(
    sources.resources.classes.map(({ id, disciplineId }) => [id, disciplineId]),
  );
  return entries.map((entry) => {
    const disciplineId =
      entry.type === "session"
        ? (entry.item.discipline_id ??
          entry.session.discipline_id ??
          classDisciplines.get(entry.session.class_id ?? ""))
        : undefined;
    return {
      id: `${entry.type}:${entry.item.id}`,
      kind: entry.type,
      title: entry.item.title,
      discipline: disciplineId ? disciplineNames.get(disciplineId) : undefined,
      start: entry.item.starts_at,
      end: entry.item.ends_at,
      room:
        entry.item.resources
          ?.filter((r) => r.kind === "room")
          .map(
            (r) =>
              rooms.get(r.id) ??
              (entry.type === "session"
                ? entry.session.room_labels?.find((label) => label.room_id === r.id)?.name
                : undefined),
          )
          .filter(Boolean)
          .join(" · ") || null,
      instructor:
        entry.type === "session"
          ? entry.session.assignments
              .filter((item) => item.duty === "instructor")
              .map(
                (item) =>
                  instructors.get(item.person_id) ??
                  entry.session.instructor_labels?.find(
                    (label) => label.person_id === item.person_id,
                  )?.name,
              )
              .filter(Boolean)
              .join(" · ") || null
          : null,
      state: entry.type === "session" ? entry.session.state : null,
      format: entry.type === "session" ? entry.session.format : null,
      past: entry.type === "session" && Date.parse(entry.item.ends_at) <= now,
      canChange:
        entry.type === "session" &&
        entry.session.state === "planned" &&
        Date.parse(entry.item.starts_at) > now,
      reserved: entry.type === "session" ? entry.session.capacity.held : null,
      capacity: entry.type === "session" ? entry.session.capacity.total : null,
    };
  });
}
export async function scheduleSessionDraft(
  session: SessionView,
  resources: ResourceRef[] | null,
  timezone: string,
): Promise<ScheduleSessionDraft> {
  const temporal = await getTemporal(),
    start = temporal.Instant.from(session.starts_at).toZonedDateTimeISO(timezone),
    end = temporal.Instant.from(session.ends_at);
  return {
    date: start.toPlainDate().toString(),
    time: start.toPlainTime().toString({ smallestUnit: "second" }),
    duration: String(start.toInstant().until(end).total({ unit: "minute" })),
    capacity: String(session.capacity.total),
    roomId: resources?.find((r) => r.kind === "room")?.id ?? "",
    instructorId: session.assignments.find((item) => item.duty === "instructor")?.person_id ?? "",
    scope: "single",
    reason: "",
    notify: true,
    replacement: false,
    replacementDate: "",
    replacementTime: "",
    replacementRoomId: "",
    offset: start.offset,
    selectedPeople: [],
    addPersonId: "",
  };
}
export function scheduleSessionPanel(
  session: SessionView,
  resources: ResourceRef[] | null,
  sources: Sources,
  t: TFunction,
  title: string,
  past: boolean,
  upcoming: boolean,
  instructorLabels: { person_id: string; name: string }[] = [],
  displayTimeZone = sources.center.timezone,
): ScheduleSessionPanel {
  const format = createDisplayDateTimeFormat("tr-TR", {
    timeZone: displayTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const rooms = resources
    ?.filter((item) => item.kind === "room")
    .map((item) => sources.resources.rooms.find((room) => room.id === item.id)?.name)
    .filter(Boolean)
    .join(" · ");
  const teachers = session.assignments
    .filter((item) => item.duty === "instructor")
    .map(
      (item) =>
        sources.instructors.find((role) => role.person.id === item.person_id)?.person
          .display_name ??
        [...instructorLabels, ...(session.person_labels ?? [])].find(
          (label) => label.person_id === item.person_id,
        )?.name,
    )
    .filter(Boolean)
    .join(" · ");
  const roomNames = rooms || session.room_labels?.map(({ name }) => name).join(" · ");
  const series = session.series;
  const seriesBadge =
    series?.kind === "weekly"
      ? t(($) => $.schedule.weeklySeriesBadge, { position: series.ordinal, total: series.total })
      : series?.kind === "single"
        ? t(($) => $.schedule.singleSeriesBadge)
        : undefined;
  const seriesFact =
    series?.kind === "weekly"
      ? {
          label: t(($) => $.schedule.seriesFact),
          value: t(($) => $.schedule.seriesPattern, {
            days: series.weekdays
              .map((weekday) => weekdays[weekday - 1])
              .filter((weekday) => weekday !== undefined)
              .map((weekday) => t(($) => $.schedule.weekdays[weekday]))
              .join(", "),
            time: series.local_start.slice(0, 5),
          }),
          detail: t(($) => $.schedule.seriesLastSession, {
            date: createDisplayDateTimeFormat("tr-TR", {
              day: "numeric",
              month: "short",
              timeZone: "UTC",
              year: "numeric",
            }).format(new Date(`${series.last_session_on}T00:00:00Z`)),
          }),
        }
      : undefined;
  const unknown = t(($) => $.schedule.unknown);
  const discipline =
    sources.resources.disciplines.find((item) => item.id === session.discipline_id)?.name ??
    unknown;
  if (past || upcoming) {
    const day = createDisplayDateTimeFormat("tr-TR", {
      timeZone: displayTimeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const time = createDisplayDateTimeFormat("tr-TR", {
      timeZone: displayTimeZone,
      hour: "2-digit",
      minute: "2-digit",
    });
    const start = new Date(session.starts_at),
      end = new Date(session.ends_at);
    const parts = day.formatToParts(start);
    const date = ["weekday", "day", "month"]
      .map((part) => parts.find(({ type }) => type === part)?.value)
      .join(" ");
    const endDate = day.format(start) === day.format(end) ? "" : `${day.format(end)} `;
    return {
      title,
      currentInstructor: teachers || undefined,
      scopeHint:
        series?.kind === "weekly"
          ? t(($) => $.schedule.weeklyScopeHint)
          : series?.kind === "single"
            ? t(($) => $.schedule.singleScopeHint)
            : undefined,
      subtitle: `${date}, ${time.format(start)} - ${endDate}${time.format(end)}${roomNames ? ` · ${roomNames}` : ""}`,
      badges: [
        past && session.state !== "cancelled"
          ? t(($) => $.schedule.past)
          : t(($) => $.schedule.sessionStates[session.state]),
        ...(seriesBadge ? [seriesBadge] : []),
      ],
      facts: [
        {
          label: t(($) => $.sessionDetail.capacity),
          value: t(($) => $.schedule.occupancy, {
            reserved: session.capacity.held,
            capacity: session.capacity.total,
          }),
          detail: session.capacity.remaining
            ? t(($) => $.schedule.freeSeats, { count: session.capacity.remaining })
            : t(($) => $.schedule.full),
        },
        {
          label: t(($) => $.schedule.instructor),
          value: teachers || unknown,
          detail: teachers ? t(($) => $.schedule.assignedInstructor) : undefined,
        },
        {
          label: t(($) => $.schedule.room),
          value: roomNames || unknown,
          detail:
            session.capacity.room_capacity === null
              ? undefined
              : t(($) => $.schedule.roomLimit, { capacity: session.capacity.room_capacity }),
        },
        ...(seriesFact ? [seriesFact] : []),
        { label: t(($) => $.studio.discipline), value: discipline },
      ],
      roster: null,
      effects: [],
    };
  }
  return {
    title,
    subtitle: `${format.format(new Date(session.starts_at))} – ${format.format(new Date(session.ends_at))}`,
    badges: [
      t(($) => $.schedule.sessionStates[session.state]),
      ...(seriesBadge ? [seriesBadge] : []),
    ],
    facts: [
      {
        label: t(($) => $.studio.discipline),
        value: discipline,
      },
      { label: t(($) => $.schedule.room), value: rooms || unknown },
      { label: t(($) => $.schedule.instructor), value: teachers || unknown },
      {
        label: t(($) => $.schedule.capacity),
        value: t(($) => $.schedule.occupancy, {
          reserved: session.capacity.held,
          capacity: session.capacity.total,
        }),
      },
      ...(seriesFact ? [seriesFact] : []),
    ],
    roster: null,
    effects: [],
  };
}

/** Safe native blocker codes reuse the same translated errors as rejected commands. */
export function scheduleBackendError(code: string, t: TFunction) {
  if (code === "DEBT_BOOKING_BLOCKED") return t(($) => $.schedule.errors.debtBooking);
  return code === "POLICY_NOT_CONFIGURED"
    ? t(($) => $.schedule.errors.configuration)
    : code === "CAPACITY_FULL"
      ? t(($) => $.schedule.errors.capacity)
      : code === "RESOURCE_CONFLICT"
        ? t(($) => $.schedule.errors.conflict)
        : code === "RESERVATION_EXISTS"
          ? t(($) => $.schedule.errors.reservation)
          : [
                "PLAN_FEATURE_UNAVAILABLE",
                "PLAN_LIMIT_REACHED",
                "BILLING_OPERATION_RESTRICTED",
              ].includes(code)
            ? t(($) => $.schedule.errors.plan)
            : code === "DOCUMENT_REQUIRED"
              ? t(($) => $.schedule.errors.document)
              : [
                    "ENTITLEMENT_UNAVAILABLE",
                    "INSUFFICIENT_STUDENT_CREDIT",
                    "CREDIT_LIMIT_EXCEEDED",
                    "QUOTA_EXCEEDED",
                  ].includes(code)
                ? t(($) => $.schedule.errors.entitlement)
                : ["VERSION_CONFLICT", "PREVIEW_STALE"].includes(code)
                  ? t(($) => $.schedule.stale)
                  : t(($) => $.schedule.rejected);
}
