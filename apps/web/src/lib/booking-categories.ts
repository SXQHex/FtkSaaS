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

/** Older sessions may carry a total below the sum of their category limits; only then does the total still decide. */
export function totalBinds(capacity: { total: number; categories?: CategoryCapacities | null }) {
  const limits = limitedCategories(capacity.categories).map(
    (category) => categoryCount(capacity.categories, category) ?? 0,
  );
  return limits.length > 0 && capacity.total < limits.reduce((sum, limit) => sum + limit, 0);
}
