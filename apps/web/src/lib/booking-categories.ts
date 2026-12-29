import type { BookingCategory, CategoryCapacities } from "@ftksaas/api-contracts";

export const bookingCategories = ["male", "female", "leader", "follower"] as const;

/** The categories a session keeps separate limits for; empty when only the total applies. */
export function limitedCategories(capacities: CategoryCapacities | null | undefined) {
  return bookingCategories.filter((category) => categoryCount(capacities, category) !== undefined);
}

export function categoryCount(
  capacities: CategoryCapacities | null | undefined,
  category: BookingCategory,
) {
  if (!capacities) return undefined;
  if ("male" in capacities)
    return category === "male" || category === "female" ? capacities[category] : undefined;
  return category === "leader" || category === "follower" ? capacities[category] : undefined;
}
