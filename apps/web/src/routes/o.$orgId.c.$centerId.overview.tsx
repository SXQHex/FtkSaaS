import { createFileRoute, redirect } from "@tanstack/react-router";

/** The earlier first page: a saved address opens the schedule, which now lists the pending work. */
export const Route = createFileRoute("/o/$orgId/c/$centerId/overview")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/o/$orgId/c/$centerId/schedule", params, replace: true });
  },
});
