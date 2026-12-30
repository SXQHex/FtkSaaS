import type { workspaceRoles } from "../workspace/workspace";
import type { SettingsCardKey, SettingsFieldKey, SettingsSection } from "./settings-layout";

/** Each page owns one scope and its sections. */
export const settingsPages = {
  organization: {
    path: "/o/$orgId/c/$centerId/organization",
    level: "organization",
    sections: [
      "genel",
      "kurallar",
      "politika",
      "bildirim",
      "sablon",
      "yayin",
      "organizasyon",
      "gecmis",
    ],
    hidden: ["ay-sube", "ay-tz"],
  },
  plan: {
    path: "/o/$orgId/c/$centerId/plan",
    level: "organization",
    sections: ["plan"],
  },
  team: { path: "/o/$orgId/c/$centerId/team", sections: ["ekip"] },
  center: {
    path: "/o/$orgId/c/$centerId/center-settings",
    level: "center",
    sections: ["genel", "kurallar", "politika", "bildirim", "sablon", "yayin", "gecmis"],
    hidden: ["ay-ad", "ay-marka"],
  },
} as const satisfies Record<
  string,
  {
    path: string;
    level?: "organization" | "center";
    sections: readonly SettingsSection[];
    /** Cards and fields that only the other scope can change. */
    hidden?: readonly (SettingsCardKey | SettingsFieldKey)[];
  }
>;
export type SettingsPageKey = keyof typeof settingsPages;

export function settingsPageSection(
  page: SettingsPageKey,
  value: unknown,
): SettingsSection | undefined {
  return settingsPages[page].sections.find((section) => section === value);
}

/** The page that shows a section to these roles; without a center role that is the organization's. */
export function settingsSectionPage(
  section: SettingsSection,
  roles: ReturnType<typeof workspaceRoles>,
): SettingsPageKey {
  const organizationOnly =
    !roles.includes("center_manager") && (roles.includes("owner") || roles.includes("org_manager"));
  const order: SettingsPageKey[] = organizationOnly
    ? ["organization", "plan", "team"]
    : ["center", "organization", "plan", "team"];
  return order.find((page) => settingsPageSection(page, section)) ?? "center";
}

export function settingsSectionHref(
  scope: { orgId: string; centerId: string },
  section: SettingsSection,
  roles: ReturnType<typeof workspaceRoles>,
) {
  const path = settingsPages[settingsSectionPage(section, roles)].path
    .replace("$orgId", encodeURIComponent(scope.orgId))
    .replace("$centerId", encodeURIComponent(scope.centerId));
  return `${path}?${new URLSearchParams({ section })}`;
}
