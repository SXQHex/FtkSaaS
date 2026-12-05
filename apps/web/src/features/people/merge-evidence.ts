import type {
  AuditView,
  DocumentDirectoryPage,
  EntitlementView,
  PersonView,
} from "@ftksaas/api-contracts";
import { z } from "zod";
import { BackendError } from "../../lib/backend";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { readAudit } from "../audit/audit-read";
import { directoryDocuments, readDocumentDirectory } from "../documents/document-directory";
import {
  readProfileCatalog,
  readProfilePaymentPage,
  readProfileRights,
} from "../member-profile/profile-read";
import { readMemberReservationPage } from "../member-profile/reservations";
import { personHistoryIds } from "./people";

type Person = Pick<PersonView, "id" | "display_name" | "linked_person_ids">;
type Acceptance = "accepted" | "pending" | "recorded" | "none";
type Creator = Pick<AuditView, "actor_display" | "created_at">;

async function readPages<T>(
  read: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>,
  collect: (items: T[]) => boolean | void,
  signal: AbortSignal,
) {
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await read(cursor);
    if (collect(page.items) === false) return;
    cursor = page.next_cursor ?? undefined;
    if (cursor) {
      if (seen.has(cursor)) throw new Error("MERGE_EVIDENCE_CURSOR_REPEATED");
      seen.add(cursor);
    }
  } while (cursor);
}

async function reservationCount(scope: ClientScope, person: Person, context: AccountReadContext) {
  const ids = new Set<string>();
  for (const id of personHistoryIds(person)) {
    await readPages(
      async (cursor) =>
        (await readMemberReservationPage(scope, id, cursor, "all", {}, context)).page,
      (items) => {
        for (const item of items) {
          if (ids.has(item.id)) throw new Error("MERGE_RESERVATION_REPEATED");
          ids.add(item.id);
        }
      },
      context.signal,
    );
  }
  return ids.size;
}

async function readCreator(
  scope: ClientScope,
  personId: string,
  context: AccountReadContext,
): Promise<Creator | null> {
  let creator: Creator | null = null;
  await readPages(
    (cursor) =>
      readAudit(
        scope,
        { query: personId, module: "M03", result: "recorded", period: "all", cursor },
        context,
      ),
    (items) => {
      const creation = items.find(
        (row) =>
          row.action === "person_create_v1" &&
          row.subject.type === "people" &&
          row.subject.id === personId,
      );
      if (!creation) return;
      creator = {
        actor_display: z.string().trim().min(1).parse(creation.actor_display),
        created_at: creation.created_at,
      };
      return false;
    },
    context.signal,
  );
  return creator;
}

async function readPaymentEvidence(
  scope: ClientScope,
  personId: string,
  context: AccountReadContext,
) {
  const labels = new Map<string, string>();
  const seen = new Set<string>();
  let snapshot: string | undefined;
  const [history] = await Promise.allSettled([
    readPages(
      async (cursor) => {
        const page = await readProfilePaymentPage(scope, personId, cursor, context);
        if (page?.status !== "available") throw new Error("MERGE_PAYMENT_HISTORY_UNAVAILABLE");
        const asOf = z.iso.datetime({ offset: true }).parse(page.as_of);
        if (snapshot && asOf !== snapshot) throw new Error("MERGE_PAYMENT_HISTORY_CHANGED");
        snapshot = asOf;
        return page;
      },
      (items) => {
        for (const item of items) {
          const key = `${item.kind}:${item.id}`;
          if (seen.has(key)) throw new Error("MERGE_PAYMENT_REPEATED");
          seen.add(key);
          // The same authorized history identifies older sales by their original ID.
          if (item.kind === "package_sale" && item.label) labels.set(item.id, item.label);
        }
      },
      context.signal,
    ).then(() => seen.size),
  ]);
  return { count: optional(history, context.signal), labels };
}

function packageLabels(
  rights: EntitlementView[],
  catalog: ReadonlyMap<string, string>,
  history?: ReadonlyMap<string, string>,
) {
  return rights.map((right) => ({
    name:
      (right.product_version_id && catalog.get(right.product_version_id)) ||
      history?.get(right.sale_id) ||
      null,
    kind: right.kind,
    state: right.state,
    available: right.available,
  }));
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
  const [
    first,
    second,
    documents,
    firstRights,
    secondRights,
    firstCreator,
    secondCreator,
    firstPayments,
    secondPayments,
  ] = await Promise.allSettled([
    reservationCount(scope, pair[0], context),
    reservationCount(scope, pair[1], context),
    documentAcceptance(scope, pair, context),
    readProfileRights(scope, pair[0].id, undefined, context),
    readProfileRights(scope, pair[1].id, undefined, context),
    readCreator(scope, pair[0].id, context),
    readCreator(scope, pair[1].id, context),
    readPaymentEvidence(scope, pair[0].id, context),
    readPaymentEvidence(scope, pair[1].id, context),
  ]);
  const rights = [optional(firstRights, context.signal), optional(secondRights, context.signal)];
  const paymentHistory = [
    optional(firstPayments, context.signal),
    optional(secondPayments, context.signal),
  ];
  const [catalogResult] = await Promise.allSettled([
    rights.some((rows) => rows?.length) ? readProfileCatalog(scope, context) : Promise.resolve([]),
  ]);
  const catalog = new Map(
    optional(catalogResult, context.signal)?.map((row) => [row.version_id, row.terms.name]),
  );
  const [firstPackages, secondPackages] = rights.map((rows, index) =>
    rows ? packageLabels(rows, catalog, paymentHistory[index]?.labels) : null,
  );
  const states = optional(documents, context.signal);
  return {
    [pair[0].id]: {
      reservations: optional(first, context.signal),
      documents: states?.[0] ?? null,
      packages: firstPackages,
      creator: optional(firstCreator, context.signal),
      payments: paymentHistory[0]?.count ?? null,
    },
    [pair[1].id]: {
      reservations: optional(second, context.signal),
      documents: states?.[1] ?? null,
      packages: secondPackages,
      creator: optional(secondCreator, context.signal),
      payments: paymentHistory[1]?.count ?? null,
    },
  };
}
