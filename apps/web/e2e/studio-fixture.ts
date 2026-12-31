import { activate } from "./device-input.js";
import type { CalendarItem, ResourceRef, RoomDeactivationEffects } from "@ftksaas/api-contracts";
import { expect, type Page, type Route } from "@playwright/test";
import type {
  OrganizationView,
  Permission,
  AgreementVersionView,
  AvailabilityRule,
  CenterSetupStatus,
  DisciplineView,
  ManagementStateView,
  PersonView,
  PersonPatch,
  ProgramSpec,
  InstructorRevocationPreview,
  ContactView,
} from "@ftksaas/api-contracts";
import { clickWorkspaceLink, mockNative, origin, restoreAuthState } from "./auth-fixture.js";

export const studioIds = {
  account: "019a7b00-0000-7000-8000-000000000002",
  org: "019a7b00-0000-7000-8000-000000000003",
  center: "019a7b00-0000-7000-8000-000000000004",
  self: "019a7b00-0000-7000-8000-000000000005",
  instructor: "019a7b00-0000-7000-8000-000000000006",
  room: "019a7b00-0000-7000-8000-000000000007",
  lesson: "019a7b00-0000-7000-8000-000000000008",
  discipline: "019a7b00-0000-7000-8000-000000000009",
  role: "019a7b00-0000-7000-8000-000000000010",
  availability: "019a7b00-0000-7000-8000-000000000011",
  agreement: "019a7b00-0000-7000-8000-000000000012",
};
const now = "2026-11-14T12:00:00Z";
const I = studioIds;
const uid = (index: number) => `019a7b00-0000-7000-8000-${String(index).padStart(12, "0")}`;
const originalPerson: PersonView = {
  id: I.instructor,
  display_name: "Örnek Eğitmen",
  version: 3,
  contacts: [],
  field_policy: {
    display_name: { source: "person", person_update_writable: true },
    given_name: { source: "person", person_update_writable: false },
    family_name: { source: "person", person_update_writable: false },
  },
  relationships: [{ center_id: I.center, kind: "instructor", state: "active" }],
  discipline_relationships: [
    {
      center_id: I.center,
      discipline_id: I.discipline,
      kind: "instructor",
      state: "active",
      version: 2,
    },
  ],
};
const discipline: DisciplineView = {
  id: I.discipline,
  name: "Tango",
  state: "active",
  version: 2,
  presentation: {
    organization: {
      description: null,
      color: null,
      icon: null,
      display_order: 0,
      public_visible: false,
      allow_center_description: true,
    },
    center: {
      id: uid(13),
      state: "active",
      version: 4,
      presentation: { description: null, public_visible: false },
    },
  },
};
export const initialAgreement: AgreementVersionView = {
  id: I.agreement,
  person_id: I.instructor,
  center_id: I.center,
  discipline_id: I.discipline,
  version: 1,
  format: "group",
  valid: { starts_at: "2026-11-01T00:00:00Z", ends_at: "2035-01-01T00:00:00Z" },
  supersedes_id: null,
  published_at: now,
  terms: {
    model: "session_fixed",
    currency: "TRY",
    components: [{ kind: "session_fixed", amount_minor: "12550" }],
    room_fee: { kind: "free", order: "after_instructor_share" },
  },
};
export type SelfRole = "owner" | "org_manager" | "center_manager" | "staff";
export type SelfScope = Pick<OrganizationView, "self_management_scope" | "self_center_permissions">;
/** What the server lists for a center manager; sale.discount needs its own grant. */
export const managerPermissions: Permission[] = [
  "center.manage",
  "policy.manage",
  "person.read",
  "person.manage",
  "person.activate",
  "invite.student",
  "schedule.read",
  "schedule.manage",
  "request.write",
  "request.resolve",
  "reservation.write",
  "reservation.capacity_override",
  "attendance.draft",
  "attendance.close",
  "attendance.correct",
  "attendance.block",
  "product.read",
  "product.manage",
  "sale.write",
  "entitlement.correct",
  "finance.read",
  "finance.collect",
  "finance.refund",
  "earnings.read",
  "earnings.manage",
  "crm.read",
  "crm.daily",
  "crm.manage",
  "report.read",
  "report.export",
  "import.execute",
  "event.manage",
  "event.register",
  "event.attendance",
  "event.close",
  "document.manage",
];
/** The grants a first staff assignment opens, with the event registration they carry. */
export const defaultStaffPermissions: Permission[] = [
  "person.read",
  "person.manage",
  "person.activate",
  "invite.student",
  "schedule.read",
  "reservation.write",
  "request.write",
  "request.resolve",
  "attendance.draft",
  "crm.read",
  "crm.daily",
  "product.read",
  "event.register",
];
export function selfScope(
  role: SelfRole,
  permissions = defaultStaffPermissions,
  centers: string[] = [I.center],
): SelfScope {
  const staff = role === "staff";
  return {
    self_management_scope: staff
      ? null
      : {
          owner: role === "owner",
          org_manager: role === "org_manager",
          managed_center_ids: role === "center_manager" ? centers : [],
        },
    self_center_permissions: centers.map((center_id) => ({
      center_id,
      center_manager: !staff,
      staff,
      permissions: staff ? permissions : managerPermissions,
    })),
  };
}
type Write = { operation: string; key: string; payload: Record<string, unknown> };
export async function mockStudio(page: Page, origins?: Parameters<typeof mockNative>[2]) {
  const native = await mockNative(page, false, origins);
  native.timeZoneName = "Europe/Istanbul";
  const state = {
    disciplineDefaults: {
      version: discipline.presentation!.center!.version,
      paired: false,
      duration: null as number | null,
      roomId: null as string | null,
    },
    native,
    self: selfScope("owner"),
    setupStatus: undefined as CenterSetupStatus | undefined,
    accountLinked: false,
    instructorInvites: new Map<
      string,
      { id: string; requested: string[]; applied: string[] | null }
    >(),
    rooms: [
      { id: I.room, name: "Ana salon", capacity: 20 as number | null, active: true, version: 2 },
    ],
    lessons: [
      {
        id: I.lesson,
        name: "Başlangıç grubu",
        disciplineId: I.discipline,
        externalOpen: false,
        waitlist: false,
        active: true,
        version: 4,
      },
    ],
    programs: [] as { classId: string; active: boolean; schedule?: ProgramSpec }[],
    people: [structuredClone(originalPerson)],
    roles: [
      {
        id: I.role,
        personId: I.instructor,
        active: true,
        version: 2,
        accountAccessGranted: null as boolean | null,
      },
    ],
    rules: [
      {
        id: I.availability,
        personId: I.instructor,
        version: 3,
        active: true,
        rule: {
          weekdays: [1, 3] as [number, ...number[]],
          local_start: "18:00:00",
          local_end: "21:00:00",
          valid_from: "2026-11-01",
          valid_until: null,
        } satisfies AvailabilityRule,
      },
    ] as {
      id: string;
      personId: string;
      version: number;
      active: boolean;
      rule: AvailabilityRule;
    }[],
    closures: [] as {
      id: string;
      state: "active" | "cancelled" | "pending" | "rejected";
      resource: { kind: "center" | "person" | "room"; id: string };
      interval: { starts_at: string; ends_at: string };
    }[],
    calendar: [] as CalendarItem[],
    agreements: [structuredClone(initialAgreement)],
    assignments: [] as {
      id: string;
      classId: string;
      personId: string;
      active: boolean;
      version: number;
    }[],
    unknownOperation: null as string | null,
    centerVersion: 7,
    impactSessions: 2,
    writes: [] as Write[],
    effects: [] as string[],
    nextWrite: "normal" as "normal" | "unknown" | "conflict",
    failedReads: new Set<string>(),
    deniedReads: new Set<string>(),
    /** Planned work each room reports; unread unless a test sets it. */
    roomEffects: undefined as RoomDeactivationEffects | undefined,
    reads: [] as string[],
    classReads: [] as { operation: string; key: Record<string, unknown> }[],
  };
  let serial = 100;
  const invitations = new Map<string, string>();
  const receipts = new Map<
    string,
    { operation_id: string; primary_id: string; version: number; replayed: boolean; related: [] }
  >();
  const send = (route: Route, data: unknown) =>
    route.fulfill({ json: { ok: true, data, trace_id: uid(99) } });
  const fail = (route: Route, code: string, retryable = false) =>
    route.fulfill({ json: { ok: false, error: { code, retryable, trace_id: uid(99) } } });
  const list = <T>(items: T[]) => ({ items, next_cursor: null, as_of: now });
  const centers = (includeSetupStatus = false) =>
    list([
      {
        id: I.center,
        name: "Fixture Center",
        timezone: "Europe/Istanbul",
        state: "active",
        accessible: true,
        version: state.centerVersion,
        ...(includeSetupStatus ? { setup_status: state.setupStatus } : {}),
      },
    ]);
  const item = (
    entityType: NonNullable<ManagementStateView["entity"]>["type"],
    id: string,
    version: number,
    active: boolean,
    current: ManagementStateView["current"],
  ): ManagementStateView => ({
    operation: current!.operation,
    entity: { type: entityType, id },
    exists: true,
    state: active ? "active" : "inactive",
    versions: [{ entity: { type: entityType, id }, version }],
    current,
    as_of: now,
  });
  await page.route("**/functions/v1/backend-v1/*", async (route) => {
    const op = new URL(route.request().url()).pathname.split("/").at(-1)!;
    if (op === "calendar_links_get_v1") {
      if (!route.request().postDataJSON().studio_program_scope) return route.fallback();
      return send(route, {
        ...list([]),
        service_ready: true,
        supported_kinds: ["lessons", "duties"],
      });
    }
    if (op === "management_work_list_v1")
      return send(route, {
        ...list([]),
        summary: {
          total: 0,
          lesson_request: 0,
          lesson_attendance: 0,
          event_attendance: 0,
          crm_followup: 0,
          application_review: 0,
        },
      });
    if (
      ![
        "calendar_get_v1",
        "organizations_list_v1",
        "centers_list_v1",
        "roles_list_v1",
        "settings_get_v1",
        "settings_catalog_get_v1",
        "subscription_get_v1",
        "disciplines_list_v1",
        "products_list_v1",
        "person_get_v1",
        "people_list_v1",
        "instructor_agreements_list_v1",
        "management_state_get_v1",
        "room_save_v1",
        "class_save_v1",
        "person_update_v1",
        "person_create_v1",
        "student_activate_v1",
        "person_discipline_set_v1",
        "account_access_send_v1",
        "role_assign_v1",
        "class_assignment_set_v1",
        "role_revoke_preview_v1",
        "role_revoke_v1",
        "availability_save_v1",
        "availability_exception_save_v1",
        "instructor_agreement_publish_v1",
      ].includes(op)
    )
      return route.fallback();
    const r = route.request().postDataJSON() as Record<string, unknown>;
    if (["settings_get_v1", "settings_catalog_get_v1"].includes(op) && r.scope !== "center")
      return route.fallback();
    if (op === "management_state_get_v1" && r.operation === "account_profile_update_v1")
      return route.fallback();
    if (op !== "organizations_list_v1") expect(r.org_id, `${op} organization`).toBe(I.org);
    if (r.center_id !== undefined) expect(r.center_id, `${op} center`).toBe(I.center);
    if (op === "calendar_get_v1") {
      expect(r.center_id).toBe(I.center);
      expect(r.include_session_summary).toBe(true);
      if (state.failedReads.has(op)) return fail(route, "TEMPORARY_FAILURE", true);
      if (state.deniedReads.has(op)) return fail(route, "FORBIDDEN");
      const interval = r.interval as { starts_at: string; ends_at: string };
      return send(
        route,
        list(
          state.calendar.filter(
            (row) =>
              Date.parse(row.starts_at) < Date.parse(interval.ends_at) &&
              Date.parse(row.ends_at) > Date.parse(interval.starts_at),
          ),
        ),
      );
    }
    if (op === "organizations_list_v1")
      return send(
        route,
        list([
          {
            id: I.org,
            name: "Fixture Studio",
            state: "active",
            access_mode: "normal",
            version: 1,
            self_context: { person_id: I.self, subscriber_number: null, centers: [] },
            ...state.self,
          },
        ]),
      );
    if (op === "centers_list_v1") return send(route, centers(Boolean(r.include_setup_status)));
    if (op === "role_revoke_preview_v1") {
      const role = state.roles.find((role) => role.id === r.assignment_id && role.active);
      if (!role || role.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
      return send(route, {
        id: uid(40),
        token: "fixture-impact-token",
        expires_at: "2035-01-01T00:00:00Z",
        assignment_id: role.id,
        assignment_version: role.version,
        sessions: [],
      } satisfies InstructorRevocationPreview);
    }
    if (op === "people_list_v1") return send(route, list(state.people));
    if (op === "roles_list_v1") {
      const own = state.self.self_center_permissions?.find((row) => row.staff);
      if (own) {
        // Staff read nobody's roles; a planning grant opens instructor and assistant names only.
        const plans = own.permissions.some((permission) =>
          ["schedule.manage", "event.manage"].includes(permission),
        );
        if (!plans || (r.role !== "instructor" && r.role !== "assistant") || r.person_id)
          return fail(route, "FORBIDDEN");
        return send(
          route,
          list(
            r.role === "instructor"
              ? state.roles
                  .filter((row) => row.active)
                  .map((row) => ({
                    id: row.id,
                    person_id: row.personId,
                    person_display_name: state.people.find((person) => person.id === row.personId)!
                      .display_name,
                    role: "instructor",
                    scope_center_id: I.center,
                    state: "active",
                    version: row.version,
                  }))
              : [],
          ),
        );
      }
      return send(
        route,
        list([
          {
            id: uid(14),
            person_id: I.self,
            role: "owner",
            scope_center_id: null,
            state: "active",
            version: 1,
          },
        ]),
      );
    }
    if (op === "settings_catalog_get_v1")
      return send(route, {
        scope: "center",
        catalog_version: 24,
        fields: [{ key: "address", group: "center", consumer: "public_profile", writable: true }],
        defaults: { address: "" },
        brand_packages: [],
        limitations: [],
      });
    if (op === "settings_get_v1")
      return send(route, {
        scope: "center",
        version: 1,
        values: { address: "Örnek test adresi" },
        overridden_fields: ["address"],
        as_of: now,
      });
    if (op === "subscription_get_v1")
      return send(route, {
        state: "active",
        plan: "pro",
        period_start: now,
        period_end: "2035-01-01T00:00:00Z",
        grace_until: null,
        cancel_at_period_end: false,
        pending_change: null,
        limits: { entries: [{ key: "rooms", unlimited: true }] },
        usage: { entries: [{ key: "rooms", value: state.rooms.length }] },
      });
    if (op === "disciplines_list_v1") {
      const defaults = state.disciplineDefaults;
      const activeRooms = state.rooms.filter((room) => room.active);
      return send(
        route,
        list([
          {
            ...discipline,
            presentation: {
              ...discipline.presentation!,
              center: { ...discipline.presentation!.center!, version: defaults.version },
            },
            ...(r.include_studio === true && {
              studio: {
                version: defaults.version,
                state: "active",
                paired: defaults.paired,
                duration_minutes: defaults.duration,
                default_room_id: defaults.roomId,
                suggested_duration_minutes: defaults.duration ?? 50,
                suggested_room_id:
                  defaults.roomId ?? (activeRooms.length === 1 ? activeRooms[0]!.id : null),
                instructors: state.assignments
                  .filter(
                    (assignment) =>
                      assignment.active &&
                      state.roles.some(
                        (role) => role.active && role.personId === assignment.personId,
                      ),
                  )
                  .filter((assignment) =>
                    state.lessons.some(
                      (lesson) =>
                        lesson.active &&
                        lesson.id === assignment.classId &&
                        lesson.disciplineId === discipline.id,
                    ),
                  )
                  .map((assignment) => ({
                    person_id: assignment.personId,
                    class_id: assignment.classId,
                  })),
              },
            }),
          },
        ]),
      );
    }
    if (op === "products_list_v1") return send(route, list([]));
    state.reads.push(op);
    if (state.failedReads.has(op)) return fail(route, "TEMPORARY_FAILURE", true);
    if (state.deniedReads.has(op)) return fail(route, "FORBIDDEN");
    if (op === "person_get_v1") {
      const person = state.people.find((person) => person.id === r.person_id);
      return person ? send(route, person) : fail(route, "NOT_FOUND");
    }
    if (op === "instructor_agreements_list_v1")
      return send(
        route,
        list(
          state.agreements.filter(({ person_id }) =>
            Array.isArray(r.person_ids)
              ? r.person_ids.includes(person_id)
              : person_id === r.person_id,
          ),
        ),
      );
    if (op === "management_state_get_v1") {
      if (state.failedReads.has(String(r.operation))) return fail(route, "TEMPORARY_FAILURE", true);
      if (state.deniedReads.has(String(r.operation))) return fail(route, "FORBIDDEN");
      const selector = r.selector as { key: Record<string, unknown> };
      const k = selector.key;
      if (r.operation === "class_save_v1" || r.operation === "class_assignment_set_v1")
        state.classReads.push({ operation: r.operation, key: k });
      if (r.operation === "room_save_v1")
        return send(
          route,
          list(
            state.rooms
              .filter((room) => !k.room_id || k.room_id === room.id)
              .map((room) =>
                item("rooms", room.id, room.version, room.active, {
                  operation: "room_save_v1",
                  values: {
                    room_id: room.id,
                    name: room.name,
                    capacity: room.capacity,
                    state: room.active ? "active" : "inactive",
                    ...(state.roomEffects ? { deactivation_effects: state.roomEffects } : {}),
                  },
                }),
              ),
          ),
        );
      if (r.operation === "class_save_v1")
        return send(
          route,
          list(
            state.lessons
              .filter((lesson) => !k.class_id || k.class_id === lesson.id)
              .filter((lesson) => !k.class_assignment_instructor_id || lesson.active)
              .map((lesson) => {
                const personId = k.class_assignment_instructor_id;
                const assignment = state.assignments.find(
                  (row) => row.classId === lesson.id && row.personId === personId,
                );
                return item("classes", lesson.id, lesson.version, lesson.active, {
                  operation: "class_save_v1",
                  values: {
                    class_id: lesson.id,
                    name: lesson.name,
                    discipline_id: lesson.disciplineId,
                    external_open: lesson.externalOpen,
                    waitlist_enabled: lesson.waitlist,
                    ...(typeof personId === "string"
                      ? {
                          instructor_assignment: {
                            person_id: personId,
                            id: assignment?.id ?? null,
                            state: assignment ? (assignment.active ? "active" : "inactive") : null,
                            version: assignment?.version ?? null,
                          },
                        }
                      : {}),
                  },
                });
              }),
          ),
        );
      if (r.operation === "role_assign_v1")
        return send(
          route,
          list(
            state.roles
              .filter((role) => !k.person_id || k.person_id === role.personId)
              .map((role) => ({
                ...(k.include_person && !state.failedReads.has("person_get_v1")
                  ? { person: state.people.find((person) => person.id === role.personId) }
                  : {}),
                ...item("role_assignments", role.id, role.version, role.active, {
                  operation: "role_assign_v1",
                  values: {
                    person_id: role.personId,
                    role: "instructor",
                    scope: { center_id: I.center },
                  },
                }),
                ...(role.accountAccessGranted === null
                  ? {}
                  : { account_access_granted: role.accountAccessGranted }),
              })),
          ),
        );
      if (r.operation === "account_access_revoke_v1") {
        const person = String(k.person_id);
        const invite = state.instructorInvites.get(person);
        return send(
          route,
          list(
            invite
              ? [
                  {
                    ...item("invitations", invite.id, 1, true, {
                      operation: "account_access_revoke_v1",
                      values: { invitation_id: invite.id, center_id: I.center, person_id: person },
                    }),
                    state: invite.applied ? "accepted" : "pending",
                    ...(k.include_pending_team_roles
                      ? {
                          instructor_classes: {
                            requested: invite.requested,
                            applied: invite.applied,
                            skipped: invite.applied
                              ? invite.requested.filter((id) => !invite.applied!.includes(id))
                              : null,
                          },
                        }
                      : {}),
                  },
                ]
              : [],
          ),
        );
      }
      if (r.operation === "account_link_remove_v1")
        return send(
          route,
          list(
            state.accountLinked
              ? [
                  item("account_links", uid(19), 1, true, {
                    operation: "account_link_remove_v1",
                    values: { person_id: String(k.person_id), link_id: uid(19) },
                  }),
                ]
              : [],
          ),
        );
      if (r.operation === "program_preview_v1")
        return send(
          route,
          list(
            state.programs.flatMap(({ classId, active, schedule }, index) => {
              if (
                !k.all_classes &&
                k.class_id !== classId &&
                !(Array.isArray(k.class_ids) && k.class_ids.includes(classId))
              )
                return [];
              const programId = uid(2500 + index);
              const current = item("program_versions", programId, 1, active, {
                operation: "program_preview_v1",
                values: {
                  class_id: classId,
                  program_id: programId,
                  timezone: "Europe/Istanbul",
                  ...(schedule ? { schedule } : {}),
                },
              });
              return [current];
            }),
          ),
        );
      if (r.operation === "availability_save_v1") {
        const resources = (
          k.all_resources
            ? state.people.map(({ id }) => ({ kind: "person", id }))
            : Array.isArray(k.resources)
              ? k.resources
              : [k.resource]
        ) as ResourceRef[];
        return send(
          route,
          list(
            state.rules
              .filter(
                (rule) =>
                  resources.some(({ kind, id }) => kind === "person" && id === rule.personId) &&
                  (!k.rule_id || k.rule_id === rule.id),
              )
              .map((rule) =>
                item("availability_rules", rule.id, rule.version, rule.active, {
                  operation: "availability_save_v1",
                  values: {
                    rule_id: rule.id,
                    resource: { kind: "person", id: rule.personId },
                    rule: rule.rule,
                  },
                }),
              ),
          ),
        );
      }
      if (r.operation === "availability_exception_save_v1") {
        if (k.impact_interval) {
          return send(route, {
            ...list([]),
            availability_impact: {
              sessions: [],
              total: state.impactSessions,
              reservations: state.impactSessions && 3,
              pending_offers: 0,
              center_version: state.centerVersion,
              proof: `studio-impact-${state.centerVersion}`,
            },
          });
        }
        const resources = (
          k.all_resources
            ? state.closures.map(({ resource }) => resource)
            : Array.isArray(k.resources)
              ? k.resources
              : [k.resource]
        ) as ResourceRef[];
        return send(
          route,
          list(
            state.closures
              .filter((closure) =>
                resources.some(
                  ({ id, kind }) => closure.resource.id === id && closure.resource.kind === kind,
                ),
              )
              .map((closure) => ({
                ...item("availability_exceptions", closure.id, 1, true, {
                  operation: "availability_exception_save_v1",
                  values: {
                    resource: closure.resource,
                    interval: closure.interval,
                    exception_id: closure.id,
                  },
                }),
                state: closure.state,
                versions: [
                  { entity: { type: "centers", id: I.center }, version: state.centerVersion },
                ],
              })),
          ),
        );
      }
      if (r.operation === "class_assignment_set_v1") {
        const assignment = state.assignments.find(
          (item) => item.classId === k.class_id && item.personId === k.person_id,
        );
        if (assignment)
          return send(
            route,
            list([
              item("class_assignments", assignment.id, assignment.version, assignment.active, {
                operation: "class_assignment_set_v1",
                values: {
                  class_id: assignment.classId,
                  person_id: assignment.personId,
                  duty: "instructor",
                  state: assignment.active ? "active" : "inactive",
                },
              }),
            ]),
          );
        return send(
          route,
          list([
            {
              operation: "class_assignment_set_v1",
              entity: null,
              exists: false,
              state: null,
              versions: [],
              as_of: now,
              current: {
                operation: "class_assignment_set_v1",
                values: {
                  class_id: String(k.class_id),
                  person_id: String(k.person_id),
                  duty: "instructor",
                },
              },
            } satisfies ManagementStateView,
          ]),
        );
      }
      if (r.operation === "person_merge_preview_v1" && k.directory === "center") {
        expect(k.status).toBe("suggested");
        expect(r.page).toEqual({ limit: 1 });
        return send(route, {
          ...list([]),
          merge_review_summary: { total: 0, filtered: 0, by_state: [] },
        });
      }
      throw new Error(`Unexpected Studio selector: ${String(r.operation)}`);
    }
    const key = String(r.operation_key);
    state.writes.push({ operation: op, key, payload: r });
    const old = receipts.get(key);
    if (old) return send(route, { ...old, replayed: true });
    if (state.nextWrite === "conflict") {
      state.nextWrite = "normal";
      return fail(route, "VERSION_CONFLICT");
    }
    if (op === "account_access_send_v1") {
      const prior = invitations.get(key);
      if (prior) return send(route, { job_id: prior, state: "pending" });
      const jobId = uid(++serial);
      invitations.set(key, jobId);
      if (Array.isArray(r.instructor_class_ids))
        state.instructorInvites.set(String(r.person_id), {
          id: uid(++serial),
          requested: r.instructor_class_ids.map(String),
          applied: null,
        });
      state.effects.push(op);
      if (state.unknownOperation === op) {
        state.unknownOperation = null;
        return route.abort("failed");
      }
      return send(route, { job_id: jobId, state: "pending" });
    }
    let primary = uid(++serial),
      version = 1;
    if (op === "room_save_v1") {
      const room = state.rooms.find((room) => room.id === r.room_id);
      if (room) {
        if (room.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
        room.name = String(r.name);
        room.capacity = r.capacity as number | null;
        room.active = r.state === "active";
        room.version++;
        primary = room.id;
        version = room.version;
      } else {
        expect(r.expected_version).toBeUndefined();
        state.rooms.push({
          id: primary,
          name: String(r.name),
          capacity: r.capacity as number | null,
          active: r.state === "active",
          version,
        });
      }
    } else if (op === "person_create_v1") {
      state.people.push({
        id: primary,
        version,
        display_name: String(r.display_name),
        field_policy: structuredClone(originalPerson.field_policy),
        contacts: (r.contacts as ContactView[]).map((contact) => ({
          ...contact,
          field_policy: { source: "person", person_update_writable: true },
        })),
        relationships: [],
        discipline_relationships: [],
      });
    } else if (op === "student_activate_v1") {
      state.people
        .find((item) => item.id === r.person_id)!
        .relationships.push({ kind: "student", center_id: I.center, state: "active" });
    } else if (op === "role_assign_v1") {
      const role = state.roles.find((role) => role.personId === r.person_id && role.active);
      if (role?.accountAccessGranted === true || !state.accountLinked)
        return fail(route, "VERSION_CONFLICT");
      if (role) {
        role.accountAccessGranted = true;
        primary = role.id;
        version = ++role.version;
      } else {
        const person = state.people.find((item) => item.id === r.person_id);
        if (!person || r.role !== "instructor") return fail(route, "NOT_FOUND");
        state.roles.push({
          id: primary,
          personId: person.id,
          active: true,
          version,
          accountAccessGranted: true,
        });
        person.relationships?.push({ center_id: I.center, kind: "instructor", state: "active" });
      }
    } else if (op === "person_discipline_set_v1") {
      const person = state.people.find((item) => item.id === r.person_id);
      if (
        !person ||
        r.kind !== "instructor" ||
        r.state !== "active" ||
        r.discipline_id !== I.discipline
      )
        return fail(route, "NOT_FOUND");
      person.discipline_relationships.push({
        center_id: I.center,
        discipline_id: I.discipline,
        kind: "instructor",
        state: "active",
        version,
      });
    } else if (op === "person_update_v1") {
      const person = state.people.find((person) => person.id === r.person_id)!;
      if (person.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
      const patch = r.patch as PersonPatch;
      if (
        patch.display_name !== undefined &&
        person.field_policy?.display_name.person_update_writable !== true
      )
        return fail(route, "FORBIDDEN");
      if (
        patch.contacts &&
        person.contacts?.some(
          (old) =>
            old.field_policy?.person_update_writable !== true &&
            !patch.contacts!.some((next) => next.kind === old.kind && next.value === old.value),
        )
      )
        return fail(route, "FORBIDDEN");
      if (patch.display_name !== undefined) person.display_name = patch.display_name;
      if (patch.contacts)
        person.contacts = patch.contacts.map((contact) => ({
          ...contact,
          ...person.contacts?.find(
            (old) => old.kind === contact.kind && old.value === contact.value,
          ),
          field_policy: person.contacts?.find(
            (old) => old.kind === contact.kind && old.value === contact.value,
          )?.field_policy ?? { source: "person", person_update_writable: true },
        }));
      primary = person.id;
      version = ++person.version;
    } else if (op === "class_assignment_set_v1") {
      const existing = state.assignments.find(
        (item) => item.classId === r.class_id && item.personId === r.person_id,
      );
      if (existing) {
        if (existing.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
        existing.active = r.state === "active";
        primary = existing.id;
        version = ++existing.version;
      } else {
        expect(r.expected_version).toBeUndefined();
        state.assignments.push({
          id: primary,
          classId: String(r.class_id),
          personId: String(r.person_id),
          active: r.state === "active",
          version,
        });
      }
    } else if (op === "role_revoke_v1") {
      const role = state.roles.find((role) => role.id === r.assignment_id)!;
      if (role.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
      expect(r.impact_approval).toEqual({ id: uid(40), token: "fixture-impact-token" });
      role.active = false;
      primary = role.id;
      version = ++role.version;
    } else if (op === "class_save_v1") {
      const lesson = state.lessons.find((lesson) => lesson.id === r.class_id);
      if (!lesson) throw new Error("Fixture expects an existing class");
      if (lesson.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
      lesson.name = String(r.name);
      lesson.disciplineId = String(r.discipline_id);
      lesson.externalOpen = Boolean(r.external_open);
      if (r.waitlist_enabled !== undefined) lesson.waitlist = Boolean(r.waitlist_enabled);
      primary = lesson.id;
      version = ++lesson.version;
    } else if (op === "availability_save_v1") {
      const rule = state.rules.find((rule) => rule.id === r.rule_id);
      if (rule) {
        if (rule.version !== r.expected_version) return fail(route, "VERSION_CONFLICT");
        if (!rule.active) return fail(route, "VERSION_CONFLICT");
        if (r.action === "retire") {
          expect(r.resource).toEqual({ kind: "person", id: rule.personId });
          expect(typeof r.reason === "string" && Boolean(r.reason.trim())).toBe(true);
          expect(r.rule).toBeUndefined();
          rule.active = false;
        } else rule.rule = r.rule as AvailabilityRule;
        rule.version++;
        primary = rule.id;
        version = rule.version;
      } else {
        expect(r.expected_version).toBeUndefined();
        state.rules.push({
          id: primary,
          personId: (r.resource as { id: string }).id,
          active: true,
          version,
          rule: r.rule as AvailabilityRule,
        });
      }
    } else if (op === "availability_exception_save_v1") {
      if (r.expected_version !== state.centerVersion) return fail(route, "VERSION_CONFLICT");
      if (
        r.session_action === "cancel" &&
        r.impact_proof !== `studio-impact-${state.centerVersion}`
      )
        return fail(route, "PREVIEW_STALE");
      if (r.action === "approve" || r.action === "reject") {
        const closure = state.closures.find((item) => item.id === r.exception_id);
        if (!closure || closure.state !== "pending") return fail(route, "INVALID_STATE_TRANSITION");
        expect(r.resource).toEqual(closure.resource);
        expect(r.interval).toBeUndefined();
        closure.state = r.action === "approve" ? "active" : "rejected";
        primary = closure.id;
      } else if (r.action === "cancel") {
        const closure = state.closures.find((item) => item.id === r.exception_id);
        if (!closure || closure.state !== "active") return fail(route, "VERSION_CONFLICT");
        expect(r.resource).toEqual(closure.resource);
        expect(typeof r.reason === "string" && Boolean(r.reason.trim())).toBe(true);
        expect(r.interval).toBeUndefined();
        closure.state = "cancelled";
        primary = closure.id;
      } else
        state.closures.push({
          id: primary,
          state: "active",
          resource: r.resource as (typeof state.closures)[number]["resource"],
          interval: r.interval as { starts_at: string; ends_at: string },
        });
      state.centerVersion++;
      version = state.centerVersion;
    } else if (op === "instructor_agreement_publish_v1") {
      const predecessor = r.supersedes_id
        ? state.agreements.find((agreement) => agreement.id === r.supersedes_id)
        : undefined;
      if (
        predecessor &&
        (predecessor.version !== r.expected_version ||
          state.agreements.some((agreement) => agreement.supersedes_id === predecessor.id))
      )
        return fail(route, "VERSION_CONFLICT");
      version = predecessor ? predecessor.version + 1 : 1;
      const valid = r.valid as AgreementVersionView["valid"];
      const storedInstant = (value: string) => new Date(value).toISOString().replace(".000Z", "Z");
      state.agreements.push({
        id: primary,
        person_id: String(r.person_id),
        center_id: I.center,
        discipline_id: String(r.discipline_id),
        format: r.format as AgreementVersionView["format"],
        valid: {
          starts_at: storedInstant(valid.starts_at),
          ends_at: valid.ends_at ? storedInstant(valid.ends_at) : null,
        },
        terms: r.terms as AgreementVersionView["terms"],
        supersedes_id: predecessor?.id ?? null,
        version,
        published_at: now,
      });
    } else throw new Error(`Unexpected Studio writer: ${op}`);
    const receipt = {
      operation_id: uid(++serial),
      primary_id: primary,
      version,
      replayed: false,
      related: [] as [],
    };
    receipts.set(key, receipt);
    state.effects.push(op);
    if (state.nextWrite === "unknown" || state.unknownOperation === op) {
      state.unknownOperation = null;
      state.nextWrite = "normal";
      return route.abort("failed");
    }
    return send(route, receipt);
  });
  return Object.assign(state, {
    acceptInstructorInvitation(personId: string) {
      const invite = state.instructorInvites.get(personId);
      if (!invite || invite.applied) throw new Error("Fixture instructor invitation missing");
      state.accountLinked = true;
      invite.applied = invite.requested.filter((id) =>
        state.lessons.some((lesson) => lesson.id === id && lesson.active),
      );
      state.roles.push({
        id: uid(++serial),
        personId,
        active: true,
        version: 1,
        accountAccessGranted: true,
      });
      for (const classId of invite.applied) {
        const person = state.people.find((candidate) => candidate.id === personId);
        const disciplineId = state.lessons.find((lesson) => lesson.id === classId)?.disciplineId;
        if (
          person &&
          disciplineId &&
          !person.discipline_relationships.some((row) => row.discipline_id === disciplineId)
        )
          person.discipline_relationships.push({
            center_id: I.center,
            discipline_id: disciplineId,
            kind: "instructor",
            state: "active",
            version: 1,
          });
        state.assignments.push({ id: uid(++serial), classId, personId, active: true, version: 1 });
      }
    },
  });
}
export async function openStudio(page: Page) {
  await restoreAuthState(page);
  await page.goto(`${origin}/account`);
  await expect(page).toHaveURL(`${origin}/account`);
  await expect(page.getByRole("heading", { name: "Hesabım", exact: true })).toBeVisible();
  await clickWorkspaceLink(page, "Eğitmenler");
  await expect(page).toHaveURL(`${origin}/o/${I.org}/c/${I.center}/instructors`);
  await expect(
    page.getByRole("heading", { name: "Eğitmenler", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Örnek Eğitmen/ })).toBeVisible();
}

const roomTabs = ["Dersler ve salonlar", "Salon uygunluğu", "Çalışma günleri ve tatiller"];
/** Opens a studio tab on the page that owns it, through the menu when the other page is open. */
export async function openStudioTab(page: Page, name: string) {
  const owner = roomTabs.includes(name) ? "Salonlar ve dersler" : "Eğitmenler";
  const heading = page.getByRole("heading", { level: 1, name: owner, exact: true });
  if (!(await heading.isVisible())) await clickWorkspaceLink(page, owner);
  await expect(heading).toBeVisible();
  await activate(page.getByRole("tab", { name, exact: true }));
}

export async function openStudioClosureForm(page: Page) {
  await openStudioTab(page, "Çalışma günleri ve tatiller");
  await activate(page.getByRole("button", { name: "Tatil ekle", exact: true }));
  return page.getByRole("dialog");
}

export async function selectStudioAvailabilityResource(page: Page, resource: string) {
  await openStudioTab(page, resource.startsWith("room:") ? "Salon uygunluğu" : "Uygunluk");
  const picker = page.getByLabel("Kaynak", { exact: true });
  await picker.selectOption(resource);
  return picker;
}

// Warm and revisit the real assignment picker in the same document/query lifetime.
export async function studioScheduleChoice(page: Page, instructorId: string, eligible: boolean) {
  await clickWorkspaceLink(page, "Ders programı");
  await activate(page.getByRole("button", { name: "Seans ekle", exact: true }));
  const panel = page.getByRole("dialog");
  await expect(
    panel.locator(`#schedule-create-instructor option[value="${instructorId}"]`),
  ).toHaveCount(eligible ? 1 : 0);
  await activate(panel.getByRole("button", { name: "Vazgeç", exact: true }));
  await clickWorkspaceLink(page, "Eğitmenler");
  await expect(
    page.getByRole("heading", { name: "Eğitmenler", exact: true, level: 1 }),
  ).toBeVisible();
}
export async function mockStudioCalendar(page: Page) {
  await page.route("**/functions/v1/backend-v1/calendar_get_v1", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: { items: [], next_cursor: null, as_of: "2026-11-18T08:00:00Z" },
        trace_id: studioIds.role,
      },
    }),
  );
}
