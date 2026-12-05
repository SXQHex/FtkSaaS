import { z } from "zod";

export const studioSection = z.enum([
  "instructors",
  "resources",
  "availability",
  "closures",
  "agreements",
]);
export type StudioSection = z.infer<typeof studioSection>;
