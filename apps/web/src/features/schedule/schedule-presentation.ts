import { categoryCount, limitedCategories, totalBinds } from "@/lib/booking-categories";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { isoWeekdays } from "../../lib/iso-weekdays";
import type { TFunction } from "i18next";
import { getTemporal } from "../../lib/temporal";
import type {
  Interval,
  Preview,
  ResourceRef,
  SeriesMembershipImpact,
  SessionView,
} from "@ftksaas/api-contracts";
import type { ScheduleReadItem, readScheduleSources } from "./schedule-read";
import type { ScheduleEvent } from "./schedule-view";
import type { ScheduleUnavailable } from "./schedule-availability";
import type { Fact } from "../../components/fact-list";
import type {
  SchedulePanelMode,
  ScheduleSessionDraft,
  ScheduleSessionPanel,
} from "./schedule-session-sheet";

type Sources = Awaited<ReturnType<typeof readScheduleSources>>;

/** Cards side by side mean different rooms, so a cancelled session gives its place to what now uses its room. */
export function withoutReplacedCancellations(events: ScheduleEvent[]) {
  return events.filter(
    (event) =>
      event.state !== "cancelled" ||
      !events.some(
        (other) =>
          other.id !== event.id &&
          other.roomIds?.some((id) => event.roomIds?.includes(id)) &&
          Date.parse(other.start) < Date.parse(event.end) &&
          Date.parse(other.end) > Date.parse(event.start) &&
          (other.state !== "cancelled" || other.id > event.id),
      ),
  );
}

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
      roomIds: entry.item.resources?.flatMap((r) => (r.kind === "room" ? [r.id] : [])),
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
      weekly: entry.type === "session" && entry.item.session_summary?.series_kind === "weekly",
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
/** What the chosen instructor teaches in the shown period, and how much of it falls in unavailable time. */
export function instructorPeriod(
  events: ScheduleEvent[] | undefined,
  unavailable: ScheduleUnavailable[] | undefined,
  t: TFunction,
) {
  const taught = events?.filter((event) => event.kind === "session" && event.state !== "cancelled");
  const length = (event: ScheduleEvent) => Date.parse(event.end) - Date.parse(event.start);
  return {
    sessions: taught && {
      count: taught.length,
      minutes: taught.reduce((sum, event) => sum + length(event), 0) / 60_000,
    },
    conflicts:
      unavailable &&
      taught?.filter(
        (event) =>
          event.state === "planned" &&
          !event.past &&
          unavailable.some(
            (item) =>
              Date.parse(item.starts_at) < Date.parse(event.end) &&
              Date.parse(item.ends_at) > Date.parse(event.start),
          ),
      ).length,
    ranges: (unavailable ?? []).map((item) => ({
      start: item.starts_at,
      end: item.ends_at,
      label:
        item.reason === "leave"
          ? t(($) => $.schedule.unavailable.leave)
          : item.reason === "closure"
            ? t(($) => $.schedule.unavailable.closure)
            : "",
    })),
  };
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
    leader: String(categoryCount(session.capacity.categories, "leader") ?? ""),
    follower: String(categoryCount(session.capacity.categories, "follower") ?? ""),
    roomId: resources?.find((r) => r.kind === "room")?.id ?? "",
    instructorId: session.assignments.find((item) => item.duty === "instructor")?.person_id ?? "",
    scope: "single",
    reason: "",
    note: "",
    notify: true,
    replacement: false,
    replacementDate: "",
    replacementTime: "",
    replacementRoomId: "",
    offset: start.offset,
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
  const format = createDisplayDateTimeFormat({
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
              .map((weekday) => isoWeekdays[weekday - 1])
              .filter((weekday) => weekday !== undefined)
              .map((weekday) => t(($) => $.schedule.weekdays[weekday]))
              .join(", "),
            time: series.local_start.slice(0, 5),
          }),
          detail: t(($) => $.schedule.seriesLastSession, {
            date: createDisplayDateTimeFormat({
              day: "numeric",
              month: "short",
              timeZone: "UTC",
              year: "numeric",
            }).format(new Date(`${series.last_session_on}T00:00:00Z`)),
          }),
        }
      : undefined;
  const seatFacts = capacityFacts(session.capacity, t);
  const unknown = t(($) => $.schedule.unknown);
  const discipline =
    sources.resources.disciplines.find((item) => item.id === session.discipline_id)?.name ??
    unknown;
  if (past || upcoming) {
    const day = createDisplayDateTimeFormat({
      timeZone: displayTimeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const time = createDisplayDateTimeFormat({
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
        ...seatFacts,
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
      ...seatFacts,
      ...(seriesFact ? [seriesFact] : []),
    ],
    roster: null,
    effects: [],
  };
}

/** Role limits when the session has them, otherwise the total; both only where the total still decides. */
export function capacityFacts(capacity: SessionView["capacity"], t: TFunction): Fact[] {
  const fact = (label: string, reserved: number, limit: number, free: number) => ({
    label,
    value: t(($) => $.schedule.occupancy, { reserved, capacity: limit }),
    detail: free > 0 ? t(($) => $.schedule.freeSeats, { count: free }) : t(($) => $.schedule.full),
  });
  const facts = limitedCategories(capacity.categories).map((category) => {
    const limit = categoryCount(capacity.categories, category)!;
    const held = categoryCount(capacity.category_held, category) ?? 0;
    return fact(
      t(($) => $.schedule.capacityCategories[category]),
      held,
      limit,
      categoryCount(capacity.category_remaining, category) ?? limit - held,
    );
  });
  if (!facts.length || totalBinds(capacity))
    facts.push(
      fact(
        facts.length ? t(($) => $.sessionDetail.totalLimit) : t(($) => $.sessionDetail.capacity),
        capacity.held,
        capacity.total,
        capacity.remaining,
      ),
    );
  return facts;
}
/** Conditions the server allows but the person should see before a change is applied. */
export function scheduleWarnings(review: Preview | undefined, t: TFunction): Fact[] {
  const sessions = review?.sessions ?? [];
  const room = sessions.find((item) => item.room_warning)?.room_warning;
  const label = t(($) => $.schedule.impact.warning);
  return [
    ...(room
      ? [
          {
            label,
            value: t(($) => $.schedule.impact.roomSmall),
            detail: t(($) => $.schedule.impact.roomSmallDetail, {
              room: room.room_capacity,
              total: room.total,
              held: room.held,
            }),
          },
        ]
      : []),
    ...(sessions.some((item) => item.outside_weekly_hours?.length)
      ? [{ label, value: t(($) => $.schedule.impact.outsideHours) }]
      : []),
  ];
}

/** What the open form changes, shown before the preview; the preview then supplies exact counts. */
export function scheduleImpact(
  {
    mode,
    session,
    draft,
    initial,
    members,
    onRetryMembers,
    review,
    roomName,
    instructorName,
    currentInstructor,
    interval,
    timezone,
  }: {
    mode: SchedulePanelMode;
    session: SessionView;
    draft: ScheduleSessionDraft;
    initial: ScheduleSessionDraft;
    members?: number;
    /** Set when the member count could not be read. */
    onRetryMembers?: () => void;
    review?: Preview;
    roomName: (id: string) => string | undefined;
    instructorName?: string;
    currentInstructor?: string;
    /** The drafted time resolved in the display zone; absent while it is not a real local time. */
    interval?: Interval;
    timezone?: string;
  },
  t: TFunction,
): Fact[] {
  const dayFormat = createDisplayDateTimeFormat({
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const day = (value: string, withDate = true) => {
    const at = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(at.valueOf())) return "—";
    const parts = dayFormat.formatToParts(at);
    return (withDate ? ["weekday", "day", "month"] : ["weekday"])
      .map((part) => parts.find(({ type }) => type === part)?.value)
      .join(" ");
  };
  const date = day(initial.date);
  const closes = (type: string) =>
    review?.effects.filter(({ entity }) => entity.type === type).length ?? 0;
  const notification = (count: number | undefined, detail: string): Fact => ({
    label: t(($) => $.schedule.impact.notification),
    value: !draft.notify
      ? t(($) => $.schedule.impact.notNotified)
      : count === undefined
        ? "—"
        : t(($) => $.schedule.impact.notified, { count }),
    detail: draft.notify ? detail : undefined,
  });
  if (mode === "cancel") {
    const reservations = review ? closes("reservations") : members;
    const waiting = closes("waitlist_entries");
    const waitlist = waiting
      ? [
          {
            label: t(($) => $.schedule.impact.waitlist),
            value: t(($) => $.schedule.impact.reservationCount, { count: waiting }),
            detail: t(($) => $.schedule.impact.waitlistDetail),
          },
        ]
      : [];
    if (draft.scope === "this_and_future") {
      const series = review?.session_cancellation;
      if (!series) return [];
      const skipped = series.skipped_sessions;
      const startsAt = sessionStart(timezone);
      return [
        {
          label: t(($) => $.schedule.impact.series),
          value: t(($) => $.schedule.impact.seriesEnds),
          detail: t(($) => $.schedule.impact.seriesSessions, { count: series.sessions.length }),
          items: series.sessions.map(startsAt),
        },
        ...skippedSessions(skipped, startsAt, t),
        {
          label: t(($) => $.schedule.impact.reservations),
          value: t(($) => $.schedule.impact.reservationCount, { count: series.reservations }),
          detail: t(($) => $.schedule.impact.creditsReturned, { count: series.credits_returned }),
        },
        ...waitlist,
        {
          label: t(($) => $.schedule.impact.notification),
          value: draft.notify
            ? t(($) => $.schedule.impact.notificationSent)
            : t(($) => $.schedule.impact.notNotified),
          detail: draft.notify ? t(($) => $.schedule.impact.notifiedPerSession) : undefined,
        },
      ];
    }
    return [
      {
        label: t(($) => $.schedule.impact.session),
        value: t(($) => $.schedule.impact.cancelled),
        detail:
          session.series?.kind === "weekly"
            ? t(($) => $.schedule.impact.cancelledSeriesDetail, { date })
            : t(($) => $.schedule.impact.cancelledDetail, { date }),
      },
      {
        label: t(($) => $.schedule.impact.reservations),
        value:
          reservations === undefined
            ? "—"
            : t(($) => $.schedule.impact.reservationCount, { count: reservations }),
        detail: t(($) => $.schedule.impact.reservationsDetail),
        onRetry: reservations === undefined ? onRetryMembers : undefined,
      },
      ...waitlist,
      notification(
        reservations === undefined ? undefined : reservations + waiting,
        t(($) => $.schedule.cancelNotificationDescription),
      ),
    ];
  }
  const future = draft.scope === "this_and_future";
  if (mode === "instructor")
    return [
      {
        label: t(($) => $.schedule.instructor),
        value: `${currentInstructor ?? "—"} → ${instructorName ?? "—"}`,
        detail: future ? t(($) => $.schedule.scopes.this_and_future) : date,
      },
      {
        label: t(($) => $.schedule.impact.availability),
        value: !review
          ? t(($) => $.schedule.impact.availabilityPending)
          : review.blockers.length
            ? t(($) => $.schedule.impact.availabilityBlocked)
            : t(($) => $.schedule.impact.availabilityReady),
      },
      {
        label: t(($) => $.schedule.impact.program),
        value: t(($) => $.schedule.impact.programSame),
        detail: t(($) => $.schedule.impact.programDetail),
      },
      {
        ...notification(
          review?.notify_member_count ?? (future ? undefined : members),
          t(($) => $.schedule.notificationDescription),
        ),
        onRetry: draft.notify && !future && !review ? onRetryMembers : undefined,
      },
      ...scheduleWarnings(review, t),
    ];
  if (mode !== "edit") return [];
  const time = createDisplayDateTimeFormat({
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  });
  const when = (value: ScheduleSessionDraft, period: Interval | undefined) =>
    period
      ? [
          `${day(value.date, value.date !== initial.date || value !== draft)} ${time.format(new Date(period.starts_at))} - ${time.format(new Date(period.ends_at))}`,
          roomName(value.roomId),
        ]
          .filter(Boolean)
          .join(" · ")
      : "—";
  const moved = (["date", "time", "duration", "roomId"] as const).some(
    (key) => draft[key] !== initial[key],
  );
  return [
    {
      label: t(($) => $.schedule.impact.scope),
      value: !future
        ? t(($) => $.schedule.impact.oneSession, { date })
        : review?.sessions
          ? t(($) => $.schedule.impact.futureSessions, { count: review.sessions.length })
          : t(($) => $.schedule.scopes.this_and_future),
      detail:
        session.series?.kind === "single"
          ? undefined
          : t(($) => $.schedule.scopeHints.edit[draft.scope]),
    },
    {
      label: t(($) => $.schedule.impact.newTime),
      value: when(draft, interval),
      detail: moved
        ? t(($) => $.schedule.impact.previous, { value: when(initial, session) })
        : t(($) => $.schedule.impact.unchanged),
    },
    {
      label: t(($) => $.schedule.impact.members),
      value:
        members === undefined
          ? "—"
          : t(($) => $.schedule.impact.memberReservations, { count: members }),
      detail: future
        ? t(($) => $.schedule.impact.membersMoveFuture)
        : t(($) => $.schedule.impact.membersMove),
      onRetry: onRetryMembers,
    },
    // Members the preview adds are why it asks for a second look, so the count must be on screen.
    ...(draft.notify && review?.notify_member_count
      ? [
          notification(
            review.notify_member_count,
            t(($) => $.schedule.notificationDescription),
          ),
        ]
      : []),
    ...scheduleWarnings(review, t),
  ];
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

const sessionStart = (timezone: string | undefined) => {
  const when = createDisplayDateTimeFormat({
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (row: { interval: Interval }) => when.format(new Date(row.interval.starts_at));
};

function skippedSessions(
  skipped: SeriesMembershipImpact["skipped_sessions"],
  startsAt: (row: { interval: Interval }) => string,
  t: TFunction,
): Fact[] {
  if (!skipped.length) return [];
  return [
    {
      label: t(($) => $.schedule.impact.skipped),
      value: t(($) => $.schedule.impact.futureSessions, { count: skipped.length }),
      items: (["cancelled", "attendance_closed", "started"] as const).flatMap((reason) => {
        const rows = skipped.filter((row) => row.reason === reason);
        return rows.length
          ? [
              `${t(($) => $.schedule.impact.skippedReasons[reason], { count: rows.length })}: ${rows.map(startsAt).join(", ")}`,
            ]
          : [];
      }),
    },
  ];
}

/** Haftalık üyeliğin eklenmeden ya da bitirilmeden önceki sonucu; haftalar satırında açılır. */
export function membershipEffects(
  impact: SeriesMembershipImpact,
  name: string,
  timezone: string,
  t: TFunction,
): Fact[] {
  const adding = impact.action === "add";
  const startsAt = sessionStart(timezone);
  const first = impact.sessions[0];
  const held = impact.sessions.filter((row) => row.status === "kept").length;
  return [
    {
      label: t(($) => $.schedule.fixedGroup),
      value: name,
      detail:
        first &&
        t(($) => (adding ? $.scheduleRoster.weekly.starts : $.scheduleRoster.weekly.ends), {
          date: startsAt(first),
        }),
    },
    {
      label: t(($) =>
        adding ? $.scheduleRoster.weekly.places : $.scheduleRoster.weekly.cancelled,
      ),
      value: `${adding ? impact.reserved + held : impact.cancelled} / ${impact.sessions.length}`,
      detail: impact.blocked
        ? t(($) => $.scheduleRoster.weekly.blocked, { count: impact.blocked })
        : undefined,
    },
    {
      label: t(($) => $.scheduleRoster.weekly.weeks),
      value: "",
      hidden: impact.sessions.map((row) => ({
        id: row.session_id,
        label: startsAt(row),
        value:
          row.status === "reserve"
            ? t(($) => $.scheduleRoster.weekly.reserve, {
                occupied: row.occupied + 1,
                capacity: row.capacity,
              })
            : row.status === "blocked"
              ? row.reason
                ? t(($) => $.scheduleRoster.weekly.reasons[row.reason!])
                : t(($) => $.scheduleRoster.weekly.noPlace)
              : row.status === "cancel"
                ? t(($) => $.scheduleRoster.weekly.cancel)
                : t(($) => $.scheduleRoster.weekly.kept),
      })),
    },
    {
      label: t(($) => $.scheduleRoster.effect.right),
      value: impact.credits
        ? t(($) => (adding ? $.scheduleRoster.weekly.credits : $.scheduleRoster.weekly.returned), {
            count: impact.credits,
          })
        : "-",
      detail:
        adding && impact.reserved && !impact.credits
          ? t(($) => $.scheduleRoster.weekly.timed)
          : undefined,
    },
    ...skippedSessions(impact.skipped_sessions, startsAt, t),
  ];
}
