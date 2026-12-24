import { expect, it } from "vitest";
import { linkedPermissionReads, linkedPermissions, teamPermissions } from "./settings-team";

it("lists the reads and the planning permissions, without the capacity exception", () => {
  expect(teamPermissions).toEqual(
    expect.arrayContaining([
      "person.read",
      "schedule.read",
      "product.read",
      "crm.read",
      "schedule.manage",
      "event.manage",
    ]),
  );
  expect(teamPermissions).not.toContain("reservation.capacity_override");
  expect(new Set(teamPermissions).size).toBe(teamPermissions.length);
});

it("opens the reads a write needs and leaves other permissions alone", () => {
  expect(linkedPermissions("sale.write", true)).toEqual(["person.read", "product.read"]);
  expect(linkedPermissions("event.manage", true)).toEqual(["schedule.read"]);
  expect(linkedPermissions("person.read", true)).toEqual([]);
});

it("closes every write that needs a closed read", () => {
  expect(new Set(linkedPermissions("schedule.read", false))).toEqual(
    new Set([
      "reservation.write",
      "request.write",
      "request.resolve",
      "attendance.draft",
      "schedule.manage",
      "event.manage",
    ]),
  );
  expect(linkedPermissions("crm.read", false)).toEqual(["crm.daily"]);
  expect(linkedPermissions("sale.write", false)).toEqual([]);
  for (const reads of Object.values(linkedPermissionReads))
    for (const read of reads) expect(teamPermissions).toContain(read);
});
