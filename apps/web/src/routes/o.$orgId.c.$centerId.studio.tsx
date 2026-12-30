import { createFileRoute, redirect } from "@tanstack/react-router";
import { studioPageSection, studioSection } from "../features/studio/studio-section";

/** The earlier single page: a saved address opens the page that now owns its section. */
export const Route = createFileRoute("/o/$orgId/c/$centerId/studio")({
  beforeLoad: ({ params, search }) => {
    const section = studioSection.safeParse((search as { section?: unknown }).section).data;
    if (section === "resources" || section === "closures")
      throw redirect({
        to: "/o/$orgId/c/$centerId/rooms",
        params,
        search: { section },
        replace: true,
      });
    throw redirect({
      to: "/o/$orgId/c/$centerId/instructors",
      params,
      search: { section: studioPageSection("instructors", section) },
      replace: true,
    });
  },
});
