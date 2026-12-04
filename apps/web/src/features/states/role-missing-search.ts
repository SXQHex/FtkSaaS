import { z } from "zod";

export const roleMissingSearch = z.object({
  org: z.uuid().optional(),
  center: z.uuid().optional(),
});
