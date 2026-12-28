import { describe, expect, it } from "vitest";
import {
  instructorEditDraft,
  instructorEditIntent,
  type InstructorEditState,
} from "./instructor-edit";
import type { PersonFieldPolicy } from "@ftksaas/api-contracts";

const local: PersonFieldPolicy = { source: "person", person_update_writable: true };
const native: PersonFieldPolicy = { source: "native_auth", person_update_writable: false };
const scope = {
  accountId: "019a7b00-0000-7000-8000-000000000002",
  orgId: "019a7b00-0000-7000-8000-000000000003",
  centerId: "019a7b00-0000-7000-8000-000000000004",
};
function base(): InstructorEditState {
  return {
    scope,
    classes: [],
    assignments: [],
    roles: [],
    person: {
      id: "019a7b00-0000-7000-8000-000000000006",
      version: 4,
      display_name: "Fixture",
      field_policy: {
        display_name: local,
        given_name: { ...local, person_update_writable: false },
        family_name: { ...local, person_update_writable: false },
      },
      relationships: [],
      discipline_relationships: [],
      contacts: [
        { kind: "email", value: "native@example.invalid", field_policy: native },
        {
          kind: "email",
          value: "local@example.invalid",
          verified_at: "2026-11-01T00:00:00Z",
          field_policy: local,
        },
        { kind: "phone", value: "+905550000000", field_policy: native },
      ],
    },
  };
}

describe("instructor person field policy", () => {
  it.each([undefined, { source: "account_profile", person_update_writable: false } as const])(
    "rejects protected or missing name policy before constructing a write (%j)",
    (policy) => {
      const current = base();
      if (policy) current.person.field_policy!.display_name = policy;
      else delete current.person.field_policy;
      expect(() =>
        instructorEditIntent(scope, current, { ...instructorEditDraft(current), name: "Changed" }),
      ).toThrow("PERSON_FIELD_READONLY");
      expect(instructorEditIntent(scope, current, instructorEditDraft(current)).steps).toEqual([]);
    },
  );
  it("allows a local name and keeps the exact person version", () => {
    const current = base();
    expect(
      instructorEditIntent(scope, current, { ...instructorEditDraft(current), name: "Changed" })
        .steps,
    ).toEqual([
      expect.objectContaining({ kind: "profile", version: 4, patch: { display_name: "Changed" } }),
    ]);
  });
  it.each([
    [0, ""],
    [0, "changed@example.invalid"],
    [1, "changed@example.invalid"],
    [null, "new@example.invalid"],
    [null, "native@example.invalid"],
    [2, "changed@example.invalid"],
    [99, "changed@example.invalid"],
  ])(
    "discards email fields when preparing an edit (contact %s, value %s)",
    (emailContactIndex, email) => {
      const current = base();
      const draft = { ...instructorEditDraft(current), emailContactIndex, email };
      expect(instructorEditIntent(scope, current, draft).steps).toEqual([]);
      expect(instructorEditIntent(scope, current, draft).draft).toEqual(
        instructorEditDraft(current),
      );
    },
  );
  it.each(["missing list", "missing policy"])(
    "sends only the name when the contact list or its policy is incomplete (%s)",
    (scenario) => {
      const current = base();
      if (scenario === "missing list") delete current.person.contacts;
      else delete current.person.contacts![1]!.field_policy;
      const draft = {
        ...instructorEditDraft(current),
        name: "Changed",
        emailContactIndex: scenario === "missing list" ? null : 1,
        email: "changed@example.invalid",
      };
      expect(instructorEditIntent(scope, current, draft).steps).toEqual([
        expect.objectContaining({
          kind: "profile",
          version: 4,
          patch: { display_name: "Changed" },
        }),
      ]);
    },
  );
});
