import { beforeEach, expect, it, vi } from "vitest";
import type { SeriesMembershipImpact } from "@ftksaas/api-contracts";
const call = vi.hoisted(() => vi.fn());
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: vi.fn(async () => ({ call })) }));
import {
  membershipIntent,
  previewMembership,
  readMembershipResult,
  sameMembershipOutcome,
} from "./group-membership";
const id = (n: number) => `019a7b00-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(2), orgId: id(3), centerId: id(4) };
const interval = { starts_at: "2026-11-16T09:00:00Z", ends_at: "2026-11-16T10:00:00Z" };
const session = { id: id(8), class_id: id(9), ...interval };
const preview = (impact: Partial<SeriesMembershipImpact> = {}) => ({
  id: id(20),
  token: "synthetic",
  scope_hash: "synthetic",
  dependencies: { versions: [], policy_hashes: [], permission_hash: "synthetic" },
  effects: [],
  blockers: [],
  expires_at: "2026-11-16T08:00:00Z",
  series_membership: {
    action: "add" as const,
    person_id: id(5),
    program_id: id(10),
    class_id: id(9),
    notify_member: true,
    sessions: [
      {
        session_id: id(8),
        interval,
        status: "reserve" as const,
        capacity: 9,
        occupied: 1,
        credits: 1,
      },
    ],
    skipped_sessions: [],
    reserved: 1,
    cancelled: 0,
    blocked: 0,
    credits: 1,
    ...impact,
  },
});
const list = (memberships: { program_id: string; ends_at: string | null }[]) => ({
  items: memberships.length
    ? [
        {
          entity: { type: "people", id: id(5) },
          current: null,
          group_student: {
            person_id: id(5),
            display_name: "Örnek kişi",
            reservations: [],
            weekly_memberships: memberships.map((row) => ({
              id: id(30),
              starts_at: interval.starts_at,
              booking_category: null,
              ...row,
            })),
          },
        },
      ]
    : [],
  next_cursor: null,
  as_of: interval.starts_at,
});
beforeEach(() => call.mockReset());

it("accepts only a preview of the requested person, action and notice", async () => {
  const change = { action: "add" as const, personId: id(5), notify: true };
  call.mockResolvedValue(preview());
  await expect(previewMembership(scope, session.id, change)).resolves.toMatchObject({ id: id(20) });
  for (const wrong of [
    { person_id: id(6) },
    { action: "remove" as const },
    { notify_member: false },
  ]) {
    call.mockResolvedValue(preview(wrong));
    await expect(previewMembership(scope, session.id, change)).rejects.toThrow();
  }
});

it("asks again when a week changes, not when another member takes a place", () => {
  const [row] = preview().series_membership.sessions;
  expect(sameMembershipOutcome(preview(), preview({ sessions: [{ ...row!, occupied: 4 }] }))).toBe(
    true,
  );
  expect(
    sameMembershipOutcome(
      preview(),
      preview({ sessions: [{ ...row!, status: "blocked", reason: "CAPACITY_FULL", credits: 0 }] }),
    ),
  ).toBe(false);
});

it("confirms joining and leaving from the open membership of the same program", async () => {
  const add = membershipIntent(scope, session, "Örnek kişi", preview());
  const remove = membershipIntent(scope, session, "Örnek kişi", preview({ action: "remove" }));
  call.mockResolvedValue(list([{ program_id: id(10), ends_at: null }]));
  await expect(readMembershipResult(add)).resolves.toMatchObject({ action: "add" });
  await expect(readMembershipResult(remove)).rejects.toThrow("SCHEDULE_GROUP_RESULT_UNAVAILABLE");
  for (const rows of [[], [{ program_id: id(11), ends_at: null }]]) {
    call.mockResolvedValue(list(rows));
    await expect(readMembershipResult(remove)).resolves.toMatchObject({ action: "remove" });
    await expect(readMembershipResult(add)).rejects.toThrow("SCHEDULE_GROUP_RESULT_UNAVAILABLE");
  }
});
