import { v7 as uuidv7 } from "uuid";
import type { Operations, PageRead, PageReadResult } from "@ftksaas/api-contracts";
import { BackendError, openEnvelope } from "./backend";
import { scopedBackend, type AccountReadContext, type ClientScope } from "./scoped-backend";

type PageReadOperation = PageRead["operation"];
interface PendingRead {
  read: PageRead;
  signal: AbortSignal;
  retried: boolean;
  resolve: (data: unknown) => void;
  reject: (error: unknown) => void;
}
interface Batch {
  scope: Pick<ClientScope, "accountId">;
  client: AccountReadContext["client"];
  pending: PendingRead[];
}

/** Kaynağın tek istekte kabul ettiği en çok okuma. */
const readLimit = 20;
/** Aynı çizimde başlayan okumaların buluşması için beklenen süre. */
const gatherTime = 5;
const batches = new Map<string, Batch>();

/**
 * Aynı anda istenen hızlı okumaları tek istekte toplar. Her okuma kendi yetki kararını ve sonucunu
 * korur; birinin reddi diğerlerini etkilemez.
 */
export function readTogether<K extends PageReadOperation>(
  scope: Pick<ClientScope, "accountId">,
  operation: K,
  request: Operations[K]["request"],
  context: AccountReadContext,
): Promise<Operations[K]["response"]["data"]> {
  return new Promise((resolve, reject) => {
    enqueue(scope, context.client, {
      read: { operation, request } as PageRead,
      signal: context.signal,
      retried: false,
      resolve: (data) => resolve(data as Operations[K]["response"]["data"]),
      reject,
    });
  });
}

function enqueue(
  scope: Pick<ClientScope, "accountId">,
  client: AccountReadContext["client"],
  read: PendingRead,
) {
  let batch = batches.get(scope.accountId);
  if (batch && (batch.client !== client || batch.pending.length === readLimit)) batch = undefined;
  if (!batch) {
    const opened: Batch = { scope: { accountId: scope.accountId }, client, pending: [] };
    batch = opened;
    batches.set(scope.accountId, opened);
    setTimeout(() => {
      if (batches.get(scope.accountId) === opened) batches.delete(scope.accountId);
      void send(opened);
    }, gatherTime);
  }
  batch.pending.push(read);
}

async function send({ scope, client, pending }: Batch) {
  const live = pending.filter((entry) => {
    if (entry.signal.aborted) entry.reject(entry.signal.reason);
    return !entry.signal.aborted;
  });
  if (!live.length) return;
  try {
    const signal = new AbortController().signal;
    const { results } = await (
      await scopedBackend(scope, undefined, { client, signal })
    ).call("page_reads_get_v1", {
      client_api_version: 1,
      request_id: uuidv7(),
      reads: live.map(({ read }) => read) as Operations["page_reads_get_v1"]["request"]["reads"],
    });
    if (
      results.length !== live.length ||
      live.some(({ read }, index) => results[index]?.operation !== read.operation)
    )
      throw new BackendError();
    live.forEach((entry, index) => settle(scope, client, entry, results[index]!));
  } catch (error) {
    for (const entry of live) entry.reject(error);
  }
}

function settle(
  scope: Pick<ClientScope, "accountId">,
  client: AccountReadContext["client"],
  entry: PendingRead,
  { result }: PageReadResult,
) {
  try {
    entry.resolve(openEnvelope(result));
  } catch (error) {
    // Kaynak, süresi yetmeyen okumayı hiç başlatmadan geri verir; o okuma bir kez daha istenir.
    if (
      !entry.retried &&
      !entry.signal.aborted &&
      error instanceof BackendError &&
      error.code === "TEMPORARY_FAILURE"
    )
      enqueue(scope, client, { ...entry, retried: true });
    else entry.reject(error);
  }
}
