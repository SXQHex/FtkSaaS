import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { BackendError } from "../../lib/backend";
import {
  readStudioCenterAgreements,
  readStudioSnapshot,
  studioSnapshot,
} from "./management-snapshot";
import { readStudioCenterClosures } from "./studio-reads";

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call, read: call }) }));

const scope = { accountId: "account", orgId: "organization", centerId: "center" };
type Request = { operation: string; selector: { key: Record<string, unknown> } };
type Row = Record<string, unknown>;
const page = (items: Row[]) => ({ items, next_cursor: null });
const row = (type: string, id: string, operation: string, values: Row, state = "active") => ({
  exists: true,
  entity: { type, id },
  state,
  versions: [{ entity: { type, id }, version: 1 }],
  current: { operation, values },
});
const person = (id: string, relationship = "active") => ({
  id,
  display_name: id,
  version: 1,
  relationships: [{ center_id: scope.centerId, state: relationship }],
});
const role = (id: string, body?: Row) => ({
  ...row("role_assignments", `role-${id}`, "role_assign_v1", {
    person_id: id,
    role: "instructor",
    scope: { center_id: scope.centerId },
  }),
  ...(body ? { person: body } : {}),
});
const rule = (id: string) =>
  row("availability_rules", `rule-${id}`, "availability_save_v1", {
    rule_id: `rule-${id}`,
    resource: { kind: "person", id },
    rule: { weekdays: [1] },
  });
const closure = (kind: string, id: string) =>
  row("availability_exceptions", `closure-${id}`, "availability_exception_save_v1", {
    resource: { kind, id },
    interval: { starts_at: "2026-11-15T00:00:00Z", ends_at: "2026-11-16T00:00:00Z" },
  });
const notFound = {
  code: "NOT_FOUND" as const,
  retryable: false,
  trace_id: "019ab7b0-0000-7000-8000-000000000009",
};
let rows: Record<string, Row[]>;
let exact: (key: Record<string, unknown>) => { items: Row[] };
const plan = (value: string) => async () =>
  ({ plan: value, state: "active", limits: { entries: [{ key: "rooms", value: 3 }] } }) as never;
/** İstenen kaynak kimliğini taşıyan uygunluk okumaları. */
const exactReads = () =>
  call.mock.calls
    .map(([, request]) => (request as Partial<Request>).selector?.key)
    .filter((key) => key && ("resource" in key || "resources" in key));

beforeEach(() => {
  call.mockReset();
  rows = {
    role_assign_v1: [role("a", person("a")), role("b", person("b"))],
    availability_save_v1: [rule("a"), rule("student")],
    availability_exception_save_v1: [closure("person", "student"), closure("center", "center")],
    program_preview_v1: [],
  };
  exact = () => page([]);
  call.mockImplementation(async (operation: string, request: Request) => {
    if (operation === "management_state_get_v1") {
      const { key } = request.selector;
      if (request.operation === "availability_save_v1" && !key.all_resources) return exact(key);
      return page(rows[request.operation] ?? []);
    }
    if (operation === "centers_list_v1")
      return page([
        { id: scope.centerId, accessible: true, name: "C", timezone: "Europe/Istanbul" },
      ]);
    if (operation === "settings_catalog_get_v1") return { scope: "center", fields: [] };
    if (operation === "settings_get_v1")
      return { scope: "center", values: {}, as_of: "2026-11-14T12:00:00Z" };
    if (operation === "person_get_v1") throw new BackendError(notFound);
    return page([]);
  });
});

it("asks for the center's records without waiting for identifiers and once per kind", async () => {
  const snapshot = await readStudioSnapshot(scope, plan("pro"));
  const keys = call.mock.calls
    .filter(([operation]) => operation === "management_state_get_v1")
    .map(([, request]) => [(request as Request).operation, (request as Request).selector.key]);
  expect(keys).toEqual(
    expect.arrayContaining([
      ["program_preview_v1", { all_classes: true }],
      ["availability_save_v1", { all_resources: true }],
    ]),
  );
  // Closures and agreements wait for their own tabs.
  expect(keys.map(([operation]) => operation)).not.toContain("availability_exception_save_v1");
  expect(call.mock.calls.map(([operation]) => operation as string)).not.toContain("person_get_v1");
  expect(exactReads()).toEqual([]);
  expect(snapshot.setup.instructors).toEqual({ count: 2, ready: 2, unread: 0 });
});

it("shows closures only for the center, its rooms and current instructors", async () => {
  const base = await readStudioSnapshot(scope, plan("pro"));
  const { closures } = studioSnapshot(base, await readStudioCenterClosures(scope));
  expect(closures.map(({ resource }) => resource)).toEqual([{ kind: "center", id: "center" }]);
});

it.each([
  ["a Starter plan", plan("starter"), "active"],
  ["an unknown plan", undefined, "active"],
  ["a former relationship", plan("pro"), "inactive"],
])("does not count an omitted instructor as ready on %s", async (_, readPlan, relationship) => {
  rows.role_assign_v1 = [role("a", person("a")), role("b", person("b", relationship))];
  exact = () => {
    throw new BackendError(notFound);
  };
  const { setup } = await readStudioSnapshot(scope, readPlan);
  expect(exactReads()).toEqual([{ resource: { kind: "person", id: "b" } }]);
  expect(setup.instructors).toEqual({ count: 2, ready: 1, unread: 1 });
});

it("leaves a temporary failure to Query and shows it as unread only when it lasts", async () => {
  const failing = async () => {
    throw new BackendError({ ...notFound, code: "TEMPORARY_FAILURE", retryable: true });
  };
  const read = (repeats: boolean) =>
    readStudioSnapshot(scope, failing, undefined, undefined, repeats);
  await expect(read(true)).rejects.toMatchObject({ code: "TEMPORARY_FAILURE" });
  expect((await read(false)).setup.plan).toEqual({ state: "unavailable" });
});

it("lets the person's own read explain a person the source left out", async () => {
  rows.role_assign_v1 = [role("a")];
  await expect(readStudioSnapshot(scope, plan("pro"))).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

it("rejects a person that does not belong to the assignment", async () => {
  rows.role_assign_v1 = [role("a", person("b"))];
  await expect(readStudioSnapshot(scope, plan("pro"))).rejects.toThrow("STUDIO_UNAVAILABLE");
});

it("opens with one batch and reads the agreements of the center week only on request", async () => {
  const single = call.getMockImplementation()!;
  call.mockImplementation(async (operation: string, body: never) => {
    if (operation !== "page_reads_get_v1") return single(operation, body);
    const { reads } = body as { reads: { operation: string; request: Request }[] };
    return {
      results: await Promise.all(
        reads.map(async (read) => ({
          operation: read.operation,
          result: {
            ok: true,
            data: await single(read.operation, read.request),
            trace_id: "019ab7b0-0000-7000-8000-000000000009",
          },
        })),
      ),
    };
  });
  const signal = new AbortController().signal;
  const base = await readStudioSnapshot(scope, plan("pro"), { client: new QueryClient(), signal });
  expect(call.mock.calls.map(([operation]) => operation as string)).not.toContain(
    "instructor_agreements_list_v1",
  );
  await readStudioCenterAgreements(scope, base);
  const direct = call.mock.calls.map(([operation]) => operation as string);
  expect(direct.filter((operation) => operation === "page_reads_get_v1")).toHaveLength(1);
  expect(direct.at(-1)).toBe("instructor_agreements_list_v1");
});

it("skips the agreements request on a plan without agreements and reports a plan refusal", async () => {
  const starter = await readStudioSnapshot(scope, plan("starter"));
  call.mockClear();
  expect(await readStudioCenterAgreements(scope, starter)).toBeNull();
  expect(call).not.toHaveBeenCalled();
  const pro = await readStudioSnapshot(scope, plan("pro"));
  call.mockRejectedValueOnce(new BackendError({ ...notFound, code: "PLAN_FEATURE_UNAVAILABLE" }));
  expect(studioSnapshot(pro, [], await readStudioCenterAgreements(scope, pro))).toMatchObject({
    agreementsPlanBlocked: true,
    agreements: [],
  });
});
