import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { gatheringBackend, readTogether } from "./page-reads";
import { queryClient } from "./query-client";

const call = vi.hoisted(() => vi.fn());
vi.mock("./scoped-backend", () => ({ scopedBackend: async () => ({ call, read: call }) }));

const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1) };
const client = new QueryClient();
type Sent = { reads: { operation: string; request: { session_id: string } }[] };
const success = (session: string) => ({ ok: true, data: { id: session }, trace_id: id(9) });
const failure = (code: string) => ({
  ok: false,
  error: { code, retryable: code === "TEMPORARY_FAILURE", trace_id: id(9) },
});
const answer = (result: (session: string) => unknown) => async (_: string, body: Sent) => ({
  results: body.reads.map(({ operation, request }) => ({
    operation,
    result: result(request.session_id),
  })),
});
const session = (n: number, signal = new AbortController().signal) =>
  readTogether(
    scope,
    "session_get_v1",
    {
      client_api_version: 1,
      request_id: id(100 + n),
      org_id: id(2),
      center_id: id(3),
      session_id: id(n),
    },
    { client, signal },
  );
const sizes = () => call.mock.calls.map(([, body]) => (body as Sent).reads.length);
beforeEach(() => {
  call.mockReset();
});

it("sends reads of one moment together, at most twenty per request", async () => {
  call.mockImplementation(answer(success));
  const rows = await Promise.all(Array.from({ length: 23 }, (_, n) => session(n)));
  expect(rows.map((row) => row.id)).toEqual(Array.from({ length: 23 }, (_, n) => id(n)));
  expect(call.mock.calls.map(([operation]) => operation)).toEqual([
    "page_reads_get_v1",
    "page_reads_get_v1",
  ]);
  expect(sizes()).toEqual([20, 3]);
});

it("keeps each read's own refusal and leaves the repeat to Query", async () => {
  call.mockImplementation(
    answer((key) => {
      if (key === id(2)) return failure("FORBIDDEN");
      if (key === id(3)) return failure("TEMPORARY_FAILURE");
      return success(key);
    }),
  );
  const results = await Promise.allSettled([1, 2, 3, 4].map((n) => session(n)));
  expect(
    results.map((row) =>
      row.status === "fulfilled" ? row.value.id : (row.reason as { code: string }).code,
    ),
  ).toEqual([id(1), "FORBIDDEN", "TEMPORARY_FAILURE", id(4)]);
  expect(sizes()).toEqual([4]);
});

it.each([
  ["TEMPORARY_FAILURE", 2],
  ["FORBIDDEN", 1],
])("asks for a read refused with %s %i time(s) in all layers together", async (code, times) => {
  vi.useFakeTimers();
  call.mockImplementation(answer(() => failure(code)));
  const read = queryClient
    .query({ queryKey: ["retry", code], queryFn: ({ signal }) => session(1, signal) })
    .catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await read).toMatchObject({ code });
  expect(sizes()).toEqual(Array(times).fill(1));
  vi.useRealTimers();
});

it("does not send an abandoned read and rejects answers that do not match the request", async () => {
  const left = new AbortController();
  call.mockResolvedValue({ results: [{ operation: "roles_list_v1", result: success(id(1)) }] });
  const reads = Promise.allSettled([session(1), session(2, left.signal)]);
  left.abort();
  expect((await reads).map((row) => row.status)).toEqual(["rejected", "rejected"]);
  expect(sizes()).toEqual([1]);
});

const envelope = {
  client_api_version: 1 as const,
  request_id: id(50),
  org_id: id(2),
  center_id: id(3),
};
const page = { limit: 50 };
const operations = () => call.mock.calls.map(([operation]) => operation as string);

it("gathers a query's reads and keeps a refusal local to its own read", async () => {
  call.mockImplementation(async (_: string, body: Sent) => ({
    results: body.reads.map(({ operation }) => ({
      operation,
      result: operation === "disciplines_list_v1" ? failure("FORBIDDEN") : success(operation),
    })),
  }));
  const signal = new AbortController().signal;
  const backend = await gatheringBackend(scope, signal, { client, signal });
  const [calendar, disciplines] = await Promise.allSettled([
    backend.read(
      "calendar_get_v1",
      {
        ...envelope,
        interval: { starts_at: "2026-11-15T00:00:00Z", ends_at: "2026-11-16T00:00:00Z" },
        page,
      },
      signal,
    ),
    backend.call("disciplines_list_v1", { ...envelope, page }),
  ]);
  expect(operations()).toEqual(["page_reads_get_v1"]);
  expect(calendar).toMatchObject({ status: "fulfilled", value: { id: "calendar_get_v1" } });
  expect(disciplines).toMatchObject({ status: "rejected", reason: { code: "FORBIDDEN" } });
});

it("sends a read the source refuses in a batch on its own", async () => {
  call.mockResolvedValue({ items: [] });
  const signal = new AbortController().signal;
  const backend = await gatheringBackend(scope, signal, { client, signal });
  await backend.call("management_state_get_v1", {
    ...envelope,
    operation: "waitlist_join_v1",
    selector: {
      operation: "waitlist_join_v1",
      key: { directory: "session", session_id: id(4), view: "entries" },
    },
    page,
  });
  await backend.call("event_get_v1", { ...envelope, event_id: id(4) });
  expect(operations()).toEqual(["management_state_get_v1", "event_get_v1"]);
});

it("never gathers a read made outside a query", async () => {
  call.mockResolvedValue({ id: id(1) });
  const backend = await gatheringBackend(scope);
  await Promise.all([
    backend.call("session_get_v1", { ...envelope, session_id: id(1) }),
    backend.call("session_get_v1", { ...envelope, session_id: id(2) }),
  ]);
  expect(operations()).toEqual(["session_get_v1", "session_get_v1"]);
});

it("sends a query's only read of the moment through the same endpoint", async () => {
  call.mockImplementation(answer(success));
  const signal = new AbortController().signal;
  const backend = await gatheringBackend(scope, signal, { client, signal });
  expect(await backend.call("session_get_v1", { ...envelope, session_id: id(1) })).toEqual({
    id: id(1),
  });
  expect(operations()).toEqual(["page_reads_get_v1"]);
});
