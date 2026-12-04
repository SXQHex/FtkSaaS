import { lazy, type ReactNode } from "react";
import {
  useRouter,
  useRouterState,
  type ParsedLocation,
  type StaticDataRouteOption,
} from "@tanstack/react-router";
import type { PanelScope } from "../features/workspace/panel-context";
import { RoutePendingPage } from "../features/states/route-state-pages";
import { isHistoryRestore, isUnscopedPath } from "../lib/route-navigation";

const ActivePanel = lazy(() =>
  import("../features/workspace/panel-frame").then((module) => ({ default: module.ActivePanel })),
);

function panelScope(
  panel: StaticDataRouteOption["panel"],
  params: Record<string, unknown>,
  search: Record<string, unknown>,
): PanelScope | undefined {
  if (!panel) return;
  const kind = panel === "inbox" ? (search.view === "member" ? "member" : "workspace") : panel;
  const org = params.orgId ?? search.org;
  const center = params.centerId ?? search.center;
  return {
    kind,
    organizationId: typeof org === "string" ? org : undefined,
    centerId: typeof center === "string" ? center : undefined,
  };
}

export function PanelOutlet({
  children,
  pendingLocation,
}: {
  children: ReactNode;
  pendingLocation?: ParsedLocation<Record<string, unknown>>;
}) {
  const router = useRouter();
  const { panel, pathname, routeReady } = useRouterState({
    select: (state) => {
      const match = state.matches.at(-1);
      const scope = match && panelScope(match.staticData.panel, match.params, match.search);
      return {
        panel: match && scope ? { ...scope, id: match.id } : undefined,
        pathname: match?.pathname,
        routeReady: state.matches.every((route) => route.status === "success"),
      };
    },
    structuralSharing: true,
  });
  if (!panel) {
    const holdingPrivatePage = pendingLocation && pathname && !isUnscopedPath(pathname);
    return (
      <>
        {holdingPrivatePage && <RoutePendingPage />}
        {(!holdingPrivatePage || pendingLocation.pathname === pathname) && (
          <div className={holdingPrivatePage ? "hidden" : "contents"} inert={!!holdingPrivatePage}>
            {children}
          </div>
        )}
      </>
    );
  }

  let pending;
  if (pendingLocation) {
    const [, params, destination] = router.getMatchedRoutes(pendingLocation.pathname);
    pending = {
      restoring: isHistoryRestore(pendingLocation),
      scope:
        "**" in params
          ? undefined
          : panelScope(destination?.options.staticData?.panel, params, pendingLocation.search),
    };
  }
  return (
    <ActivePanel key={panel.kind} route={panel} pending={pending} routeReady={routeReady}>
      {children}
    </ActivePanel>
  );
}
