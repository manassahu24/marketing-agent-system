import { isCapability, type Capability, type Role, ROLE_MATRIX } from "@/lib/capabilities";

/**
 * Capability predicate shared by RSC pages and route handlers.
 * Server components may fall back to the static role matrix when the DB matrix has not been
 * loaded yet (e.g. during render), which is safe because both are seeded from the same source.
 */
export function can(
  actor: { role: Role; capabilities?: Set<Capability> },
  capability: string,
): boolean {
  if (actor.capabilities && actor.capabilities.size > 0) {
    return isCapability(capability) && actor.capabilities.has(capability);
  }
  return isCapability(capability) && ROLE_MATRIX[actor.role][capability] === true;
}
