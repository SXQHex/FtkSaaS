import type { Operations, PageRead, PageReadResult } from "@ftksaas/api-contracts";
import { BackendError, callPageReads, openEnvelope } from "./backend";
import { scopedBackend, type AccountReadContext, type ClientScope } from "./scoped-backend";

type PageReadOperation = PageRead["operation"];
interface PendingRead {
  read: PageRead;
  signal: AbortSignal;
  retried: boolean;
  /** Buluşacağı başka okuma çıkmazsa toplu istek yerine kendi adresinden okunur. */
  aloneDirectly?: boolean;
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
  aloneDirectly = false,
): Promise<Operations[K]["response"]["data"]> {
  return new Promise((resolve, reject) => {
    enqueue(scope, context.client, {
      read: { operation, request } as PageRead,
      signal: context.signal,
      retried: false,
      aloneDirectly,
      resolve: (data) => resolve(data as Operations[K]["response"]["data"]),
      reject,
    });
  });
}

// The published PageRead list; the type keeps it complete when the contract grows.
const gatheredOperations: Record<PageReadOperation, true> = {
  account_get_v1: true,
  organizations_list_v1: true,
  centers_list_v1: true,
  roles_list_v1: true,
  subscription_get_v1: true,
  settings_get_v1: true,
  settings_catalog_get_v1: true,
  policies_get_v1: true,
  disciplines_list_v1: true,
  people_list_v1: true,
  person_get_v1: true,
  calendar_get_v1: true,
  session_get_v1: true,
  reservation_list_v1: true,
  attendance_get_v1: true,
  products_list_v1: true,
  products_management_list_v1: true,
  finance_get_v1: true,
  management_state_get_v1: true,
  notifications_list_v1: true,
};

function gathers(operation: string, request: object) {
  // The source refuses the whole request when this selector travels with others.
  return (
    Object.hasOwn(gatheredOperations, operation) &&
    !("operation" in request && request.operation === "waitlist_join_v1")
  );
}

/**
 * Query okuyucusu için `scopedBackend`: aynı anda başlayan hızlı okumalar tek istekte gider, diğerleri
 * tek başına. Bağlamı olmayan okuma (komut hazırlığı, yazma sonrası yeniden okuma) hiç toplanmaz.
 */
export async function gatheringBackend(
  scope: Pick<ClientScope, "accountId">,
  signal?: AbortSignal,
  context?: AccountReadContext,
): Promise<Awaited<ReturnType<typeof scopedBackend>>> {
  const backend = await scopedBackend(scope, signal, context);
  if (!context) return backend;
  const call: typeof backend.call = (operation, request) =>
    gathers(operation, request)
      ? (readTogether(
          scope,
          operation as PageReadOperation,
          request as Operations[PageReadOperation]["request"],
          context,
          true,
        ) as ReturnType<typeof backend.call<typeof operation>>)
      : backend.call(operation, request);
  const read: typeof backend.read = (operation, request, requestSignal) =>
    gathers(operation, request)
      ? call(operation, request)
      : backend.read(operation, request, requestSignal);
  return { ...backend, call, read };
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
    const [first] = live;
    if (live.length === 1 && first?.aloneDirectly) {
      const backend = await scopedBackend(scope, undefined, { client, signal: first.signal });
      first.resolve(await backend.call(first.read.operation, first.read.request));
      return;
    }
    const backend = await scopedBackend(scope, undefined, { client, signal });
    const results = await callPageReads(
      (operation, request) => backend.call(operation, request),
      live.map(({ read }) => read),
    );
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
