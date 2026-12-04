import type { ParsedLocation, StaticDataRouteOption } from "@tanstack/react-router";
import { PanelPending } from "../states/route-state-pages";
import { isHistoryRestore } from "../../lib/route-navigation";
export { PanelError } from "../states/route-state-pages";

export const panelLoading = {
  pendingComponent: PanelPending,
  // A history entry may differ only in search while reusing the same Router match.
  shouldReload: ({ location }: { location: ParsedLocation }) =>
    isHistoryRestore(location) ? true : undefined,
};

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    panel?: "workspace" | "member" | "inbox";
  }
}

export const workspacePanel = { panel: "workspace" } satisfies StaticDataRouteOption;
export const memberPanel = { panel: "member" } satisfies StaticDataRouteOption;
export const inboxPanel = { panel: "inbox" } satisfies StaticDataRouteOption;
