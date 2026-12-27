import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type {
  InstructorOffer,
  SessionView,
  PayTerms,
  AgreementVersionView,
  Operations,
} from "@ftksaas/api-contracts";
import { scopedBackend, type ClientScope, type AccountReadContext } from "../../lib/scoped-backend";
import { queryBackendRead } from "../../lib/backend";
import { getTemporal } from "../../lib/temporal";
import { readScheduleRange, readScheduleSession } from "../schedule/schedule-read";

export function sessionTime(timezone: string, s: { starts_at: string; ends_at: string }) {
  const fmt = createDisplayDateTimeFormat("tr-TR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  return fmt.formatRange(new Date(s.starts_at), new Date(s.ends_at));
}

type Filter = { person_id: string; session_id?: never } | { session_id: string; person_id?: never };
const common = (scope: ClientScope) => ({
  org_id: scope.orgId,
  center_id: scope.centerId,
  client_api_version: 1 as const,
});
export const offerKey = (s: ClientScope) =>
  ["instructor-offers", s.accountId, s.orgId, s.centerId] as const;

export async function readOffers(scope: ClientScope, filter: Filter, context?: AccountReadContext) {
  const backend = await scopedBackend(scope, undefined, context);
  const items: InstructorOffer[] = [];
  const ids = new Set<string>(),
    seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await queryBackendRead(
      backend,
      "instructor_offers_list_v1",
      {
        ...common(scope),
        request_id: uuidv7(),
        ...filter,
        page: { limit: 50, ...(cursor ? { cursor } : {}) },
      },
      context?.signal,
    );
    for (const row of page.items) {
      if (
        ids.has(row.id) ||
        !Number.isSafeInteger(row.version) ||
        row.version < 1 ||
        !["pending", "accepted", "declined", "superseded"].includes(row.state) ||
        !row.sessions.length ||
        new Set(row.sessions.map((s) => s.session_id)).size !== row.sessions.length ||
        row.sessions.some((s) => !(Date.parse(s.starts_at) < Date.parse(s.ends_at))) ||
        (filter.person_id && row.person_id !== filter.person_id) ||
        (filter.session_id && !row.sessions.some((s) => s.session_id === filter.session_id))
      )
        throw Error("OFFER_SCOPE");
      ids.add(z.uuid().parse(row.id));
      items.push(row);
    }
    cursor = page.next_cursor ?? undefined;
    if (cursor && seen.has(cursor)) throw Error("OFFER_CURSOR");
    if (cursor) seen.add(cursor);
    else if (items.length !== page.total_count) throw Error("OFFER_COUNT");
  } while (cursor);
  return items;
}

export function compatibleSession(base: SessionView, row: SessionView) {
  return (
    row.state === "planned" &&
    row.attendance_state === "open" &&
    row.format === base.format &&
    row.discipline_id === base.discipline_id &&
    (!base.center_id || !row.center_id || base.center_id === row.center_id)
  );
}
export async function offerDay(
  scope: ClientScope,
  base: SessionView,
  day: string,
  zone: string,
  ctx: AccountReadContext,
) {
  const T = await getTemporal();
  const date = T.PlainDate.from(day);
  const interval = {
    starts_at: date.toZonedDateTime(zone).toInstant().toString(),
    ends_at: date.add({ days: 1 }).toZonedDateTime(zone).toInstant().toString(),
  };
  const { entries } = await readScheduleRange(scope, interval, {}, ctx.signal, ctx);
  const rows: SessionView[] = [];
  for (const entry of entries) {
    if (
      entry.type !== "session" ||
      entry.session.id === base.id ||
      entry.session.format !== base.format ||
      entry.session.state !== "planned" ||
      (entry.item.discipline_id && entry.item.discipline_id !== base.discipline_id)
    )
      continue;
    const row = await readScheduleSession(scope, entry.session.id, true, ctx, {
      include_title: true,
    });
    if (compatibleSession(base, row)) rows.push(row);
  }
  return rows;
}

type Command =
  | "instructor_offer_send_v1"
  | "instructor_offer_decide_v1"
  | "session_assignment_set_v1";
type Intent<K extends Command> = {
  operation: K;
  scope: ClientScope;
  request: Omit<Operations[K]["request"], "request_id">;
};
export type OfferIntent =
  | Intent<"instructor_offer_send_v1">
  | Intent<"instructor_offer_decide_v1">
  | (Intent<"session_assignment_set_v1"> & { offerId: string });
function target(s: SessionView) {
  return { session_id: s.id, expected_version: s.version };
}
export function sendOffer(
  scope: ClientScope,
  base: SessionView,
  extra: SessionView[],
  personId: string,
  terms: PayTerms | AgreementVersionView,
  replace?: string,
): OfferIntent {
  const rows = [base, ...extra];
  const agreement = "terms" in terms ? terms : undefined;
  if (
    !z.uuid().safeParse(personId).success ||
    replace === personId ||
    new Set(rows.map((s) => s.id)).size !== rows.length ||
    (agreement &&
      (agreement.person_id !== personId ||
        agreement.center_id !== scope.centerId ||
        !agreement.published_at ||
        agreement.discipline_id !== base.discipline_id ||
        agreement.format !== base.format)) ||
    rows.some(
      (s) =>
        !compatibleSession(base, s) ||
        (s.center_id && s.center_id !== scope.centerId) ||
        (replace &&
          !s.assignments.some((a) => a.duty === "instructor" && a.person_id === replace)) ||
        (agreement &&
          (Date.parse(agreement.valid.starts_at) > Date.parse(s.starts_at) ||
            (agreement.valid.ends_at &&
              Date.parse(agreement.valid.ends_at) <= Date.parse(s.starts_at)))),
    )
  )
    throw Error("OFFER_INVALID");
  return {
    operation: "instructor_offer_send_v1",
    scope,
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      person_id: personId,
      sessions: [target(base), ...extra.map(target)],
      ...("terms" in terms ? { agreement_id: terms.id } : { terms }),
      ...(replace ? { replaces_person_id: replace } : {}),
    },
  };
}
export function decideOffer(
  scope: ClientScope,
  personId: string,
  offer: InstructorOffer,
  decision: "accept" | "decline",
): OfferIntent {
  if (offer.state !== "pending" || offer.person_id !== personId) throw Error("OFFER_INVALID");
  return {
    operation: "instructor_offer_decide_v1",
    scope,
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      person_id: personId,
      offer_id: offer.id,
      expected_version: offer.version,
      decision,
    },
  };
}
export function withdrawOffer(
  scope: ClientScope,
  session: SessionView,
  offer: InstructorOffer,
): OfferIntent {
  if (
    offer.state !== "pending" ||
    !offer.sessions.some((s) => s.session_id === session.id) ||
    session.assignments.some((a) => a.person_id === offer.person_id && a.duty === "instructor")
  )
    throw Error("OFFER_INVALID");
  return {
    operation: "session_assignment_set_v1",
    scope,
    offerId: offer.id,
    request: {
      ...common(scope),
      operation_key: uuidv7(),
      ...target(session),
      person_id: offer.person_id,
      duty: "instructor",
      state: "inactive",
    },
  };
}
export async function writeOffer(intent: OfferIntent) {
  const backend = await scopedBackend(intent.scope);
  const request_id = uuidv7();
  switch (intent.operation) {
    case "instructor_offer_send_v1":
      return backend.call(intent.operation, { ...intent.request, request_id });
    case "instructor_offer_decide_v1":
      return backend.call(intent.operation, { ...intent.request, request_id });
    case "session_assignment_set_v1":
      return backend.call(intent.operation, { ...intent.request, request_id });
  }
}
export async function readOfferReceipt(intent: OfferIntent) {
  const backend = await scopedBackend(intent.scope);
  const receipt = await backend.call("operation_status_get_v1", {
    org_id: intent.scope.orgId,
    request_id: uuidv7(),
    client_api_version: 1,
    key: intent.request.operation_key,
    operation: intent.operation,
  });
  if (
    receipt.key !== intent.request.operation_key ||
    receipt.operation !== intent.operation ||
    (receipt.result_reference && receipt.result_reference.type !== "sessions")
  )
    throw Error("OFFER_RECEIPT");
  return receipt;
}
export async function readOfferResult(intent: OfferIntent, id?: string) {
  const decision = intent.operation === "instructor_offer_decide_v1";
  const withdraw = intent.operation === "session_assignment_set_v1";
  const filter = decision
    ? { person_id: intent.request.person_id }
    : { session_id: withdraw ? intent.request.session_id : intent.request.sessions[0].session_id };
  const rows = await readOffers(intent.scope, filter);
  const row = rows.find((item) => item.id === (withdraw ? intent.offerId : id));
  if (
    !row ||
    row.person_id !== intent.request.person_id ||
    (decision &&
      (id !== intent.request.offer_id ||
        row.state !== (intent.request.decision === "accept" ? "accepted" : "declined"))) ||
    (withdraw && (id !== intent.request.session_id || row.state !== "superseded")) ||
    (!decision &&
      !withdraw &&
      (row.sessions.length !== intent.request.sessions.length ||
        !intent.request.sessions.every((s) =>
          row.sessions.some((r) => r.session_id === s.session_id),
        )))
  )
    throw Error("OFFER_READBACK");
  return row;
}
