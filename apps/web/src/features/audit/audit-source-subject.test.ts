import { describe, expect, it } from "vitest";
import { sourceNames, sourceSubject } from "./audit-subject";

const id = "0190a000-0000-7000-8000-000000000001";
const row = (type: "sessions" | "role_assignments" | "product_versions", extra: object) => ({
  subject: { type, id },
  ...extra,
});

describe("audit source subject", () => {
  it("does not read a table code or a repeated name as a title", () => {
    expect(sourceNames(row("sessions", { subject_title: "sessions" }))).toEqual({});
    expect(sourceNames(row("sessions", { subject_title: null }))).toEqual({});
    expect(
      sourceNames(row("role_assignments", { subject_title: "Ada", subject_person_display: "Ada" })),
    ).toEqual({ title: "Ada" });
  });

  it("takes the time, role and version from the row", () => {
    const starts_at = "2026-11-06T15:00:00Z";
    expect(
      sourceSubject(
        row("sessions", {
          subject_title: null,
          subject_person_display: "Ada",
          subject_context: { starts_at },
        }),
      ),
    ).toEqual({ kind: "session", startsAt: starts_at, person: "Ada" });
    expect(
      sourceSubject(
        row("role_assignments", { subject_title: "Ada", subject_context: { role: "staff" } }),
      ),
    ).toEqual({ kind: "role", name: "Ada", role: "staff" });
    expect(
      sourceSubject(
        row("product_versions", {
          subject_title: "8 derslik paket",
          subject_context: { version_label: "v3" },
        }),
      ),
    ).toEqual({ kind: "name", name: "8 derslik paket", version: "3" });
  });

  it("leaves the subject to its own read when the source gives no context", () => {
    expect(sourceSubject(row("sessions", { subject_title: "Salsa" }))).toBeUndefined();
    expect(
      sourceSubject(row("role_assignments", { subject_context: { role: "unknown_role" } })),
    ).toBeUndefined();
  });
});
