import { z } from "zod";

export const studioSection = z.enum([
  "instructors",
  "resources",
  "availability",
  "closures",
  "agreements",
]);
export type StudioSection = z.infer<typeof studioSection>;

/** Each page opens on its first section and reads the same studio records.
 */
export const studioPageSections = {
  instructors: ["instructors", "availability", "closures", "agreements"],
  rooms: ["resources", "availability", "closures"],
} as const satisfies Record<string, readonly StudioSection[]>;
export type StudioPageKey = keyof typeof studioPageSections;

export function studioPageSection(page: StudioPageKey, value: unknown): StudioSection | undefined {
  return studioPageSections[page].find((section) => section === value);
}
