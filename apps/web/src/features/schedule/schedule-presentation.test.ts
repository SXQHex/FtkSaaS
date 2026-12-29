import type { Preview, SessionView } from "@ftksaas/api-contracts";
import type { TFunction } from "i18next";
import { expect, it } from "vitest";
import { scheduleImpact, scheduleSessionDraft, scheduleWarnings } from "./schedule-presentation";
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
