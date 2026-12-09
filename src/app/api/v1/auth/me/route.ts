import { eq } from "drizzle-orm";
import { db } from "@/db";
import { clientScopes, tenants, users } from "@/db/schema";
import { success } from "@/lib/api/http";
import { CAPABILITIES, ROLE_MATRIX, type Capability } from "@/lib/capabilities";
import { ensureBootstrap } from "@/server/bootstrap";
import { route } from "@/lib/api/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/auth/me — session identity, tenant, role, client scope and effective capabilities.
 * Used by the shell and by the RBAC contract tests.
 */
export const GET = route({}, async ({ actor }) => {
  await ensureBootstrap();

  const tenantRows = await db
    .select({ id: tenants.id, name: tenants.name, slug: tenants.slug, baseCurrency: tenants.baseCurrency })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);

  const userRows = await db
    .select({ id: users.id, email: users.email, fullName: users.fullName, status: users.status })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1);

  const scopeRows = await db
    .select({ clientId: clientScopes.clientId })
    .from(clientScopes)
    .where(eq(clientScopes.membershipId, actor.membershipId));

  return success({
    user: userRows[0] ?? null,
    tenant: tenantRows[0] ?? null,
    membership: {
      id: actor.membershipId,
      role: actor.role,
      clientScope: actor.clientScope,
      scopedClientIds: scopeRows.map((row) => row.clientId),
    },
    capabilities: Array.from(actor.capabilities),
    matrix: CAPABILITIES.map((capability: Capability) => ({
      capability,
      granted: actor.capabilities.has(capability),
      roleDefault: ROLE_MATRIX[actor.role][capability] === true,
    })),
  });
});
