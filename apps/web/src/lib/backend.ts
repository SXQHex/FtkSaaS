import type {
  Operations,
  PageRead,
  PageReadResult,
  PlanLimitRejection,
  SafeError,
} from "@ftksaas/api-contracts";
import type { RuntimeOperationName } from "@ftksaas/api-contracts/runtime";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { getSupabaseClient } from "./supabase";
import { requireSupabasePublishableKey, requireSupabaseUrl } from "./public-config";

// Keep each published request variant intact when preparing a command.
export type WithoutRequestId<T> = T extends unknown ? Omit<T, "request_id"> : never;

const planLimitValue = z.number().int().nonnegative().safe().optional();
const planLimitRejection = z.strictObject({
  key: z.enum([
    "active_students",
    "centers",
    "rooms",
    "disciplines",
    "instructors",
    "max_export_bytes",
    "freeze_days",
    "retained_resources",
  ]),
  unit: z.enum(["count", "bytes", "days"]).optional(),
  usage: planLimitValue,
  threshold: planLimitValue,
}) satisfies z.ZodType<PlanLimitRejection>;

export function parsePlanLimitRejection(value: unknown): PlanLimitRejection | undefined {
  return value === undefined ? undefined : planLimitRejection.safeParse(value).data;
}

export class BackendError extends Error {
  readonly code: SafeError["code"] | "TRANSPORT_ERROR";
  readonly retryable: boolean;
  readonly traceId?: string;
  readonly planLimit?: PlanLimitRejection;

  constructor(error?: SafeError) {
    super(error?.code ?? "TRANSPORT_ERROR");
    this.code = error?.code ?? "TRANSPORT_ERROR";
    this.retryable = error?.retryable ?? true;
    this.traceId = error?.trace_id;
    if (error?.code === "PLAN_LIMIT_REACHED")
      this.planLimit = parsePlanLimitRejection(error.plan_limit);
  }
}

/** Kaynak o an yanıt veremedi: süre aşımı, kesinti veya ağ. Yetki ve doğrulama retleri kalıcıdır. */
export const isTemporaryFailure = (error: unknown) =>
  error instanceof BackendError &&
  ["TEMPORARY_FAILURE", "SERVICE_UNAVAILABLE", "TRANSPORT_ERROR"].includes(error.code);

/** Geçici hatada okuma, kaynak yinelenebilir diyorsa bir kez ve toparlanma payı bırakılarak yinelenir. */
export const isRepeatableRead = (error: unknown) =>
  error instanceof BackendError && error.retryable && isTemporaryFailure(error);
/** Geçici hatada doğrulanmış eski içerik ekranda kalabilir; kalıcı ret ve doğrulama hatası onu gizler. */
export const keepsReadContent = (read: { data: unknown; error: unknown }) =>
  read.data !== undefined && (!read.error || isTemporaryFailure(read.error));
export const temporaryRetryDelay = 2_000;
/** Query katmanının tek otomatik denemesi; kalıcı ret ve doğrulama hatası yinelenmez. */
export const temporaryReadRetry = {
  retry: (count: number, error: unknown) => count < 1 && isRepeatableRead(error),
  retryDelay: temporaryRetryDelay,
};

export function createBackend(config: {
  functionsUrl: string;
  publishableKey: string;
  getAccessToken: () => Promise<string | null>;
}) {
  async function post(path: string, request: { request_id: string }, options?: RequestInit) {
    options?.signal?.throwIfAborted();
    const token = await config.getAccessToken();
    options?.signal?.throwIfAborted();
    if (!token)
      throw new BackendError({
        code: "AUTH_REQUIRED",
        retryable: false,
        trace_id: request.request_id,
      });
    return fetch(`${config.functionsUrl.replace(/\/$/, "")}/${path}`, {
      ...options,
      method: "POST",
      body: JSON.stringify(request),
      credentials: "omit",
      headers: {
        apikey: config.publishableKey,
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
    });
  }
  async function readOperation<K extends keyof Operations & RuntimeOperationName>(
    operation: K,
    request: Operations[K]["request"],
    signal?: AbortSignal,
  ): Promise<Operations[K]["response"]["data"]> {
    const data = await readEnvelope(
      await post(operation, request, signal ? { signal } : undefined),
      signal,
    );
    // The published contract provides the type for generic calls. Consumers of
    // critical data validate the fields they rely on at their feature boundary.
    return data as Operations[K]["response"]["data"];
  }
  return {
    // Only opt-in query readers take an AbortSignal. Native writes and operation
    // receipts still use call() and preserve their idempotency/recovery rules.
    async read<K extends keyof Operations & RuntimeOperationName>(
      operation: K,
      request: Operations[K]["request"],
      signal?: AbortSignal,
    ): Promise<Operations[K]["response"]["data"]> {
      return readOperation(operation, request, signal);
    },
    async call<K extends keyof Operations & RuntimeOperationName>(
      operation: K,
      request: Operations[K]["request"],
    ): Promise<Operations[K]["response"]["data"]> {
      return readOperation(operation, request);
    },
    downloadInvoice(request: Operations["organization_invoice_file_get_v1"]["request"]) {
      return post("organization_invoice_file_get_v1?download=original", request, {
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(30_000),
      });
    },
  };
}

// Keep un-cancelled standalone domain reads and native command validation
// compatible. Only Query-owned reads opt into transport cancellation.
export function queryBackendRead<K extends keyof Operations & RuntimeOperationName>(
  backend: ReturnType<typeof createBackend>,
  operation: K,
  request: Operations[K]["request"],
  signal?: AbortSignal,
): Promise<Operations[K]["response"]["data"]> {
  return signal ? backend.read(operation, request, signal) : backend.call(operation, request);
}

export function getBackend(accessToken?: string) {
  return createBackend({
    functionsUrl: `${requireSupabaseUrl()}/functions/v1/backend-v1`,
    publishableKey: requireSupabasePublishableKey(),
    getAccessToken: async () => {
      if (accessToken !== undefined) return accessToken;
      const { data, error } = await getSupabaseClient().auth.getSession();
      if (error) throw error;
      return data.session?.access_token ?? null;
    },
  });
}

export async function readEnvelope(response: Response, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    signal?.throwIfAborted();
    throw new BackendError();
  }
  signal?.throwIfAborted();
  return openEnvelope(result, response.ok);
}

/** Yayımlanan başarı veya hata zarfını açar; `delivered` yanıtın HTTP başarısıdır. */
export function openEnvelope(result: unknown, delivered = true): unknown {
  if (!result || typeof result !== "object" || !("ok" in result)) throw new BackendError();
  if (
    result.ok === false &&
    "error" in result &&
    result.error &&
    typeof result.error === "object" &&
    "code" in result.error &&
    typeof result.error.code === "string" &&
    "retryable" in result.error &&
    typeof result.error.retryable === "boolean" &&
    "trace_id" in result.error &&
    typeof result.error.trace_id === "string"
  ) {
    throw new BackendError(result.error as SafeError);
  }
  if (
    !delivered ||
    result.ok !== true ||
    !("data" in result) ||
    result.data === null ||
    typeof result.data !== "object" ||
    !("trace_id" in result) ||
    typeof result.trace_id !== "string"
  )
    throw new BackendError();
  return result.data;
}

/** Okumaları tek istekte gönderir. Her sonuç, okumanın tek başına döneceği zarftır. */
export async function callPageReads(
  call: (
    operation: "page_reads_get_v1",
    request: Operations["page_reads_get_v1"]["request"],
  ) => Promise<Operations["page_reads_get_v1"]["response"]["data"]>,
  reads: PageRead[],
): Promise<PageReadResult[]> {
  const { results } = await call("page_reads_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    reads: reads as Operations["page_reads_get_v1"]["request"]["reads"],
  });
  if (
    !Array.isArray(results) ||
    results.length !== reads.length ||
    reads.some((read, index) => results[index]?.operation !== read.operation)
  )
    throw new BackendError();
  return results;
}
