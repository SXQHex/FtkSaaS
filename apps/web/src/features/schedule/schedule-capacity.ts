import { z } from "zod";

const count = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative());

export const partnerCapacitySchema = z.object({
  leader: count,
  follower: count,
});

export type ScheduleCapacityCategories =
  | { male: string; female: string }
  | z.input<typeof partnerCapacitySchema>;
