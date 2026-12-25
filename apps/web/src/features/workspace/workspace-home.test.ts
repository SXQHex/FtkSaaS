import { expect, it } from "vitest";
import type { CenterView, OrganizationView } from "@ftksaas/api-contracts";
import { entryHref, workspaceHome } from "./workspace-home";
import type { readWorkspace } from "./workspace";

type Workspace = Awaited<ReturnType<typeof readWorkspace>>;
const org = "019a7b00-0000-7000-8000-000000000002";
const person = "019a7b00-0000-7000-8000-000000000003";
const first = "019a7b00-0000-7000-8000-000000000004";
const second = "019a7b00-0000-7000-8000-000000000005";
const customer = {};
const operator = { platform_scope: { organizations: true } } as Parameters<typeof entryHref>[0];

const center = (id: string, state: CenterView["state"] = "active"): CenterView => ({
  id,
  name: id,
  timezone: "Europe/Istanbul",
  state,
  accessible: true,
  version: 1,
});
const duty = (kind: "instructor" | "student") => ({
  person_id: person,
  subscriber_number: null,
  centers: [
    {
      center_id: first,
      instructor: kind === "instructor",
      student: kind === "student",
      assistant: false,
    },
  ],
});
const owner = { owner: true, org_manager: false, managed_center_ids: [] };
const studio = (fields: Partial<OrganizationView> = {}): OrganizationView => ({
  id: org,
  name: "Fixture Studio",
  state: "active",
  access_mode: "normal",
  version: 1,
  self_context: null,
  ...fields,
});
const view = (selected?: OrganizationView, centers: CenterView[] = [center(first)]): Workspace => ({
  organizations: selected ? [selected] : [],
  selected,
  centers: selected ? centers : [],
});
const overview = (id: string) => `/o/${org}/c/${id}/overview`;

it("opens the first page of each role's own panel", () => {
  expect(workspaceHome(view(studio({ self_management_scope: owner })))).toBe(overview(first));
  expect(
    workspaceHome(
      view(
        studio({
          self_center_permissions: [
            { center_id: first, center_manager: false, staff: true, permissions: [] },
          ],
        }),
      ),
    ),
  ).toBe(overview(first));
  expect(workspaceHome(view(studio({ self_context: duty("instructor") })))).toBe(
    `/instructor/today?org=${org}&center=${first}`,
  );
  expect(workspaceHome(view(studio({ self_context: duty("student") })))).toBe(
    `/member/classes?org=${org}&center=${first}`,
  );
  expect(workspaceHome(view(studio()))).toBeUndefined();
});

it("opens only an active center, and the chosen one when there are several", () => {
  const managed = studio({ self_management_scope: owner });
  expect(workspaceHome(view(managed, [center(first), center(second)]))).toBeUndefined();
  expect(workspaceHome(view(managed, [center(first), center(second)]), second)).toBe(
    overview(second),
  );
  expect(workspaceHome(view(managed, [center(first), center(second, "inactive")]))).toBe(
    overview(first),
  );
  expect(workspaceHome(view(managed, [center(second, "inactive")]), second)).toBeUndefined();
});

it("keeps the account page for a missing, unfinished or closed studio", () => {
  expect(entryHref(customer, view(), true)).toBe("/account");
  for (const access_mode of ["bootstrap", "closed"] as const)
    expect(
      entryHref(customer, view(studio({ self_management_scope: owner, access_mode })), true),
    ).toBe("/account");
  expect(entryHref(customer, view(studio({ self_management_scope: owner }), []), true)).toBe(
    "/account",
  );
});

it("asks for a studio or center only when there are several", () => {
  const managed = studio({ self_management_scope: owner });
  expect(entryHref(customer, view(managed, [center(first), center(second)]), false)).toBe(
    `/account/workspace?org=${org}`,
  );
  expect(
    entryHref(
      customer,
      { organizations: [managed, { ...managed, id: second }], selected: undefined, centers: [] },
      false,
    ),
  ).toBe("/account/workspace");
});

it("offers the platform choice to an operator after signing in, not on every opening", () => {
  const managed = view(studio({ self_management_scope: owner }));
  expect(entryHref(operator, managed, true)).toBe("/account/workspace");
  expect(entryHref(operator, managed, false)).toBe(overview(first));
});
