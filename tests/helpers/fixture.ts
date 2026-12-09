/**
 * Reproducible test fixtures (docs/TESTING.md §3).
 *
 * Builds two isolated tenants with members and clients so the isolation, RBAC and RLS suites can
 * assert that one tenant can never reach another tenant's data — through services, through raw SQL
 * as the least-privilege role, and through the API guard.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  audienceSegments,
  brandGuidelines,
  clientBudgets,
  clients,
  competitors,
  kpiTargets,
  objectives,
  rolePermissions,
  serviceLocations,
  tenantMemberships,
  tenants,
  users,
} from "@/db/schema";
import { CAPABILITIES, ROLE_MATRIX, type Role } from "@/lib/capabilities";
import type { ActorContext } from "@/lib/api/http";

export type FixtureTenant = {
  tenantId: string;
  ownerId: string;
  ownerMembershipId: string;
  analystMembershipId: string;
  clientIds: string[];
};

async function nextEmail(prefix: string): Promise<string> {
  return `${prefix}-${randomUUID().slice(0, 8)}@test.local`;
}

async function createTenant(slug: string, name: string): Promise<string> {
  const rows = await db
    .insert(tenants)
    .values({ name, slug, plan: "saas_pro", baseCurrency: "USD" })
    .returning({ id: tenants.id });
  return rows[0].id;
}

async function createMember(
  tenantId: string,
  role: Role,
  clientScope: "all" | "subset",
): Promise<{ userId: string; membershipId: string }> {
  const email = await nextEmail(`${role}`);
  const userRows = await db
    .insert(users)
    .values({ email, fullName: `Test ${role}`, status: "active", passwordHash: null })
    .returning({ id: users.id });
  const membershipRows = await db
    .insert(tenantMemberships)
    .values({ tenantId, userId: userRows[0].id, role, clientScope, isActive: true, acceptedAt: new Date() })
    .returning({ id: tenantMemberships.id });
  return { userId: userRows[0].id, membershipId: membershipRows[0].id };
}

export async function seedGrants(tenantId: string, role: Role): Promise<void> {
  for (const capability of CAPABILITIES) {
    await db
      .insert(rolePermissions)
      .values({ tenantId, role, capability, allowed: ROLE_MATRIX[role][capability] === true })
      .onConflictDoUpdate({
        target: [rolePermissions.tenantId, rolePermissions.role, rolePermissions.capability],
        set: { allowed: ROLE_MATRIX[role][capability] === true },
      });
  }
}

function makeActor(
  tenantId: string,
  role: Role,
  membershipId: string,
  allowedClientIds: string[] | null,
): ActorContext {
  const capabilities = new Set<import("@/lib/capabilities").Capability>(
    CAPABILITIES.filter((capability) => ROLE_MATRIX[role][capability] === true),
  );
  return {
    tenantId,
    userId: randomUUID(),
    membershipId,
    role,
    clientScope: allowedClientIds ? "subset" : "all",
    allowedClientIds,
    capabilities,
    sessionId: randomUUID(),
    requestId: `req_${randomUUID().slice(0, 8)}`,
    ip: "127.0.0.1",
  };
}

export async function createTenantFixture(slug: string, name: string, clientCount = 1): Promise<FixtureTenant> {
  const tenantId = await createTenant(slug, name);
  await seedGrants(tenantId, "owner");
  await seedGrants(tenantId, "analyst");
  await seedGrants(tenantId, "client");

  const owner = await createMember(tenantId, "owner", "all");
  const analyst = await createMember(tenantId, "analyst", "subset");

  const clientIds: string[] = [];
  for (let index = 0; index < clientCount; index += 1) {
    const clientRows = await db
      .insert(clients)
      .values({
        tenantId,
        name: `${name} Client ${index + 1}`,
        slug: `${slug}-client-${index + 1}`,
        industry: "Testing",
        status: "onboarding",
        primaryOwnerMembershipId: owner.membershipId,
      })
      .returning({ id: clients.id });
    const clientId = clientRows[0].id;
    clientIds.push(clientId);

    await db.insert(brandGuidelines).values({
      tenantId,
      clientId,
      version: 1,
      voice: "Fixture voice",
      bannedWords: ["miracle"],
      isCurrent: true,
    });
    await db.insert(audienceSegments).values({ tenantId, clientId, name: "Fixture segment" });
    await db.insert(competitors).values({ tenantId, clientId, name: "Fixture competitor" });
    await db.insert(serviceLocations).values({ tenantId, clientId, label: "Fixture location", isPrimary: true });
    await db.insert(objectives).values({ tenantId, clientId, title: "Fixture objective", priority: 1 });
    await db.insert(clientBudgets).values({
      tenantId,
      clientId,
      channel: "all",
      monthlyCap: "5000.00",
      currency: "USD",
    });
    await db.insert(kpiTargets).values({
      tenantId,
      clientId,
      metric: "cpl",
      period: "monthly",
      targetValue: "40.0000",
    });
  }

  return {
    tenantId,
    ownerId: owner.userId,
    ownerMembershipId: owner.membershipId,
    analystMembershipId: analyst.membershipId,
    clientIds,
  };
}

export function ownerActor(tenant: FixtureTenant): ActorContext {
  return makeActor(tenant.tenantId, "owner", tenant.ownerMembershipId, null);
}

/** Analyst with a row-level scope limited to the tenant's first client. */
export function scopedAnalystActor(tenant: FixtureTenant): ActorContext {
  return makeActor(tenant.tenantId, "analyst", tenant.analystMembershipId, [tenant.clientIds[0]]);
}

export function foreignActor(): ActorContext {
  return makeActor(randomUUID(), "owner", randomUUID(), null);
}

export async function deleteClient(clientId: string, tenantId: string): Promise<void> {
  await db.delete(clients).where(and(eq(clients.id, clientId), eq(clients.tenantId, tenantId)));
}

export async function teardownTenant(tenantId: string): Promise<void> {
  // Cascade handles children; sessions reference memberships so they go too.
  await db.delete(tenantMemberships).where(eq(tenantMemberships.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
}

export { db, pool };
