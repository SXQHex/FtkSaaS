import type { AccountView } from "@ftksaas/api-contracts";
import { workspacePersonalHref } from "./navigation";
import { workspaceRoles, type readWorkspace } from "./workspace";

type Workspace = Awaited<ReturnType<typeof readWorkspace>>;

/**
 * First page of the actor's own panel in one center. Undefined when no single usable center
 * is known, or the actor has no panel there; those cases are resolved on the account page.
 */
export function workspaceHome(view: Workspace | undefined, centerId?: string) {
  const selected = view?.selected;
  // A studio still being set up continues on the account page.
  if (selected?.state !== "active" || !["normal", "grace"].includes(selected.access_mode))
    return undefined;
  const centers = view?.centers.filter((center) => center.state === "active") ?? [];
  const center = centerId
    ? centers.find(({ id }) => id === centerId)
    : centers.length === 1
      ? centers[0]
      : undefined;
  if (!center) return undefined;
  const roles = workspaceRoles(view, center.id);
  if (roles.some((role) => ["owner", "org_manager", "center_manager", "staff"].includes(role)))
    return `/o/${encodeURIComponent(selected.id)}/c/${encodeURIComponent(center.id)}/overview`;
  if (roles.includes("instructor"))
    return workspacePersonalHref("/instructor/today", selected.id, center.id);
  if (selected.self_context?.centers.some((row) => row.center_id === center.id && row.student))
    return workspacePersonalHref("/member/classes", selected.id, center.id);
  return undefined;
}

/** Where opening the app leads. A platform operator chooses the workspace after signing in. */
export function entryHref(
  account: Pick<AccountView, "platform_scope">,
  view: Workspace,
  signedIn: boolean,
) {
  if (signedIn && account.platform_scope?.organizations === true) return "/account/workspace";
  const home = workspaceHome(view);
  if (home) return home;
  if (view.organizations.length > 1) return "/account/workspace";
  const selected = view.selected;
  if (
    selected &&
    selected.access_mode !== "closed" &&
    view.centers.filter((center) => center.state === "active").length > 1
  )
    return `/account/workspace?${new URLSearchParams({ org: selected.id })}`;
  return "/account";
}
