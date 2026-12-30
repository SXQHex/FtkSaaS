import { localDay } from "../../lib/display-date-time";
import type { AccountReadContext } from "../../lib/scoped-backend";
import { readStudioResources, type readStudioRooms, type StudioScope } from "./studio";
import {
  closuresOf,
  readStudioAgreements,
  readStudioCenterAvailability,
  readStudioCenterPrograms,
  readStudioInstructors,
  type ClosureRecord,
  type InstructorRecord,
} from "./studio-reads";
import { readStudioSetup } from "./setup";
import { BackendError } from "../../lib/backend";
import type { StudioResource, SubscriptionView } from "@ftksaas/api-contracts";

function peopleOf(instructors: InstructorRecord[]) {
  return [...new Set(instructors.map((item) => item.person.id))];
}

export async function readStudioSnapshot(
  scope: StudioScope,
  readPlan?: () => Promise<SubscriptionView>,
  readContext?: AccountReadContext,
  readRooms?: () => ReturnType<typeof readStudioRooms>,
  repeats = false,
) {
  // None of these needs an identifier from another, so an opening sends them together.
  const resourcesRead = readStudioResources(scope, readContext, readRooms);
  const instructorsRead = readStudioInstructors(scope, undefined, readContext);
  const setupRead = readStudioSetup(
    scope,
    resourcesRead,
    instructorsRead,
    readPlan,
    readContext,
    readStudioCenterAvailability(scope, readContext),
    repeats,
  );
  const [resources, instructors, programRows, setup] = await Promise.all([
    resourcesRead,
    instructorsRead,
    readStudioCenterPrograms(scope, readContext),
    setupRead,
  ]);
  const personIds = peopleOf(instructors);
  const closureResources: StudioResource[] = [
    { kind: "center", id: scope.centerId },
    ...resources.rooms.map((item) => ({ kind: "room" as const, id: item.id })),
    ...personIds
      .filter((id) =>
        instructors.some(
          (item) =>
            item.person.id === id &&
            item.person.relationships.some(
              (relationship) =>
                relationship.center_id === scope.centerId && relationship.state === "active",
            ),
        ),
      )
      .map((id) => ({ kind: "person" as const, id })),
  ];
  const programs = resources.classes.map(({ id: classId }) => ({
    classId,
    items: programRows.filter(
      ({ current }) =>
        current?.operation === "program_preview_v1" && current.values.class_id === classId,
    ),
  }));
  return { resources, instructors, setup, programs, closureResources };
}

/** `null` when the plan does not include agreements. */
export async function readStudioCenterAgreements(
  scope: StudioScope,
  { setup, instructors }: Pick<StudioBase, "setup" | "instructors">,
  readContext?: AccountReadContext,
) {
  if (setup.plan.state === "known" && setup.plan.value?.plan === "starter") return null;
  const center = setup.center.state === "known" ? setup.center.value : undefined;
  const weekStart = center && localDay(center.week.starts_at, center.timezone);
  try {
    return await readStudioAgreements(
      scope,
      peopleOf(instructors),
      readContext,
      undefined,
      weekStart,
    );
  } catch (error) {
    if (error instanceof BackendError && error.code === "PLAN_FEATURE_UNAVAILABLE") return null;
    throw error;
  }
}

/** The page's base with the lists of the tabs opened so far. */
export function studioSnapshot(
  base: StudioBase,
  closures: ClosureRecord[] = [],
  agreements: Awaited<ReturnType<typeof readStudioCenterAgreements>> = [],
) {
  return {
    ...base,
    closures: closuresOf(base.closureResources, closures),
    agreementsPlanBlocked: agreements === null,
    agreements: agreements ?? [],
  };
}
export type StudioBase = Awaited<ReturnType<typeof readStudioSnapshot>>;
export type StudioSnapshot = ReturnType<typeof studioSnapshot>;
