import type { SessionCapacity } from "@ftksaas/api-contracts";
import { z } from "zod";

const count = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative());

export const partnerCapacitySchema = z.object({
  leader: count,
  follower: count,
});

export type ScheduleCapacityCategories =
  | { male: string; female: string }
  | z.input<typeof partnerCapacitySchema>;

/** Role limits replace the total on screen, so the total the server also enforces is their sum. */
export function partnerCapacity(value: unknown): SessionCapacity {
  const { success, data } = partnerCapacitySchema.safeParse(value);
  if (!success) throw new Error("SCHEDULE_INVALID");
  return { total: data.leader + data.follower, categories: data };
}
