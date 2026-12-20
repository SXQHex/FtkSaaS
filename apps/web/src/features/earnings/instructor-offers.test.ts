import { beforeEach, expect, it, vi } from "vitest";
import type { InstructorOffer, SessionView } from "@ftksaas/api-contracts";
import {
  decideOffer,
  sendOffer,
  withdrawOffer,
  readOfferResult,
  readOffers,
  readOfferReceipt,
  writeOffer,
} from "./instructor-offers";

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call }) }));
beforeEach(() => call.mockReset());
const id = (n: number) => "019a7b00-0000-7000-8000-00000000000" + n;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };
const person = id(4);
const interval = { starts_at: "2026-12-23T12:00:00Z", ends_at: "2026-12-23T13:00:00Z" };
const session: SessionView = {
  id: id(5),
  class_id: null,
  center_id: scope.centerId,
  discipline_id: id(6),
  version: 3,
  format: "group",
  ...interval,
  assignments: [],
  attendance_state: "open",
  state: "planned",
  capacity: {
    held: 0,
    total: 12,
    remaining: 12,
    room_capacity: null,
    category_held: null,
    category_remaining: null,
  },
};
const offer: InstructorOffer = {
  id: id(7),
  version: 1,
  state: "pending",
  person_id: person,
  replaces_person_id: null,
  format: session.format,
  discipline_id: session.discipline_id,
  terms: {
    currency: "TRY",
    model: "per_person",
    components: [{ kind: "per_person", amount_minor: "500" }],
    minimum_minor: "2000",
    room_fee: { kind: "free", order: "after_instructor_share" },
  },
  sessions: [
    {
      session_id: session.id,
      ...interval,
      room_ids: [],
      capacity: 12,
      class_id: null,
      origin_class_assignment_id: null,
    },
  ],
  created_at: interval.starts_at,
  decided_at: null,
  agreement_id: null,
};
const page = { items: [offer], next_cursor: null, total_count: 1 };
it("sends one finite set of versioned compatible sessions with pay terms and one key across retries", async () => {
  const extra = { ...session, id: id(8), version: 4 };
  const intent = sendOffer(scope, session, [extra], person, offer.terms);
  await writeOffer(intent);
  await writeOffer(intent);
  expect(call.mock.calls[0]![1]).toMatchObject({
    terms: offer.terms,
    person_id: person,
    sessions: [
      { session_id: session.id, expected_version: 3 },
      { session_id: extra.id, expected_version: 4 },
    ],
    operation_key: call.mock.calls[1]![1].operation_key,
  });
  expect(call.mock.calls[0]![1].request_id).not.toEqual(call.mock.calls[1]![1].request_id);
  expect(() => sendOffer(scope, session, [session], person, offer.terms)).toThrow();
  expect(() =>
    sendOffer(scope, session, [{ ...extra, center_id: id(9) }], person, offer.terms),
  ).toThrow();
  expect(() =>
    sendOffer(scope, session, [{ ...extra, discipline_id: id(9) }], person, offer.terms),
  ).toThrow();
  call.mockResolvedValue(page);
  await expect(readOfferResult(intent, offer.id)).rejects.toThrow("OFFER_READBACK");
});
it("checks every page, recipient, repeated cursor and total before showing offers", async () => {
  const second = { ...offer, id: id(8) };
  const first = { ...page, next_cursor: "more", total_count: 2 };
  const read = () => readOffers(scope, { person_id: person });
  call
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...page, items: [second], total_count: 2 });
  await expect(read()).resolves.toEqual([offer, second]);
  expect(call.mock.calls[1]![1]).toMatchObject({ person_id: person, page: { cursor: "more" } });
  call.mockResolvedValueOnce({ ...page, items: [{ ...offer, person_id: id(9) }] });
  await expect(read()).rejects.toThrow("OFFER_SCOPE");
  call.mockResolvedValueOnce(first).mockResolvedValueOnce({ ...first, items: [second] });
  await expect(read()).rejects.toThrow("OFFER_CURSOR");
  call.mockResolvedValueOnce({ ...page, total_count: 2 });
  await expect(read()).rejects.toThrow("OFFER_COUNT");
});
it("requires the recipient, pending version, exact receipt and actual decision", async () => {
  expect(() => decideOffer(scope, id(8), offer, "accept")).toThrow();
  expect(() => decideOffer(scope, person, { ...offer, state: "declined" }, "accept")).toThrow();
  const intent = decideOffer(scope, person, offer, "accept");
  call.mockResolvedValueOnce({ key: "wrong", operation: intent.operation });
  await expect(readOfferReceipt(intent)).rejects.toThrow("OFFER_RECEIPT");
  call.mockResolvedValueOnce(page);
  await expect(readOfferResult(intent, offer.id)).rejects.toThrow("OFFER_READBACK");
  call.mockResolvedValueOnce({ ...page, items: [{ ...offer, state: "accepted", version: 2 }] });
  await expect(readOfferResult(intent, offer.id)).resolves.toMatchObject({ state: "accepted" });
});
it("withdraws only a pending offer linked to this session and protects active duties", async () => {
  expect(() => withdrawOffer(scope, { ...session, id: id(9) }, offer)).toThrow();
  expect(() =>
    withdrawOffer(
      scope,
      { ...session, assignments: [{ person_id: person, duty: "instructor" }] },
      offer,
    ),
  ).toThrow();
  const intent = withdrawOffer(scope, session, offer);
  expect(intent.request).toMatchObject({
    state: "inactive",
    session_id: session.id,
    expected_version: session.version,
  });
  call.mockResolvedValueOnce({ ...page, items: [{ ...offer, state: "superseded", version: 2 }] });
  await expect(readOfferResult(intent, session.id)).resolves.toMatchObject({ state: "superseded" });
});
