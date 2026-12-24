import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isCancelledError, QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../../test/server";
import type { OrganizationView, Permission } from "@ftksaas/api-contracts";
const { native } = vi.hoisted(() => ({ native: { getSession: vi.fn() } }));
vi.mock("../../lib/supabase", () => ({ getSupabaseClient: () => ({ auth: native }) }));
import {
  hasCenterPermission,
  hasWorkspaceManagementScope,
  offersAction,
  readWorkspace,
  workspaceRoles,
} from "./workspace";
import { refreshWorkspace, workspaceKeys, workspaceQuery } from "./workspace-query";
import { accountQuery } from "../auth/account-query";
const accountId = "019a7b00-0000-7000-8000-000000000001";
const orgId = "019a7b00-0000-7000-8000-000000000002";
const personId = "019a7b00-0000-7000-8000-000000000003";
const centerId = "019a7b00-0000-7000-8000-000000000004";
let empty: boolean, multiple: boolean, scopeChanged: boolean;
let selfRole: "instructor" | "student" | undefined;
let centerReadError: string | undefined;
let repeatedCursor: string | undefined;
let selfManagement: OrganizationView["self_management_scope"];
let selfPermissions: OrganizationView["self_center_permissions"];
let organizationAccess: OrganizationView["access_mode"];
const requests: { operation: string; bearer: string | null; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  empty = false;
  multiple = false;
  scopeChanged = false;
  selfRole = undefined;
  centerReadError = undefined;
  repeatedCursor = undefined;
  selfManagement = undefined;
  selfPermissions = undefined;
  organizationAccess = "normal";
  requests.length = 0;
  vi.stubEnv("VITE_SUPABASE_URL", "https://backend.invalid");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "public-test-key");
  native.getSession.mockResolvedValue({
    data: { session: { access_token: "native-fixture" } },
    error: null,
  });
  server.use(
    // Exercise the native gateway rejection and its existing Edge fallback
    // without letting an unhandled Data API request reach the network.
    http.post("https://backend.invalid/rest/v1/rpc/centers_list_v1", () =>
      HttpResponse.json(
        {
          code: "42501",
          message: "permission denied for schema api_read",
          details: null,
          hint: null,
        },
        { status: 403 },
      ),
    ),
    http.post(
      "https://backend.invalid/functions/v1/backend-v1/:operation",
      async ({ request, params }) => {
        const operation = String(params.operation);
        const body = (await request.json()) as Record<string, unknown>;
        requests.push({ operation, bearer: request.headers.get("authorization"), body });
        let data: unknown;
        if (operation === "account_get_v1")
          data = { id: scopeChanged ? orgId : accountId, state: "active", display_name: "Fixture" };
        else if (operation === "organizations_list_v1")
          data = {
            items: empty
              ? []
              : [
                  {
                    id: orgId,
                    name: "Owned fixture",
                    state: "active",
                    access_mode: organizationAccess,
                    version: 1,
                    ...(selfManagement !== undefined
                      ? { self_management_scope: selfManagement }
                      : {}),
                    ...(selfPermissions !== undefined
                      ? { self_center_permissions: selfPermissions }
                      : {}),
                    self_context: {
                      person_id: personId,
                      subscriber_number: null,
                      centers: selfRole
                        ? [
                            {
                              center_id: centerId,
                              instructor: selfRole === "instructor",
                              student: selfRole === "student",
                              assistant: false,
                            },
                          ]
                        : [],
                    },
                  },
                  ...(multiple
                    ? [
                        {
                          id: centerId,
                          name: "Other fixture",
                          state: "active",
                          access_mode: "normal",
                          version: 1,
                          self_context: null,
                        },
                      ]
                    : []),
                ],
            next_cursor: repeatedCursor === operation ? "repeated" : null,
            as_of: "2026-11-14T06:00:00Z",
          };
        else if (centerReadError)
          return HttpResponse.json(
            { ok: false, error: { code: centerReadError, retryable: false, trace_id: accountId } },
            { status: 200 },
          );
        else if (operation === "centers_list_v1")
          data = {
            items: [
              {
                id: centerId,
                name: "Available",
                timezone: "Europe/Istanbul",
                state: "active",
                accessible: true,
                version: 1,
              },
              {
                id: personId,
                name: "Unavailable",
                timezone: "Europe/Istanbul",
                state: "active",
                accessible: false,
                version: 1,
              },
            ],
            next_cursor: repeatedCursor === operation ? "repeated" : null,
            as_of: "2026-11-14T06:00:00Z",
          };
        // Staff have no access to their own role rows any more (XREQ-106).
        else
          return HttpResponse.json(
            { ok: false, error: { code: "FORBIDDEN", retryable: false, trace_id: accountId } },
            { status: 403 },
          );
        return HttpResponse.json({ ok: true, data, trace_id: accountId });
      },
    ),
  );
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
it.each([
  ["organizations_list_v1", { id: orgId, access_mode: true }],
  ["centers_list_v1", { id: centerId, accessible: "false" }],
  [
    "organizations_list_v1",
    {
      id: orgId,
      access_mode: "normal",
      self_center_permissions: [
        { center_id: centerId, center_manager: false, staff: "true", permissions: [] },
      ],
    },
  ],
])("rejects malformed workspace authority from %s", async (operation, item) => {
  server.use(
    http.post(`https://backend.invalid/functions/v1/backend-v1/${operation}`, () =>
      HttpResponse.json({ ok: true, data: { items: [item] }, trace_id: accountId }),
    ),
  );
  await expect(readWorkspace(accountId)).rejects.toThrow("WORKSPACE_PROJECTION_INVALID");
});
it("preserves UUIDs accepted by the native contract for legacy organizations", async () => {
  const legacyId = "00000000-0000-0000-0000-000000000001";
  server.use(
    http.post("https://backend.invalid/functions/v1/backend-v1/organizations_list_v1", () =>
      HttpResponse.json({
        ok: true,
        data: { items: [{ id: legacyId, access_mode: "normal" }], next_cursor: null },
        trace_id: accountId,
      }),
    ),
  );
  await expect(readWorkspace(accountId, legacyId)).resolves.toMatchObject({
    selected: { id: legacyId },
  });
});
it("rejects a non-string workspace cursor before requesting another page", async () => {
  const read = vi.fn(() =>
    HttpResponse.json({
      ok: true,
      data: { items: [], next_cursor: { opaque: "bad" } },
      trace_id: accountId,
    }),
  );
  server.use(
    http.post("https://backend.invalid/functions/v1/backend-v1/organizations_list_v1", read),
  );
  await expect(readWorkspace(accountId)).rejects.toThrow("WORKSPACE_PROJECTION_INVALID");
  expect(read).toHaveBeenCalledTimes(1);
});
it.each(["organizations_list_v1", "centers_list_v1"])(
  "stops a repeated %s cursor after the second response",
  async (operation) => {
    repeatedCursor = operation;
    await expect(readWorkspace(accountId)).rejects.toThrow("WORKSPACE_CURSOR_REPEATED");
    expect(requests.filter((request) => request.operation === operation)).toHaveLength(2);
  },
);
it("reads only the actor's organizations and exposes only accessible centers and own scope", async () => {
  selfManagement = { owner: true, org_manager: false, managed_center_ids: [] };
  const result = await readWorkspace(accountId);
  expect(result.selected?.id).toBe(orgId);
  expect(result.centers.map((c) => c.id)).toEqual([centerId]);
  expect(workspaceRoles(result, centerId)).toEqual(["owner"]);
  expect(requests.find((r) => r.operation === "organizations_list_v1")?.body).toMatchObject({
    include_self_management_scope: true,
    include_self_center_permissions: true,
  });
  expect(requests.map((r) => r.operation)).not.toContain("roles_list_v1");
  expect(requests.every((r) => r.bearer === "Bearer native-fixture")).toBe(true);
  expect(native.getSession).toHaveBeenCalledTimes(1);
});
it("requires explicit organization selection when there are several and invents no default scope", async () => {
  multiple = true;
  const result = await readWorkspace(accountId);
  expect(result.selected).toBeUndefined();
  expect(result.centers).toEqual([]);
  expect(workspaceRoles(result)).toEqual([]);
  expect(requests.map((r) => r.operation)).toEqual(["account_get_v1", "organizations_list_v1"]);
});
it("returns a real empty account context and clears an unavailable organization selection", async () => {
  empty = true;
  expect((await readWorkspace(accountId)).organizations).toEqual([]);
  const result = await readWorkspace(accountId, orgId);
  expect(result.selected).toBeUndefined();
  expect(result.centers).toEqual([]);
  expect(result.organizations).toEqual([]);
});
it("retains instructor self scope without any center permission row", async () => {
  selfRole = "instructor";
  const result = await readWorkspace(accountId);
  expect(result.selected?.id).toBe(orgId);
  expect(result.selected?.self_context?.centers).toEqual([
    { center_id: centerId, instructor: true, student: false, assistant: false },
  ]);
  expect(result.centers.map((c) => c.id)).toEqual([centerId]);
  expect(workspaceRoles(result, centerId)).toEqual(["instructor"]);
  expect(hasWorkspaceManagementScope(result, centerId)).toBe(false);
});
it.each(["instructor", "student"] as const)(
  "retains verified %s scope without deriving management access from it",
  async (role) => {
    selfRole = role;
    selfManagement = null;
    selfPermissions = [];
    const result = await readWorkspace(accountId, orgId);
    expect(result.selected?.self_context?.centers).toEqual([
      {
        center_id: centerId,
        instructor: role === "instructor",
        student: role === "student",
        assistant: false,
      },
    ]);
    expect(result.centers.map((center) => center.id)).toEqual([centerId]);
    expect(hasWorkspaceManagementScope(result, centerId)).toBe(false);
    expect(hasCenterPermission(result, centerId, "person.read")).toBe(false);
  },
);
it("requests native self management and keeps a Starter owner scope without role rows", async () => {
  selfManagement = { owner: true, org_manager: false, managed_center_ids: [centerId] };
  const result = await readWorkspace(accountId, orgId);
  expect(requests.find((row) => row.operation === "organizations_list_v1")?.body).toMatchObject({
    include_self_management_scope: true,
  });
  expect(result.selected?.self_management_scope).toEqual(selfManagement);
  expect(workspaceRoles(result, centerId)).toEqual(["owner", "center_manager"]);
  expect(hasWorkspaceManagementScope(result, centerId)).toBe(true);
  expect(hasWorkspaceManagementScope(result, personId)).toBe(false);
});

it("treats explicit null and center-specific scope as authoritative", async () => {
  selfManagement = null;
  const revoked = await readWorkspace(accountId, orgId);
  expect(workspaceRoles(revoked, centerId)).toEqual([]);

  selfManagement = { owner: false, org_manager: false, managed_center_ids: [centerId] };
  const scoped = await readWorkspace(accountId, orgId);
  expect(workspaceRoles(scoped, centerId)).toEqual(["center_manager"]);
  expect(workspaceRoles(scoped)).toEqual([]);
});

it("does not grant management access when the organization read carries no own scope", async () => {
  const view = await readWorkspace(accountId, orgId);
  expect(workspaceRoles(view, centerId)).toEqual([]);
  expect(hasCenterPermission(view, centerId, "person.read")).toBe(false);
});

it("opens for staff only what their own permission row carries in that center", async () => {
  selfPermissions = [
    {
      center_id: centerId,
      center_manager: false,
      staff: true,
      permissions: ["person.read", "finance.collect"],
    },
  ];
  const view = await readWorkspace(accountId, orgId);
  expect(workspaceRoles(view, centerId)).toEqual(["staff"]);
  expect(hasWorkspaceManagementScope(view, centerId)).toBe(false);
  const permitted = (
    ["person.read", "finance.collect", "finance.read", "finance.refund"] as const
  ).filter((permission: Permission) => hasCenterPermission(view, centerId, permission));
  expect(permitted).toEqual(["person.read", "finance.collect"]);
  expect(offersAction(view, centerId, "finance.collect")).toBe(true);
  expect(offersAction(view, centerId, "finance.refund")).toBe(false);
  // A center the person cannot open gives nothing, whatever the rows say.
  expect(workspaceRoles(view, personId)).toEqual([]);
  expect(hasCenterPermission(view, personId, "person.read")).toBe(false);
});

it("uses the manager's own row and keeps the management views when the list is null", async () => {
  selfManagement = { owner: false, org_manager: false, managed_center_ids: [centerId] };
  selfPermissions = [
    { center_id: centerId, center_manager: true, staff: false, permissions: ["finance.read"] },
  ];
  const running = await readWorkspace(accountId, orgId);
  expect(hasCenterPermission(running, centerId, "finance.read")).toBe(true);
  expect(hasCenterPermission(running, centerId, "crm.read")).toBe(false);

  selfPermissions = null;
  const stopped = await readWorkspace(accountId, orgId);
  expect(hasCenterPermission(stopped, centerId, "crm.read")).toBe(true);
  expect(hasCenterPermission(stopped, personId, "crm.read")).toBe(false);
});

it("does not hide an instructor's own duty actions for lacking a center permission", async () => {
  selfRole = "instructor";
  const view = await readWorkspace(accountId, orgId);
  expect(hasCenterPermission(view, centerId, "attendance.draft")).toBe(false);
  expect(offersAction(view, centerId, "attendance.draft")).toBe(true);
});
it("surfaces a plan denial of the center list", async () => {
  centerReadError = "PLAN_FEATURE_UNAVAILABLE";
  await expect(readWorkspace(accountId, orgId)).rejects.toMatchObject({ code: centerReadError });
});
it("keeps verified setup centers readable while a subscription has yet to start", async () => {
  organizationAccess = "bootstrap";
  selfManagement = null;
  selfPermissions = null;
  const result = await readWorkspace(accountId, orgId);
  expect(result.selected?.access_mode).toBe("bootstrap");
  expect(result.centers.map(({ id }) => id)).toEqual([centerId]);
  expect(workspaceRoles(result, centerId)).toEqual([]);
  expect(hasWorkspaceManagementScope(result, centerId)).toBe(false);
});
it("surfaces a subscription denial outside organization setup", async () => {
  centerReadError = "SUBSCRIPTION_NOT_STARTED";
  await expect(readWorkspace(accountId, orgId)).rejects.toMatchObject({ code: centerReadError });
});
it("surfaces a temporary center read failure even when the actor has personal scope", async () => {
  selfRole = "instructor";
  centerReadError = "TEMPORARY_FAILURE";
  await expect(readWorkspace(accountId, orgId)).rejects.toMatchObject({ code: centerReadError });
});
it("preserves available organizations when the selected organization loses access", async () => {
  const result = await readWorkspace(accountId, personId);
  expect(result.selected).toBeUndefined();
  expect(result.organizations.map((o) => o.id)).toEqual([orgId]);
  expect(requests.map((r) => r.operation)).toEqual(["account_get_v1", "organizations_list_v1"]);
});
it("blocks a changed actor before any organization discovery", async () => {
  scopeChanged = true;
  await expect(readWorkspace(accountId)).rejects.toThrow("ACCOUNT_CHANGED");
  expect(requests.map((r) => r.operation)).toEqual(["account_get_v1"]);
});

it("reuses the route identity read while preserving tenant discovery", async () => {
  native.getSession.mockResolvedValue({
    data: { session: { access_token: "native-fixture", user: { id: "native-fixture-user" } } },
    error: null,
  });
  const queries = new QueryClient();
  await queries.query(accountQuery("native-fixture-user"));
  expect(requests.filter((row) => row.operation === "account_get_v1")).toHaveLength(1);
  const view = await queries.query(workspaceQuery(queries, accountId, orgId));
  expect(view.selected?.id).toBe(orgId);
  expect(requests.filter((row) => row.operation === "account_get_v1")).toHaveLength(1);
  expect(requests.some((row) => row.operation === "organizations_list_v1")).toBe(true);
  expect(requests.every((row) => row.bearer === "Bearer native-fixture")).toBe(true);
});

it("rejects another backend account before listing organizations through Query", async () => {
  scopeChanged = true;
  native.getSession.mockResolvedValue({
    data: { session: { access_token: "native-fixture", user: { id: "native-fixture-user" } } },
    error: null,
  });
  const queries = new QueryClient();
  await expect(queries.query(workspaceQuery(queries, accountId, orgId))).rejects.toThrow(
    "ACCOUNT_CHANGED",
  );
  expect(requests.map((row) => row.operation)).toEqual(["account_get_v1"]);
});

it("refuses a previous session's late workspace authority even for the same user", async () => {
  const userId = "native-fixture-user";
  const token = (sessionId: string, suffix: string) => {
    const payload = btoa(JSON.stringify({ sub: userId, session_id: sessionId }))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    return `fixture.${payload}.${suffix}`;
  };
  const previous = token("019a7b00-0000-7000-8000-000000000101", "previous");
  const current = token("019a7b00-0000-7000-8000-000000000102", "current");
  native.getSession
    .mockResolvedValueOnce({
      data: { session: { user: { id: userId }, access_token: previous } },
      error: null,
    })
    .mockResolvedValue({
      data: { session: { user: { id: userId }, access_token: current } },
      error: null,
    });
  await expect(readWorkspace(accountId, orgId, async () => ({ id: accountId }))).rejects.toThrow(
    "ACCOUNT_CHANGED",
  );
  expect(requests.some((row) => row.operation === "organizations_list_v1")).toBe(true);
  expect(requests.every((row) => row.bearer === `Bearer ${previous}`)).toBe(true);
});

it("rejects an opaque bearer rotation during a late workspace read", async () => {
  native.getSession
    .mockResolvedValueOnce({
      data: { session: { user: { id: "native-fixture-user" }, access_token: "opaque-old" } },
      error: null,
    })
    .mockResolvedValue({
      data: { session: { user: { id: "native-fixture-user" }, access_token: "opaque-new" } },
      error: null,
    });
  await expect(readWorkspace(accountId, orgId, async () => ({ id: accountId }))).rejects.toThrow(
    "ACCOUNT_CHANGED",
  );
});

it("explicitly refreshes a fresh workspace through its existing Query", async () => {
  native.getSession.mockResolvedValue({
    data: { session: { access_token: "native-fixture", user: { id: "native-fixture-user" } } },
    error: null,
  });
  const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  const previous = await refreshWorkspace(queries, accountId);
  expect(previous.organizations.map((organization) => organization.id)).toEqual([orgId]);

  empty = true;
  const current = await refreshWorkspace(queries, accountId);
  expect(current.organizations).toEqual([]);
  expect(queries.getQueryData(workspaceKeys.projection(accountId))).toStrictEqual(current);
  expect(requests.filter((row) => row.operation === "organizations_list_v1")).toHaveLength(2);
  queries.clear();
});

it("cannot publish a delayed setup refresh over a newer session's workspace", async () => {
  const userId = "native-fixture-user";
  const session = (sessionId: string) => {
    const payload = btoa(JSON.stringify({ sub: userId, session_id: sessionId }))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    return { user: { id: userId }, access_token: `fixture.${payload}.native` };
  };
  native.getSession.mockResolvedValue({
    data: { session: session("019a7b00-0000-7000-8000-000000000101") },
    error: null,
  });
  let release!: () => void;
  let started!: () => void;
  let completed!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const lastReadStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  const oldResponseCompleted = new Promise<void>((resolve) => {
    completed = resolve;
  });
  let aborted = false;
  server.use(
    // The first read goes to the native gateway, which hands over to this Edge fallback.
    http.post(
      "https://backend.invalid/functions/v1/backend-v1/centers_list_v1",
      async ({ request }) => {
        request.signal.addEventListener("abort", () => {
          aborted = true;
        });
        started();
        await held;
        completed();
        return HttpResponse.json({
          ok: true,
          data: {
            items: [
              {
                id: centerId,
                name: "Available",
                timezone: "Europe/Istanbul",
                state: "active",
                accessible: true,
                version: 1,
              },
            ],
            next_cursor: null,
            as_of: "2026-11-14T06:00:00Z",
          },
          trace_id: accountId,
        });
      },
    ),
  );
  const queries = new QueryClient();
  let previousError: unknown;
  const previous = refreshWorkspace(queries, accountId).catch((error: unknown) => {
    previousError = error;
  });
  try {
    await lastReadStarted;
    native.getSession.mockResolvedValue({
      data: { session: session("019a7b00-0000-7000-8000-000000000102") },
      error: null,
    });
    // The auth observer evicts reads on a same-user native-session handoff.
    queries.removeQueries();
    empty = true;
    const current = await refreshWorkspace(queries, accountId);
    expect(current.organizations).toEqual([]);
    release();
    await oldResponseCompleted;
    await previous;
    expect(isCancelledError(previousError)).toBe(true);
    expect(aborted).toBe(true);
    expect(queries.getQueryData(workspaceKeys.projection(accountId))).toBe(current);
  } finally {
    release();
    queries.clear();
  }
});
