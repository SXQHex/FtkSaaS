import type { RegisteredRouter } from "@tanstack/react-router";

export async function preloadLinkedRoute(
  router: RegisteredRouter,
  target: EventTarget,
  previous: EventTarget | null,
) {
  const link = target instanceof Element ? target.closest("a[href]") : null;
  if (
    !(link instanceof HTMLAnchorElement) ||
    link.origin !== window.location.origin ||
    link.pathname === window.location.pathname ||
    (link.target && link.target !== "_self") ||
    link.hasAttribute("download") ||
    link.getAttribute("aria-disabled") === "true" ||
    (previous instanceof Node && link.contains(previous))
  )
    return;

  const [routes, params, destination] = router.getMatchedRoutes(link.pathname);
  if (!destination || "**" in params) return;
  try {
    const chunks = routes.map((route) => router.loadRouteChunk(route));
    await Promise.all(chunks.filter((chunk) => chunk !== undefined));
  } catch {
    // A navigation owns recovery and the visible error for a failed import.
    return;
  }
}
