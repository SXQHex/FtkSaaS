import type { BookingCategory, CategoryCapacities } from "@ftksaas/api-contracts";

export const bookingCategories = ["male", "female", "leader", "follower"] as const;

export function categoryCount(
  capacities: CategoryCapacities | null | undefined,
  category: BookingCategory,
) {
  if (!capacities) return undefined;
  if ("male" in capacities)
    return category === "male" || category === "female" ? capacities[category] : undefined;
  return category === "leader" || category === "follower" ? capacities[category] : undefined;
}
