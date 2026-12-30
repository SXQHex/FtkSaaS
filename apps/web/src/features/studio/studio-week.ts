import type { Interval } from "@ftksaas/api-contracts";
import type { ScheduleReadItem } from "../schedule/schedule-read";

type SessionEntry = Extract<ScheduleReadItem, { type: "session" }>;

function addTo(index: Map<string, Set<string>>, key: string, id: string) {
  const values = index.get(key) ?? new Set<string>();
  values.add(id);
  index.set(key, values);
}

// Calendar pages include sessions overlapping the boundary. Count each session
// in the center week in which it starts. A session duty is not a class grant.
export function studioWeek(interval: Interval, entries: ScheduleReadItem[]) {
  const start = Date.parse(interval.starts_at);
  const end = Date.parse(interval.ends_at);
  let hasSession = false;
  const instructors = new Map<string, Set<string>>();
  const classes = new Map<string, Map<string, SessionEntry>>();
  const teaching = new Map<string, Set<string>>();
  const teachers = new Map<string, Set<string>>();
  const rooms = new Map<string, Set<string>>();
  const roomSessions = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (entry.type !== "session") continue;
    const { session, item } = entry;
    const time = Date.parse(session.starts_at);
    if (session.state === "cancelled" || time < start || time >= end) continue;
    hasSession = true;
    const lesson = session.class_id;
    for (const resource of item.resources ?? []) {
      if (resource.kind !== "room") continue;
      addTo(roomSessions, resource.id, session.id);
      if (lesson) addTo(rooms, resource.id, lesson);
    }
    if (lesson) {
      const sessions = classes.get(lesson) ?? new Map<string, SessionEntry>();
      sessions.set(session.id, entry);
      classes.set(lesson, sessions);
    }
    for (const assignment of session.assignments) {
      if (assignment.duty !== "instructor") continue;
      addTo(instructors, assignment.person_id, session.id);
      if (lesson) {
        addTo(teaching, assignment.person_id, lesson);
        addTo(teachers, lesson, assignment.person_id);
      }
    }
  }
  return { hasSession, instructors, classes, teaching, teachers, rooms, roomSessions };
}
export type StudioWeek = ReturnType<typeof studioWeek>;
