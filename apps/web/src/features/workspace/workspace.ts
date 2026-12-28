import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type { Session } from "@supabase/supabase-js";
import type { OpeningRead } from "../../lib/account";
import { callPageReads, getBackend, openEnvelope } from "../../lib/backend";
import { getSupabaseClient } from "../../lib/supabase";
import { sameNativeSession } from "../auth/native-session-id";
import type {
  CenterView,
  Operations,
  OrganizationView,
  PageRead,
  Permission,
  RoleView,
} from "@ftksaas/api-contracts";

const organizationAuthority = z.object({
  id: z.guid(),
  access_mode: z.enum(["bootstrap", "normal", "grace", "closed"]),
  self_context: z
    .object({
      person_id: z.guid(),
      centers: z.array(
        z.object({
          center_id: z.guid(),
          instructor: z.boolean(),
          student: z.boolean(),
          assistant: z.boolean(),
        }),
      ),
    })
    .nullish(),
  self_management_scope: z
    .object({
      owner: z.boolean(),
      org_manager: z.boolean(),
      managed_center_ids: z.array(z.guid()),
    })
    .nullish(),
  self_center_permissions: z
    .array(
      z.object({
        center_id: z.guid(),
        center_manager: z.boolean(),
        staff: z.boolean(),
        permissions: z.array(z.string()),
      }),
    )
    .nullish(),
});
const centerAuthority = z.object({ id: z.guid(), accessible: z.boolean() });

function nextWorkspaceCursor(next: unknown, seen: Set<string>) {
  if (next === null || next === undefined) return undefined;
  if (typeof next !== "string" || !next) throw new Error("WORKSPACE_PROJECTION_INVALID");
  if (seen.has(next)) throw new Error("WORKSPACE_CURSOR_REPEATED");
  seen.add(next);
  return next;
}

type Read<K extends PageRead["operation"]> = {
  operation: K;
  request: Operations[K]["request"];
};

export const organizationsRead = (cursor?: string): Read<"organizations_list_v1"> => ({
  operation: "organizations_list_v1",
  request: {
    client_api_version: 1,
    request_id: uuidv7(),
    include_self_management_scope: true,
    include_self_center_permissions: true,
    page: { limit: 50, ...(cursor ? { cursor } : {}) },
  },
});

export const centersRead = (orgId: string, cursor?: string): Read<"centers_list_v1"> => ({
  operation: "centers_list_v1",
  request: {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: orgId,
    page: { limit: 50, ...(cursor ? { cursor } : {}) },
  },
});

/** Ortak açılışta birlikte gelen veya birlikte istenecek okumalar. */
export interface WorkspaceOpening {
  take: <K extends "organizations_list_v1" | "centers_list_v1">(
    operation: K,
    organizationId?: string,
  ) => Promise<Operations[K]["response"]["data"] | undefined>;
  /** Organizasyon listeden belli olunca merkezlerle aynı istekte gidecek okumalar. */
  withCenters: (organization: OrganizationView) => PageRead[];
  keep: (entry: OpeningRead) => Promise<void>;
}

export async function readWorkspace(
  accountId: string,
  organizationId?: string,
  readVerifiedAccount?: (session: Session) => Promise<{ id: string }>,
  signal?: AbortSignal,
  opening?: WorkspaceOpening,
) {
  signal?.throwIfAborted();
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("AUTH_REQUIRED");
  const token = data.session.access_token;
  const backend = getBackend(token);
  // Standalone operations still validate with the pinned native bearer.
  // Router/Query callers may reuse this actor's verified account projection.
  const account = readVerifiedAccount
    ? await readVerifiedAccount(data.session)
    : await backend.read(
        "account_get_v1",
        {
          client_api_version: 1,
          request_id: uuidv7(),
        },
        signal,
      );
  signal?.throwIfAborted();
  if (account.id !== accountId) throw new Error("ACCOUNT_CHANGED");
  async function confirmSession() {
    signal?.throwIfAborted();
    if (readVerifiedAccount) {
      const latest = await getSupabaseClient().auth.getSession();
      if (latest.error) throw latest.error;
      if (!latest.data.session || !sameNativeSession(session, latest.data.session))
        throw new Error("ACCOUNT_CHANGED");
    }
    signal?.throwIfAborted();
  }
  const session = data.session;
  const projection = await readWorkspaceProjection(backend, organizationId, signal, opening).catch(
    async (error: unknown) => {
      await confirmSession();
      throw error;
    },
  );
  await confirmSession();
  return projection;
}

async function readWorkspaceProjection(
  backend: ReturnType<typeof getBackend>,
  organizationId?: string,
  signal?: AbortSignal,
  opening?: WorkspaceOpening,
) {
  const organizations: OrganizationView[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const next = organizationsRead(cursor);
    const page =
      (cursor ? undefined : await opening?.take(next.operation)) ??
      (await backend.read(next.operation, next.request, signal));
    if (
      !Array.isArray(page.items) ||
      !page.items.every((org) => organizationAuthority.safeParse(org).success)
    )
      throw new Error("WORKSPACE_PROJECTION_INVALID");
    organizations.push(...page.items);
    cursor = nextWorkspaceCursor(page.next_cursor, cursors);
  } while (cursor);
  const selected = organizationId
    ? organizations.find((org) => org.id === organizationId)
    : organizations.length === 1
      ? organizations[0]
      : undefined;
  const centers = selected ? await readWorkspaceCenters(backend, selected, signal, opening) : [];
  return { organizations, selected, centers };
}

async function readFirstCenters(
  backend: ReturnType<typeof getBackend>,
  organization: OrganizationView,
  signal?: AbortSignal,
  opening?: WorkspaceOpening,
) {
  const first = centersRead(organization.id);
  const taken = await opening?.take(first.operation, organization.id);
  if (taken) return taken;
  const others = opening?.withCenters(organization) ?? [];
  if (!others.length) return backend.read(first.operation, first.request, signal);
  const [own, ...results] = await callPageReads(
    (operation, request) => backend.read(operation, request, signal),
    [first, ...others],
  );
  for (const [at, read] of others.entries())
    await opening?.keep({ read, result: results[at]!.result });
  return openEnvelope(own?.result) as Operations["centers_list_v1"]["response"]["data"];
}

async function readWorkspaceCenters(
  backend: ReturnType<typeof getBackend>,
  organization: OrganizationView,
  signal?: AbortSignal,
  opening?: WorkspaceOpening,
) {
  const centers: CenterView[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const next = centersRead(organization.id, cursor);
    const page = cursor
      ? await backend.read(next.operation, next.request, signal)
      : await readFirstCenters(backend, organization, signal, opening);
    if (
      !Array.isArray(page.items) ||
      !page.items.every((center) => centerAuthority.safeParse(center).success)
    )
      throw new Error("WORKSPACE_PROJECTION_INVALID");
    centers.push(...page.items.filter((center) => center.accessible));
    cursor = nextWorkspaceCursor(page.next_cursor, cursors);
  } while (cursor);
  return centers;
}

type Workspace = Awaited<ReturnType<typeof readWorkspace>>;

function accessibleOrganization(view: Workspace | undefined, centerId?: string) {
  if (centerId && !view?.centers.some((center) => center.id === centerId && center.accessible))
    return undefined;
  return view?.selected;
}

function isManagementRole(role: RoleView["role"]) {
  return role === "owner" || role === "org_manager" || role === "center_manager";
}

export function workspaceRoles(view: Workspace | undefined, centerId?: string) {
  const selected = accessibleOrganization(view, centerId);
  if (!selected) return [];
  const scope = selected.self_management_scope;
  const result: RoleView["role"][] = [];
  if (scope?.owner) result.push("owner");
  if (scope?.org_manager) result.push("org_manager");
  if (!centerId) return result;
  if (scope?.managed_center_ids.includes(centerId)) result.push("center_manager");
  if (selected.self_center_permissions?.some((row) => row.center_id === centerId && row.staff))
    result.push("staff");
  const self = selected.self_context?.centers.find((row) => row.center_id === centerId);
  if (self?.instructor) result.push("instructor");
  // An assistant duty has no panel of its own; it only completes another role's label.
  if (self?.assistant && result.length) result.push("assistant");
  return result;
}

export function hasWorkspaceManagementScope(view: Workspace | undefined, centerId: string) {
  return workspaceRoles(view, centerId).some(isManagementRole);
}

/**
 * Whether to offer a section or an action in the selected center. The server
 * still decides plan features, record conditions and the write itself.
 */
export function hasCenterPermission(
  view: Workspace | undefined,
  centerId: string,
  permission: Permission,
) {
  const selected = accessibleOrganization(view, centerId);
  const scope = selected?.self_management_scope;
  if (scope?.owner || scope?.org_manager) return true;
  const own = selected?.self_center_permissions?.find((row) => row.center_id === centerId);
  if (own) return own.permissions.includes(permission);
  // The list is null while the subscription is not running; a manager then keeps the management views.
  return Boolean(scope?.managed_center_ids.includes(centerId));
}

/**
 * Hides an action only from staff who lack its permission. Instructors keep the actions of
 * their own duties, which are not part of the center permission list.
 */
export function offersAction(
  view: Workspace | undefined,
  centerId: string,
  permission: Permission,
) {
  return (
    !workspaceRoles(view, centerId).includes("staff") ||
    hasCenterPermission(view, centerId, permission)
  );
}
