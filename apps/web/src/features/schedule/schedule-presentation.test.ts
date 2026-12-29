import type { Preview, SessionView } from "@ftksaas/api-contracts";
import type { TFunction } from "i18next";
import { expect, it } from "vitest";
import { totalBinds } from "../../lib/booking-categories";
import {
  scheduleImpact,
  scheduleSessionDraft,
  scheduleWarnings,
  withoutReplacedCancellations,
} from "./schedule-presentation";
import type { ScheduleEvent } from "./schedule-view";
import { scheduleInterval } from "./schedule-time";

it("shows the real local end time of a session that crosses a clock change", async () => {
  const timezone = "America/New_York";
  const session = {
    starts_at: "2027-03-13T06:30:00Z",
    ends_at: "2027-03-13T07:30:00Z",
    assignments: [],
    capacity: { total: 10 },
  } as unknown as SessionView;
  const initial = await scheduleSessionDraft(session, null, timezone);
  const draft = { ...initial, date: "2027-03-14", offset: "" };
  const facts = scheduleImpact(
    {
      mode: "edit",
      session,
      draft,
      initial,
      roomName: () => undefined,
      interval: await scheduleInterval(timezone, draft.date, draft.time, 60),
      timezone,
    },
    ((_: unknown, values?: { value?: string }) => values?.value ?? "") as unknown as TFunction,
  );
  expect(facts[1]?.value).toMatch(/01:30 - 03:30$/);
  expect(facts[1]?.detail).toMatch(/01:30 - 02:30$/);
});

it("reports a small room and hours outside the instructor's week, and nothing otherwise", () => {
  const t = ((_: unknown, values?: { room?: number }) =>
    values?.room ?? "") as unknown as TFunction;
  const review = (item: object) => ({ sessions: [item] }) as unknown as Preview;
  expect(scheduleWarnings(review({}), t)).toEqual([]);
  expect(scheduleWarnings(review({ outside_weekly_hours: [] }), t)).toEqual([]);
  expect(scheduleWarnings(review({ outside_weekly_hours: ["a"] }), t)).toHaveLength(1);
  expect(
    scheduleWarnings(review({ room_warning: { room_capacity: 5, held: 6, total: 8 } }), t)[0],
  ).toMatchObject({ detail: 5 });
});

it("shows how many members an edit notifies once the preview has counted them", async () => {
  const session = {
    starts_at: "2027-03-01T06:30:00Z",
    ends_at: "2027-03-01T07:30:00Z",
    assignments: [],
    capacity: { total: 10 },
  } as unknown as SessionView;
  const initial = await scheduleSessionDraft(session, null, "UTC");
  const values = (notify: boolean, review?: object) =>
    scheduleImpact(
      {
        mode: "edit",
        session,
        draft: { ...initial, notify },
        initial,
        members: 2,
        review: review as Preview | undefined,
        roomName: () => undefined,
      },
      ((_: unknown, options?: { count?: number }) => options?.count ?? "") as unknown as TFunction,
    ).map(({ value }) => value);
  const review = { effects: [], sessions: [{}], notify_member_count: 5 };
  expect(values(true, review)).toContain(5);
  expect(values(false, review)).not.toContain(5);
});

it("keeps the total only while it is lower than the category limits together", () => {
  const categories = { leader: 8, follower: 7 };
  expect(totalBinds({ total: 12, categories })).toBe(true);
  expect(totalBinds({ total: 15, categories })).toBe(false);
  expect(totalBinds({ total: 12 })).toBe(false);
});

it("gives a cancelled session's place to a later one only in the same room and time", () => {
  const event = (id: string, state: string, room: string | null, from = 9, to = from + 1) =>
    ({
      id,
      state,
      room: "Salon",
      roomIds: room ? [room] : [],
      start: new Date(Date.UTC(2026, 10, 16, from)).toISOString(),
      end: new Date(Date.UTC(2026, 10, 16, to)).toISOString(),
    }) as ScheduleEvent;
  const shown = (...events: ScheduleEvent[]) =>
    withoutReplacedCancellations(events).map(({ id }) => id);
  const cancelled = event("a", "cancelled", "Salon A");
  expect(shown(cancelled, event("b", "planned", "Salon A"))).toEqual(["b"]);
  expect(shown(cancelled, event("b", "cancelled", "Salon A"))).toEqual(["b"]);
  expect(shown(cancelled, event("b", "planned", "Salon B"))).toEqual(["a", "b"]);
  expect(shown(cancelled, event("b", "planned", "Salon A", 10))).toEqual(["a", "b"]);
  expect(shown(event("a", "cancelled", null), event("b", "planned", null))).toEqual(["a", "b"]);
});
