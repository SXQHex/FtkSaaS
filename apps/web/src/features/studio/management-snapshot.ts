import type { AccountReadContext } from "../../lib/scoped-backend";
import { readStudioResources, type readStudioRooms, type StudioScope } from "./studio";
import {
  closuresOf,
  readStudioAgreements,
  readStudioCenterAvailability,
  readStudioCenterClosures,
  readStudioCenterPrograms,
  readStudioInstructors,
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
  );
  const agreementRead = Promise.all([setupRead, instructorsRead]).then(([{ center }, people]) => {
    const value = center.state === "known" ? center.value : undefined;
    const weekStart = value
      ? new Intl.DateTimeFormat("sv-SE", { timeZone: value.timezone }).format(
          new Date(value.week.starts_at),
        )
      : undefined;
    return readStudioAgreements(scope, peopleOf(people), readContext, undefined, weekStart);
  });
  const [resources, instructors, agreements, programRows, centerClosures, setup] =
    await Promise.all([
      resourcesRead,
      instructorsRead,
      agreementRead.catch((error: unknown) => {
        if (error instanceof BackendError && error.code === "PLAN_FEATURE_UNAVAILABLE") return null;
        throw error;
      }),
      readStudioCenterPrograms(scope, readContext),
      readStudioCenterClosures(scope, readContext),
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
  const agreementsPlanBlocked =
    agreements === null || (setup.plan.state === "known" && setup.plan.value?.plan === "starter");
  return {
    resources,
    instructors,
    setup,
    agreementsPlanBlocked,
    agreements: agreementsPlanBlocked ? [] : agreements,
    programs,
    closureResources,
    closures: closuresOf(closureResources, centerClosures),
  };
}
export type StudioSnapshot = Awaited<ReturnType<typeof readStudioSnapshot>>;
