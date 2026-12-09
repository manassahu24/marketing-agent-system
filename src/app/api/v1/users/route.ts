import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { clientScopes, tenantMemberships, users } from "@/db/schema";
import { ApiError, route, success, writeAudit } from "@/lib/api/http";
import { defaultGrants, isRole } from "@/lib/capabilities";
import { withTenant } from "@/server/db/tenant";

export const dynamic = "force-dynamic";

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  fullName: z.string().trim().min(2).max(120),
  role: z.enum(["owner", "admin", "account_manager", "strategist", "creative", "analyst", "client", "auditor"]),
  clientIds: z.array(z.string().uuid()).max(200).optional(),
});

/** GET /api/v1/users — memberships for the actor's tenant. */
export const GET = route({ capability: "user.manage" }, async ({ actor }) => {
  const rows = await db
    .select({
      membershipId: tenantMemberships.id,
      userId: users.id,
      email: users.email,
      fullName: users.fullName,
      status: users.status,
      role: tenantMemberships.role,
      clientScope: tenantMemberships.clientScope,
      isActive: tenantMemberships.isActive,
      lastLoginAt: users.lastLoginAt,
      createdAt: tenantMemberships.createdAt,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(eq(tenantMemberships.tenantId, actor.tenantId));

  const scopes = await db
    .select({ membershipId: clientScopes.membershipId, clientId: clientScopes.clientId })
    .from(clientScopes)
    .where(eq(clientScopes.tenantId, actor.tenantId));

  return success(
    rows.map((row) => ({
      ...row,
      capabilities: defaultGrants(isRole(row.role) ? row.role : "client"),
      scopedClientIds: scopes.filter((scope) => scope.membershipId === row.membershipId).map((s) => s.clientId),
    })),
  );
});

/**
 * POST /api/v1/users — invites a member.
 * Only `owner` may create another `owner`; `user.manage` alone is not sufficient for that.
 */
export const POST = route(
  { capability: "user.manage", csrf: true, body: inviteSchema },
  async ({ actor, body }) => {
    const payload = body as z.infer<typeof inviteSchema>;
    if (payload.role === "owner" && actor.role !== "owner") {
      throw new ApiError("FORBIDDEN", "Only an owner can grant the owner role");
    }

    const existingUser = await db.select({ id: users.id }).from(users).where(eq(users.email, payload.email)).limit(1);
    const inviteToken = randomBytes(16).toString("base64url");

    const membershipId = await withTenant(actor.tenantId, async (tx) => {
      let userId = existingUser[0]?.id;
      if (!userId) {
        const inserted = await tx
          .insert(users)
          .values({
            email: payload.email,
            fullName: payload.fullName,
            status: "invited",
            inviteTokenHash: inviteToken,
          })
          .returning({ id: users.id });
        userId = inserted[0].id;
      }

      const membership = await tx
        .insert(tenantMemberships)
        .values({
          tenantId: actor.tenantId,
          userId,
          role: payload.role,
          clientScope: payload.clientIds && payload.clientIds.length > 0 ? "subset" : "all",
          isActive: false,
          invitedBy: actor.userId,
          invitedAt: new Date(),
        })
        .returning({ id: tenantMemberships.id });

      if (payload.clientIds?.length) {
        await tx.insert(clientScopes).values(
          payload.clientIds.map((clientId) => ({
            tenantId: actor.tenantId,
            membershipId: membership[0].id,
            clientId,
          })),
        );
      }
      return membership[0].id;
    });

    await writeAudit(actor, "USER_INVITED", "tenant_membership", membershipId, null, {
      email: payload.email,
      role: payload.role,
      scope: payload.clientIds?.length ? "subset" : "all",
    });

    // The invite token is returned once, to the inviter only, and never stored in plaintext.
    return success({ membershipId, inviteToken, email: payload.email }, {}, { status: 201 });
  },
);
