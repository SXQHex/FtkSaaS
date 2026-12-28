import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../../test/server";

const { native } = vi.hoisted(() => ({ native: { getSession: vi.fn() } }));
vi.mock("../../lib/supabase", () => ({ getSupabaseClient: () => ({ auth: native }) }));

import { readAppearance } from "../account/appearance";
import { loadEntryHref, loadScopedAccount } from "../auth/account-guard";
import { accountQueryKeys, takeOpeningRead } from "../auth/account-query";
import {
  captureInvitation,
  requestInvitationAuth,
  takeInvitationReturn,
} from "../invitations/invitation";
import { signInReads } from "./opening";
import { settingsSubscriptionQuery } from "../settings/settings-subscription";
import { refreshWorkspace, workspaceKeys, workspaceQuery } from "./workspace-query";

const uid = (n: number) => `019a7b00-0000-7000-8000-${String(n).padStart(12, "0")}`;
const accountId = uid(1);
const orgId = uid(2);
const centerId = uid(3);
const authUserId = "native-a";
type Read = { operation: string; request: Record<string, unknown> };
let requests: { operation: string; reads: string[] }[];
let answers: Record<string, () => ReturnType<typeof success> | ReturnType<typeof failure>>;
let queries: QueryClient;
let onRequest: (() => void) | undefined;

const success = (data: unknown) => ({ ok: true, data, trace_id: uid(99) });
const failure = (code: string, retryable = false) => ({
  ok: false,
  error: { code, retryable, trace_id: uid(99) },
});
const signIn = (user: string, token: string) =>
  native.getSession.mockResolvedValue({
    data: { session: { user: { id: user }, access_token: token } },
    error: null,
  });
const context = () => ({ queryClient: queries, authUserId });
const settings = () =>
  readAppearance(undefined, (operation) => takeOpeningRead(queries, accountId, operation));
const subscription = () => queries.query(settingsSubscriptionQuery({ accountId, orgId, centerId }));
const workspace = (org?: string) => queries.getQueryState(workspaceKeys.projection(accountId, org));

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://backend.invalid");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "public-test-key");
  signIn(authUserId, "token-a");
  requests = [];
  onRequest = undefined;
  queries = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  const page = (items: unknown[]) => success({ items, next_cursor: null, as_of: "2026-12-28" });
  answers = {
    account_get_v1: () => success({ id: accountId, state: "active", display_name: "Fixture" }),
    organizations_list_v1: () =>
      page([
        {
          id: orgId,
          access_mode: "normal",
          self_management_scope: { owner: true, org_manager: false, managed_center_ids: [] },
        },
      ]),
    centers_list_v1: () => page([{ id: centerId, accessible: true, state: "active" }]),
    settings_catalog_get_v1: () => success({ scope: "user", fields: [] }),
    settings_get_v1: () =>
      success({
        scope: "user",
        version: 1,
        values: {
          theme: "system",
          font_scale: null,
          language: "auto",
          week_start: "monday",
          contrast: "system",
          timezone_mode: "manual",
          timezone_name: "Asia/Tokyo",
        },
      }),
    subscription_get_v1: () =>
      success({
        plan: "pro",
        state: "active",
        cancel_at_period_end: false,
        period_start: null,
        period_end: null,
        grace_until: null,
        limits: { entries: [] },
        usage: { entries: [] },
      }),
  };
  server.use(
    http.post("https://backend.invalid/functions/v1/backend-v1/:operation", async (call) => {
      const operation = String(call.params.operation);
      const body = (await call.request.json()) as { reads?: Read[] };
      const reads = body.reads ?? [];
      requests.push({ operation, reads: reads.map((read) => read.operation) });
      onRequest?.();
      return HttpResponse.json(
        operation === "page_reads_get_v1"
          ? success({
              results: reads.map((read) => ({
                operation: read.operation,
                result: answers[read.operation]!(),
              })),
            })
          : answers[operation]!(),
      );
    }),
  );
});
afterEach(() => {
  sessionStorage.clear();
  queries.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it("opens a management address with one request for all shared reads", async () => {
  await loadScopedAccount(context(), orgId);
  expect(workspace(orgId)?.data).toMatchObject({
    selected: { id: orgId },
    centers: [{ id: centerId }],
  });
  expect((await settings()).values.timezone_name).toBe("Asia/Tokyo");
  // The role is unknown before this answer, so the owner's subscription is not asked for here.
  expect(requests).toEqual([
    {
      operation: "page_reads_get_v1",
      reads: [
        "account_get_v1",
        "organizations_list_v1",
        "centers_list_v1",
        "settings_get_v1",
        "settings_catalog_get_v1",
      ],
    },
  ]);
});

it("needs only a second request when the address has no organization", async () => {
  await loadScopedAccount(context());
  await vi.waitFor(() => expect(workspace()?.status).toBe("success"));
  await settings();
  await subscription();
  expect(requests.map(({ reads }) => reads)).toEqual([
    ["account_get_v1", "organizations_list_v1", "settings_get_v1", "settings_catalog_get_v1"],
    ["centers_list_v1", "subscription_get_v1"],
  ]);
});

it("uses each arrived read once, so an explicit refresh asks the source again", async () => {
  await loadScopedAccount(context(), orgId);
  await subscription();
  await refreshWorkspace(queries, accountId, orgId);
  expect(requests.map(({ operation }) => operation)).toEqual([
    "page_reads_get_v1",
    "page_reads_get_v1",
    "organizations_list_v1",
    "centers_list_v1",
  ]);
  expect(requests[1]?.reads).toEqual(["subscription_get_v1"]);
});

it("does not ask again for what the cache already holds", async () => {
  await loadScopedAccount(context(), orgId);
  queries.setQueryData(["account-appearance", accountId], await settings());
  await subscription();
  await queries.invalidateQueries({ queryKey: accountQueryKeys.all(), refetchType: "none" });
  await loadScopedAccount(context(), orgId);
  expect(requests.map(({ operation }) => operation)).toEqual([
    "page_reads_get_v1",
    "page_reads_get_v1",
    "account_get_v1",
  ]);
  expect(requests[1]?.reads).toEqual(["subscription_get_v1"]);
});

it.each(["FORBIDDEN", "TEMPORARY_FAILURE", "INTEGRITY_VIOLATION"])(
  "uses and caches nothing when the account in the same answer fails with %s",
  async (code) => {
    answers.account_get_v1 = () => failure(code);
    await expect(loadScopedAccount(context(), orgId)).rejects.toMatchObject({ code });
    expect(workspace(orgId)).toBeUndefined();
    expect(await takeOpeningRead(queries, accountId, "organizations_list_v1")).toBeUndefined();
    expect(requests).toHaveLength(1);
  },
);

it("drops the whole answer when the actor changes while it is on the way", async () => {
  onRequest = () => signIn("native-b", "token-b");
  await expect(loadScopedAccount(context(), orgId)).rejects.toThrow("ACCOUNT_CHANGED");
  expect(workspace(orgId)).toBeUndefined();
  expect(await takeOpeningRead(queries, accountId, "organizations_list_v1")).toBeUndefined();
});

it("never hands an arrived read to another account, organization or session", async () => {
  await loadScopedAccount(context());
  await vi.waitFor(() => expect(workspace()?.status).toBe("success"));
  expect(await takeOpeningRead(queries, uid(8), "subscription_get_v1", orgId)).toBeUndefined();
  expect(await takeOpeningRead(queries, accountId, "subscription_get_v1", uid(9))).toBeUndefined();
  signIn(authUserId, "token-of-a-new-session");
  expect(await takeOpeningRead(queries, accountId, "subscription_get_v1", orgId)).toBeUndefined();
  signIn(authUserId, "token-a");
  expect(await takeOpeningRead(queries, accountId, "subscription_get_v1", orgId)).toMatchObject({
    plan: "pro",
  });
});

it("opens the first screen from the entry address with two requests", async () => {
  const denied = {
    organizations: false,
    organization_create: false,
    owner_manage: false,
    payment_verify: false,
    grace_extend: false,
    organization_suspend: false,
  };
  answers.account_get_v1 = () =>
    success({ id: accountId, state: "active", display_name: "Fixture", platform_scope: denied });
  await loadEntryHref(context(), false);
  await loadScopedAccount(context(), orgId);
  await settings();
  await subscription();
  expect(requests.map(({ reads }) => reads)).toEqual([
    ["account_get_v1", "organizations_list_v1", "settings_get_v1", "settings_catalog_get_v1"],
    ["centers_list_v1", "subscription_get_v1"],
  ]);
  const ordinary = accountQueryKeys.projection(authUserId);
  const platform = accountQueryKeys.projection(authUserId, true);
  expect(queries.getQueryData(platform)).toHaveProperty("platform_scope");
  expect(queries.getQueryData(ordinary)).toMatchObject({ id: accountId });
  expect(queries.getQueryData(ordinary)).not.toHaveProperty("platform_scope");
  expect(queries.getQueryState(ordinary)?.dataUpdatedAt).toBe(
    queries.getQueryState(platform)?.dataUpdatedAt,
  );
});

it("reads the account again when the platform view belongs to another session", async () => {
  await loadEntryHref(context(), false);
  requests = [];
  signIn(authUserId, "token-of-a-new-session");
  await loadScopedAccount(context(), orgId);
  expect(requests[0]?.reads[0] ?? requests[0]?.operation).toBe("account_get_v1");
});

it("carries nothing at sign-in while an invitation is waiting to change the organizations", () => {
  const names = () => signInReads(queries, authUserId).map(({ operation }) => operation);
  expect(names()).toContain("organizations_list_v1");
  history.replaceState(null, "", "/invite#token=fixture-invitation");
  captureInvitation();
  requestInvitationAuth();
  expect(names()).toEqual([]);
  expect(takeInvitationReturn()).toBe(true);
  expect(names()).toContain("organizations_list_v1");
});

it("keeps a refused read in its own section", async () => {
  answers.subscription_get_v1 = () => failure("FORBIDDEN");
  await loadScopedAccount(context());
  await vi.waitFor(() => expect(workspace()?.status).toBe("success"));
  await settings();
  await expect(subscription()).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(requests).toHaveLength(2);
});

it("repeats only the unanswered read, once and in its own request", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let reads = 0;
  const organizations = answers.organizations_list_v1!;
  answers.organizations_list_v1 = () =>
    reads++ ? organizations() : failure("TEMPORARY_FAILURE", true);
  const opening = loadScopedAccount(context(), orgId);
  await vi.waitFor(() => expect(workspace(orgId)?.fetchFailureCount).toBe(1));
  await vi.advanceTimersByTimeAsync(2_000);
  await opening;
  expect(workspace(orgId)?.status).toBe("success");
  expect(requests.map(({ operation }) => operation)).toEqual([
    "page_reads_get_v1",
    "organizations_list_v1",
  ]);
});

it("does not let an unreadable organization address reject the account", async () => {
  await loadScopedAccount(context(), "not-an-id");
  expect(requests[0]?.reads).toEqual([
    "account_get_v1",
    "organizations_list_v1",
    "settings_get_v1",
    "settings_catalog_get_v1",
  ]);
  expect(workspaceQuery(queries, accountId, "not-an-id").initialData).toBeUndefined();
  expect(workspace("not-an-id")?.data).toMatchObject({ selected: undefined, centers: [] });
});
