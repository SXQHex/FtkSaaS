import { formatDisplayRate } from "../../lib/display-number";
import { createDisplayDateTimeFormat } from "../../lib/display-date-time";
import type { StudioWeek } from "./studio-week";
import type { InstructorEditState } from "./instructor-edit";
import type { TFunction } from "i18next";
import type { Interval, PayTerms } from "@ftksaas/api-contracts";
import type { StudioSnapshot } from "./management-snapshot";
import type { StudioViewData } from "./studio-view";

import { formatMinorAmount as money } from "../../lib/money";

function sortedUniqueNumbers(values: number[]) {
  return [...new Set(values)].sort((left, right) => left - right);
}

export const agreementFee = (terms: PayTerms) =>
  terms.components
    .map((component) =>
      component.kind === "percentage"
        ? component.rate_bps == null
          ? "—"
          : formatDisplayRate(component.rate_bps)
        : component.amount_minor == null
          ? "—"
          : money(component.amount_minor, terms.currency),
    )
    .join(" + ");

export function studioViewData(
  snapshot: StudioSnapshot,
  t: TFunction,
  localTimezone: string | undefined,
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
  const disciplines = new Map(resources.disciplines.map((item) => [item.id, item]));
  const classesById = new Map(resources.classes.map((item) => [item.id, item]));
  const classNames = new Map(
    resources.classes.map((item) => {
      const discipline = disciplines.get(item.disciplineId)?.name;
      return [item.id, discipline ? `${item.name} · ${discipline}` : item.name];
    }),
  );
  const labels = (ids?: Set<string>) => [...(ids ?? [])].flatMap((id) => classNames.get(id) ?? []);
  const currentClasses = resources.classes.filter((lesson) => lesson.active);
  const bulkAssignmentsRead = currentClasses.every(
    (lesson) => disciplines.get(lesson.disciplineId)?.studio,
  );
  const assignedClasses = new Map<string, Set<string>>();
  const classInstructors = new Map<string, Set<string>>();
  for (const discipline of resources.disciplines) {
    for (const link of discipline.studio?.instructors ?? []) {
      if (!link.class_id) continue;
      const lesson = classesById.get(link.class_id);
      if (!lesson?.active || lesson.disciplineId !== discipline.id) continue;
      const classes = assignedClasses.get(link.person_id) ?? new Set<string>();
      classes.add(link.class_id);
      assignedClasses.set(link.person_id, classes);
      const instructors = classInstructors.get(link.class_id) ?? new Set<string>();
      instructors.add(link.person_id);
      classInstructors.set(link.class_id, instructors);
    }
  }
  const activePeople = new Set(
    snapshot.instructors.filter((item) => item.active).map((item) => item.person.id),
  );
  const dateTime = center
    ? createDisplayDateTimeFormat({
        timeZone: localTimezone ?? center.timezone,
        dateStyle: "medium",
        timeStyle: "short",
      })
    : undefined;
  const agreementDay = localTimezone
    ? createDisplayDateTimeFormat({ timeZone: localTimezone, dateStyle: "medium" })
    : undefined;
  const showInstant = (value: string) => dateTime?.format(new Date(value)) ?? "—";
  const wholeDay = center
    ? createDisplayDateTimeFormat({ timeZone: center.timezone, dateStyle: "medium" })
    : undefined;
  const centerClock = center
    ? createDisplayDateTimeFormat(
        { timeZone: center.timezone, hour: "2-digit", minute: "2-digit" },
        "sv-SE",
      )
    : undefined;
  // A closure stores whole center days as midnight to midnight; its last day is the one before.
  const showPeriod = ({ starts_at, ends_at }: Interval) => {
    const ends = new Date(ends_at);
    if (
      !wholeDay ||
      [new Date(starts_at), ends].some((edge) => centerClock?.format(edge) !== "00:00")
    )
      return `${showInstant(starts_at)} – ${showInstant(ends_at)}`;
    const first = wholeDay.format(new Date(starts_at));
    const last = wholeDay.format(new Date(ends.getTime() - 1));
    return first === last ? first : `${first} – ${last}`;
  };
  const showAgreementDay = (value: string) => agreementDay?.format(new Date(value)) ?? "—";
  const names = new Map([
    ...resources.rooms.map((item) => [item.id, item.name] as const),
    ...[...people.values()].map((item) => [item.id, item.display_name] as const),
  ]);
  return {
    instructors: [...people.values()].map((person) => {
      const detail = details[person.id];
      const currentRoles = snapshot.instructors.filter((role) => role.person.id === person.id);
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
      const individualAssignments = known ? detail.assignments : undefined;
      const classIds =
        !bulkAssignmentsRead && individualAssignments
          ? individualAssignments
              .filter((assignment) => assignment.active)
              .map((assignment) => assignment.classId)
          : [...(assignedClasses.get(person.id) ?? [])];
      return {
        id: person.id,
        name: person.display_name,
        email: person.contacts?.find((item) => item.kind === "email")?.value ?? null,
        active: activePeople.has(person.id),
        classIds,
        classesRead: bulkAssignmentsRead || individualAssignments !== undefined,
        classes: labels(new Set([...classIds, ...(weekly?.teaching.get(person.id) ?? [])])),
        weeklySessions: weekly ? (weekly.instructors.get(person.id)?.size ?? 0) : null,
      };
    }),
    rooms: resources.rooms.map((item) => ({
      ...item,
      classes: labels(weekly?.rooms.get(item.id)),
      weeklySessions: weekly ? (weekly.roomSessions.get(item.id)?.size ?? 0) : null,
    })),
    roomLimit: plan?.roomLimit ?? null,
    roomsUnlimited: plan?.roomsUnlimited,
    classes: resources.classes.map((item) => {
      const programRows =
        snapshot.programs
          .find((entry) => entry.classId === item.id)
          ?.items.filter((row) => row.state === "active") ?? [];
      const schedules = programRows.flatMap((row) => {
        const current = row.current;
        return current?.operation === "program_preview_v1" && current.values.schedule
          ? [current.values.schedule]
          : [];
      });
      const discipline = disciplines.get(item.disciplineId);
      const defaults = discipline?.studio;
      const sessions = [...(weekly?.classes.get(item.id)?.values() ?? [])];
      let durations = schedules.flatMap(({ duration_minutes }) =>
        duration_minutes === undefined ? [] : [duration_minutes],
      );
      if (!durations.length && sessions.length) {
        durations = sessions.map(({ session }) =>
          Math.round((Date.parse(session.ends_at) - Date.parse(session.starts_at)) / 60000),
        );
      }
      if (!durations.length && defaults) {
        durations = [defaults.duration_minutes ?? defaults.suggested_duration_minutes];
      }
      const programCapacities = schedules.flatMap(({ capacity }) =>
        capacity ? [capacity.total] : [],
      );
      const capacities = programCapacities.length
        ? programCapacities
        : sessions.map(({ session }) => session.capacity.total);
      const roomIds = new Set(schedules.map((program) => program.room_id));
      if (!roomIds.size) {
        for (const entry of sessions) {
          for (const resource of entry.item.resources ?? []) {
            if (resource.kind === "room") roomIds.add(resource.id);
          }
        }
      }
      const instructors = new Set([
        ...(classInstructors.get(item.id) ?? []),
        ...(weekly?.teachers.get(item.id) ?? []),
      ]);
      return {
        ...item,
        discipline: discipline?.name ?? null,
        hasProgram: programRows.length > 0 || sessions.length > 0,
        instructorsRead: defaults !== undefined && weekly !== undefined,
        durations: sortedUniqueNumbers(durations),
        capacities: sortedUniqueNumbers(capacities),
        room:
          resources.rooms
            .filter((room) =>
              roomIds.size
                ? roomIds.has(room.id)
                : room.id === (defaults?.default_room_id ?? defaults?.suggested_room_id),
            )
            .map((room) => room.name)
            .join(", ") || null,
        instructor:
          [...instructors].flatMap((id) => people.get(id)?.display_name ?? []).join(", ") || null,
        weeklySessions: weekly ? sessions.length : null,
      };
    }),
    closures: snapshot.closures.map((item) => ({
      id: item.id,
      personId: item.resource.kind === "person" ? item.resource.id : null,
      period: showPeriod(item.interval),
      scope:
        item.resource.kind === "center"
          ? (center?.name ?? t(($) => $.studio.title))
          : (names.get(item.resource.id) ?? t(($) => $.studio.unavailableResource)),
      reason: t(($) => $.studio.reasonNotShared),
      affectedSessions: null,
      cancelled: item.state !== "active",
      status:
        item.state === "cancelled"
          ? t(($) => $.studio.lifecycle.cancelled)
          : item.state === "pending"
            ? t(($) => $.studio.pending)
            : item.state === "rejected"
              ? t(($) => $.studio.leaveRejected)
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
      fee: agreementFee(item.terms),
      effective: `${showAgreementDay(item.valid.starts_at)} – ${item.valid.ends_at ? showAgreementDay(item.valid.ends_at) : t(($) => $.studio.openEnded)}`,
      version: String(item.version),
      documentStatus: item.document_status,
      weeklyEstimate:
        item.weekly_estimate?.total_minor == null
          ? null
          : money(item.weekly_estimate.total_minor, item.weekly_estimate.currency),
    })),
    disciplines: resources.disciplines
      .filter((item) => item.state === "active" && item.presentation?.center?.state === "active")
      .map(({ id, name }) => ({ id, name })),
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
