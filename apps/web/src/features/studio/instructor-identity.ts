import type { PersonFieldPolicy } from "@ftksaas/api-contracts";

export function writablePersonField(policy: PersonFieldPolicy | undefined) {
  return policy?.source === "person" && policy.person_update_writable === true;
}
