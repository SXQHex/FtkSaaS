import { useSyncExternalStore } from "react";
import {
  createBrowserHistory,
  useRouterState,
  type AnyRouter,
  type ParsedLocation,
} from "@tanstack/react-router";

let restoredKey: string | undefined;
let committedLocation: ParsedLocation | undefined;
const commitListeners = new Set<() => void>();

export function createAppHistory() {
  const history = createBrowserHistory();
  // Classify the history action before the Router publishes its pending location.
  history.subscribe(({ action, location }) => {
    const restoring = action.type === "BACK" || action.type === "FORWARD" || action.type === "GO";
    restoredKey = restoring ? location.state.__TSR_key : undefined;
  });
  return history;
}

export function isHistoryRestore(location: ParsedLocation) {
  return restoredKey !== undefined && restoredKey === location.state.__TSR_key;
}

export function trackRoutePresentation(router: AnyRouter) {
  // A destination can mount before Router acknowledges the paint and becomes idle.
  router.subscribe("onBeforeRouteMount", ({ toLocation }) => {
    committedLocation = toLocation;
    for (const notify of commitListeners) notify();
  });
  router.subscribe("onResolved", ({ toLocation }) => {
    if (isHistoryRestore(toLocation)) restoredKey = undefined;
  });
}

function subscribeToRouteCommit(notify: () => void) {
  commitListeners.add(notify);
  return () => commitListeners.delete(notify);
}

function getCommittedLocation() {
  return committedLocation;
}

export function usePendingDestination() {
  const committed = useSyncExternalStore(subscribeToRouteCommit, getCommittedLocation);
  return useRouterState({
    select: ({ status, location, resolvedLocation }) => {
      if (
        status === "pending" &&
        resolvedLocation &&
        // A fresh traversal has a new parsed location even if it restores the same entry.
        location !== committed &&
        (isHistoryRestore(location) ||
          location.href !== resolvedLocation.href ||
          location.state.__TSR_key !== resolvedLocation.state.__TSR_key)
      )
        return location;
    },
  });
}

const unscopedPaths = new Set([
  "/",
  "/login",
  "/signup",
  "/verify-email",
  "/forgot-password",
  "/auth/callback",
  "/mfa",
  "/reset-password",
]);

export function isUnscopedPath(pathname: string) {
  return pathname.startsWith("/public/") || unscopedPaths.has(pathname);
}
