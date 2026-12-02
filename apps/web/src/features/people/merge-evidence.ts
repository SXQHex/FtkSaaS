import type { DocumentDirectoryPage, PersonView } from "@ftksaas/api-contracts";
import { BackendError } from "../../lib/backend";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { directoryDocuments, readDocumentDirectory } from "../documents/document-directory";
import { readMemberReservationPage } from "../member-profile/reservations";

type Person = Pick<PersonView, "id" | "display_name">;
type Acceptance = "accepted" | "pending" | "recorded" | "none";

async function readPages<T>(
  read: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>,
  collect: (items: T[]) => void,
  signal: AbortSignal,
) {
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await read(cursor);
    collect(page.items);
    cursor = page.next_cursor ?? undefined;
    if (cursor) {
      if (seen.has(cursor)) throw new Error("MERGE_EVIDENCE_CURSOR_REPEATED");
      seen.add(cursor);
    }
  } while (cursor);
}

async function reservationCount(scope: ClientScope, person: Person, context: AccountReadContext) {
  const ids = new Set<string>();
  await readPages(
    async (cursor) =>
      (await readMemberReservationPage(scope, person.id, cursor, "all", {}, context)).page,
    (items) => {
      for (const item of items) {
        if (ids.has(item.id)) throw new Error("MERGE_RESERVATION_REPEATED");
        ids.add(item.id);
      }
    },
    context.signal,
  );
  return ids.size;
}

type AcceptanceFacts = { required: boolean; missing: boolean; recorded: boolean };
async function documentAcceptance(
  scope: ClientScope,
  pair: readonly [Person, Person],
  context: AccountReadContext,
): Promise<[Acceptance | null, Acceptance | null]> {
  const documents = new Set<string>();
  let historyComplete = true;
  await readPages(
    async (cursor) => {
      const page = await readDocumentDirectory(scope, { view: "documents", cursor }, context);
      return { ...page, items: directoryDocuments(page) };
    },
    (items) => {
      for (const document of items) {
        if (!document.document_id) continue;
        if (document.acceptance_records === null) historyComplete = false;
        if (document.required_members || document.acceptance_records)
          documents.add(document.document_id);
      }
    },
    context.signal,
  );
  const [first, second] = pair;
  const facts = new Map<string, AcceptanceFacts>(
    pair.map(({ id }) => [id, { required: false, missing: false, recorded: false }]),
  );
  const names = new Set(pair.map((person) => person.display_name.trim().slice(0, 200)));
  for (const documentId of documents) {
    for (const query of names) {
      await readPages(
        (cursor) =>
          readDocumentDirectory(scope, { view: "acceptances", documentId, query, cursor }, context),
        (items: DocumentDirectoryPage["items"]) => {
          for (const item of items) {
            if (!("kind" in item) || (item.kind !== "requirement" && item.kind !== "history"))
              continue;
            const person = facts.get(item.person_id);
            if (!person) continue;
            if (item.kind === "requirement") {
              person.required = true;
              if (!item.accepted) person.missing = true;
            } else if (item.evidence_state === "recorded") person.recorded = true;
          }
        },
        context.signal,
      );
    }
  }
  const status = (person: Person): Acceptance | null => {
    const fact = facts.get(person.id);
    if (fact?.missing) return "pending";
    if (fact?.required) return "accepted";
    if (fact?.recorded) return "recorded";
    return historyComplete ? "none" : null;
  };
  return [status(first), status(second)];
}

function optional<T>(result: PromiseSettledResult<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  if (result.status === "fulfilled") return result.value;
  const error: unknown = result.reason;
  if (
    (error instanceof BackendError &&
      (error.code === "AUTH_REQUIRED" || error.code === "SESSION_REVOKED")) ||
    (error instanceof Error &&
      (error.message === "AUTH_REQUIRED" || error.message === "ACCOUNT_CHANGED"))
  )
    throw error;
  return null;
}

export async function readMergeEvidence(
  scope: ClientScope,
  pair: readonly [Person, Person],
  context: AccountReadContext,
) {
  const [first, second, documents] = await Promise.allSettled([
    reservationCount(scope, pair[0], context),
    reservationCount(scope, pair[1], context),
    documentAcceptance(scope, pair, context),
  ]);
  const states = optional(documents, context.signal);
  return {
    [pair[0].id]: { reservations: optional(first, context.signal), documents: states?.[0] ?? null },
    [pair[1].id]: {
      reservations: optional(second, context.signal),
      documents: states?.[1] ?? null,
    },
  };
}
