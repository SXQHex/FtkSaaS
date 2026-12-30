import {
  settingsLayout,
  type SettingsCardKey,
  type SettingsFieldKey,
  type SettingsSection,
} from "./settings-layout";

const all = settingsLayout.map(({ key }) => key);

/**
 * Each page owns one scope and its sections. "settings" is the earlier single page: it keeps every
 * section and its scope choice until the new pages are accepted.
 */
export const settingsPages = {
  settings: { path: "/o/$orgId/c/$centerId/settings", sections: all },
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
