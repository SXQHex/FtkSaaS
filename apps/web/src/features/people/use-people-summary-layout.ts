import { useSyncExternalStore } from "react";

const memberSummaryLayout = "(min-width: 1181px)";

function hasRoomForMemberSummary() {
  return window.matchMedia(memberSummaryLayout).matches;
}

function subscribeMemberSummaryLayout(onChange: () => void) {
  const viewport = window.matchMedia(memberSummaryLayout);
  viewport.addEventListener("change", onChange);
  return () => viewport.removeEventListener("change", onChange);
}

export function usePeopleSummaryLayout() {
  return useSyncExternalStore(subscribeMemberSummaryLayout, hasRoomForMemberSummary, () => false);
}
