import type { StudioWeek } from "./studio-week";
import type { InstructorEditState } from "./instructor-edit";
import type { TFunction } from "i18next";
import type { StudioSnapshot } from "./management-snapshot";
import type { StudioViewData } from "./studio-view";

import { formatMinorAmount as money } from "../../lib/money";

export function studioViewData(
  snapshot: StudioSnapshot,
  t: TFunction,
  details: Record<string, InstructorEditState> = {},
  weekly?: StudioWeek,
): StudioViewData {
  const { resources, setup } = snapshot;
  const base = `/o/${encodeURIComponent(setup.scope.orgId)}/c/${encodeURIComponent(setup.scope.centerId)}`;
  const center = setup.center.state === "known" ? setup.center.value : null;
  const plan = setup.plan.state === "known" ? setup.plan.value : null;
  const validInstructors = setup.instructors.ready;
  const instructorsKnown = validInstructors !== null && setup.instructors.unread === 0;
  const hasSeries = snapshot.programs.some((entry) =>
    entry.items.some(
      (item) => item.exists && item.entity?.type === "program_versions" && item.state === "active",
    ),
  );
  const people = new Map(snapshot.instructors.map((item) => [item.person.id, item.person]));
  const classNames = new Map(resources.classes.map((item) => [item.id, item.name]));
  const labels = (ids?: Set<string>) => [...(ids ?? [])].flatMap((id) => classNames.get(id) ?? []);
  const activePeople = new Set(
    snapshot.instructors.filter((item) => item.active).map((item) => item.person.id),
  );
  const utc = (value: string) =>
    `${new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC", dateStyle: "short", timeStyle: "short" }).format(new Date(value))} UTC`;
  const names = new Map([
    ...resources.rooms.map((item) => [item.id, item.name] as const),
    ...[...people.values()].map((item) => [item.id, item.display_name] as const),
  ]);
  return {
    instructors: [...people.values()].map((person) => {
      const detail = details[person.id];
      const currentRoles = snapshot.instructors.filter((role) => role.person.id === person.id);
      const currentClasses = resources.classes.filter((lesson) => lesson.active);
      const known =
        detail &&
        detail.person.version === person.version &&
        detail.roles.length === currentRoles.length &&
        detail.roles.every((role) =>
          currentRoles.some(
            (current) =>
              current.assignmentId === role.assignmentId &&
              current.version === role.version &&
              current.active === role.active,
          ),
        ) &&
        detail.classes.filter((lesson) => lesson.active).length === currentClasses.length &&
        currentClasses.every((lesson) =>
          detail.classes.some(
            (current) => current.id === lesson.id && current.version === lesson.version,
          ),
        );
      const classIds = known
        ? (detail.assignments
            ?.filter((assignment) => assignment.active)
            .map((assignment) => assignment.classId) ?? [])
        : [];
      return {
        id: person.id,
        name: person.display_name,
        email: person.contacts?.find((item) => item.kind === "email")?.value ?? null,
        active: activePeople.has(person.id),
        classIds,
        classes: labels(new Set([...classIds, ...(weekly?.teaching.get(person.id) ?? [])])),
        weeklySessions:
          weekly && activePeople.has(person.id)
            ? (weekly.instructors.get(person.id)?.size ?? 0)
            : null,
      };
    }),
    rooms: resources.rooms.map((item) => ({
      ...item,
      usage: null,
      classes: labels(weekly?.rooms.get(item.id)),
    })),
    roomLimit: plan?.roomLimit ?? null,
    roomsUnlimited: plan?.roomsUnlimited,
    classes: resources.classes.map((item) => {
      const programs = snapshot.programs
        .find((entry) => entry.classId === item.id)
        ?.items.filter((entry) => entry.state === "active");
      const projection = programs?.length === 1 ? programs[0]?.current : undefined;
      const program =
        projection?.operation === "program_preview_v1" ? projection.values.schedule : undefined;
      // Several active program windows do not define a single class default.
      return {
        ...item,
        duration: program?.duration_minutes ?? null,
        capacity: program?.capacity.total ?? null,
        room: program?.room_id
          ? (resources.rooms.find((room) => room.id === program.room_id)?.name ?? null)
          : null,
        instructor:
          [...(weekly?.teachers.get(item.id) ?? [])]
            .flatMap((id) => people.get(id)?.display_name ?? [])
            .join(", ") || null,
        weeklySessions: weekly ? (weekly.classes.get(item.id)?.size ?? 0) : null,
      };
    }),
    closures: snapshot.closures.map((item) => ({
      id: item.id,
      period: `${utc(item.interval.starts_at)} – ${utc(item.interval.ends_at)}`,
      scope: names.get(item.resource.id) ?? t(($) => $.studio.unavailableResource),
      reason: t(($) => $.studio.reasonNotShared),
      affectedSessions: null,
      cancelled: item.state === "cancelled",
      status:
        item.state === "cancelled"
          ? t(($) => $.studio.lifecycle.cancelled)
          : new Date(item.interval.ends_at).getTime() <= Date.now()
            ? t(($) => $.studio.past)
            : t(($) => $.studio.active),
      past: new Date(item.interval.ends_at).getTime() <= Date.now(),
    })),
    agreementsPlanBlocked: snapshot.agreementsPlanBlocked,
    agreements: snapshot.agreements.map((item) => ({
      id: item.id,
      instructorId: item.person_id,
      instructor:
        people.get(item.person_id)?.display_name ?? t(($) => $.studio.unavailableResource),
      model: t(($) => $.studio.payModels[item.terms.model]),
      fee: item.terms.components
        .map((component) =>
          component.kind === "percentage"
            ? component.rate_bps == null
              ? "—"
              : `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 }).format(component.rate_bps / 100)}%`
            : component.amount_minor == null
              ? "—"
              : money(component.amount_minor, item.terms.currency),
        )
        .join(" + "),
      effective: `${utc(item.valid.starts_at)} – ${item.valid.ends_at ? utc(item.valid.ends_at) : t(($) => $.studio.openEnded)}`,
      version: String(item.version),
      weeklyEstimate: null,
    })),
    disciplines: resources.disciplines
      .filter((item) => item.state === "active" && item.presentation?.center?.state === "active")
      .map(({ id, name }) => ({ id, name })),
    compatibility: [],
    availability: {},
    setup: [
      {
        key: "details",
        action: t(($) => $.studio.settings),
        label: t(($) => $.studio.setupLabels.details),
        description: center
          ? t(($) => $.studio.setupDetailsDescription)
          : t(($) => $.studio.setupReadUnavailable),
        complete:
          center?.address == null
            ? null
            : Boolean(center.name.trim() && center.timezone && center.address.trim()),
        href: `${base}/settings`,
        route: "/o/$orgId/c/$centerId/settings",
        available: Boolean(center?.addressWritable),
      },
      {
        key: "room",
        label: t(($) => $.studio.room),
        description: t(($) => $.studio.setupRoomCount, { count: setup.activeRooms }),
        complete: setup.activeRooms > 0,
        tab: "resources",
      },
      {
        key: "class",
        label: t(($) => $.studio.classTypes),
        description: t(($) => $.studio.setupClassCount, { count: setup.activeClasses }),
        complete: setup.activeClasses > 0,
        tab: "resources",
      },
      {
        key: "instructors",
        label: t(($) => $.studio.setupLabels.instructors),
        description: instructorsKnown
          ? t(($) => $.studio.setupAvailabilityCount, {
              ready: validInstructors,
              total: setup.instructors.count,
            })
          : t(($) => $.studio.setupReadUnavailable),
        complete:
          setup.instructors.count === 0
            ? false
            : instructorsKnown
              ? validInstructors === setup.instructors.count
              : null,
        tab: "availability",
      },
      {
        key: "products",
        action: t(($) => $.products.title),
        label: t(($) => $.studio.setupLabels.products),
        description:
          setup.products.state === "known"
            ? t(($) => $.studio.setupProductCount, { count: setup.products.value })
            : t(($) => $.studio.setupReadUnavailable),
        complete: setup.products.state === "known" ? setup.products.value > 0 : null,
        href: `${base}/products`,
        route: "/o/$orgId/c/$centerId/products",
      },
      {
        key: "documents",
        action: t(($) => $.studio.setupDocuments),
        label: t(($) => $.studio.setupLabels.documents),
        description:
          setup.documents === null
            ? t(($) => $.studio.setupDocumentUnknown)
            : setup.documents
              ? t(($) => $.studio.setupDocumentPublished)
              : t(($) => $.studio.setupDocumentMissing),
        complete: setup.documents,
        href: `${base}/documents`,
        route: "/o/$orgId/c/$centerId/documents",
      },
      {
        key: "program",
        action: t(($) => $.studio.setupProgram),
        label: t(($) => $.studio.setupLabels.program),
        description: hasSeries
          ? t(($) => $.studio.setupSeriesKnown)
          : weekly?.hasSession
            ? t(($) => $.studio.setupSessionKnown)
            : t(($) => $.studio.setupSingleSessionUnknown),
        complete: hasSeries || weekly?.hasSession ? true : null,
        href: `${base}/schedule`,
        route: "/o/$orgId/c/$centerId/schedule",
      },
      {
        key: "invitation",
        action: t(($) => $.access.invitations),
        label: t(($) => $.studio.setupLabels.invitation),
        description:
          setup.invitations === null
            ? t(($) => $.studio.setupInvitationUnknown)
            : setup.invitations
              ? t(($) => $.studio.setupInvitationSent)
              : t(($) => $.studio.setupInvitationMissing),
        complete: setup.invitations,
        href: `${base}/access`,
        route: "/o/$orgId/c/$centerId/access",
      },
    ],
  };
}
