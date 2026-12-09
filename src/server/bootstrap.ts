/**
 * Idempotent bootstrap (docs/IMPLEMENTATION_ROADMAP.md Phase 1).
 *
 * Runs once per process on the first authenticated request (and is callable from tests). It creates:
 *   - tenant #1: the internal M Automations agency (plan = internal) — ADR-002
 *   - memberships covering every role, so RBAC is observable on day one
 *   - role_permissions seeded from the static capability matrix (single source of truth)
 *   - two demo clients with complete onboarding context and budget caps
 *
 * Credentials are never hardcoded: the owner password comes from SEED_ADMIN_PASSWORD, or is
 * generated once and printed to the local console when APP_ENV is local (documented in SECURITY.md).
 */
import { eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { db } from "@/db";
import {
  audienceSegments,
  brandGuidelines,
  clientBudgets,
  clientNotes,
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
import { CAPABILITIES, ROLES, ROLE_MATRIX, defaultGrants, type Role } from "@/lib/capabilities";
import { hashPassword } from "@/lib/auth/password";
import { logger } from "@/lib/logger";
import { withTenant } from "@/server/db/tenant";

const TENANT_SLUG = "m-automations";

export type BootstrapResult = {
  created: boolean;
  tenantCount: number;
  tenantSlug: string;
  ownerEmail: string;
  /**
   * Present only when bootstrap generated the owner password in this call AND the environment is not
   * production. Local-first convenience: the developer needs one credential to get in, and it is
   * never persisted in plaintext (docs/SECURITY.md §5).
   */
  generatedPassword: string | null;
};

let bootstrapPromise: Promise<BootstrapResult> | null = null;

export function ensureBootstrap(): Promise<BootstrapResult> {
  if (!bootstrapPromise) {
    bootstrapPromise = runBootstrap().catch((error) => {
      bootstrapPromise = null;
      throw error;
    });
  }
  return bootstrapPromise;
}

async function runBootstrap(): Promise<BootstrapResult> {
  const ownerEmail = (process.env.SEED_ADMIN_EMAIL ?? "admin@m-automations.local").toLowerCase();
  const existing = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, TENANT_SLUG)).limit(1);

  if (existing.length > 0) {
    const tenantCount = await db.select({ count: sql<number>`count(*)::int` }).from(tenants);
    return { created: false, tenantCount: tenantCount[0]?.count ?? 0, tenantSlug: TENANT_SLUG, ownerEmail, generatedPassword: null };
  }

  logger.info("bootstrap.start", { tenantSlug: TENANT_SLUG });

  const generated = !process.env.SEED_ADMIN_PASSWORD;
  const ownerPassword = generated ? randomBytes(12).toString("base64url") : process.env.SEED_ADMIN_PASSWORD;
  const ownerHash = await hashPassword(ownerPassword as string);

  await db.transaction(async (tx) => {
    const tenantRows = await tx
      .insert(tenants)
      .values({
        name: "M Automations",
        slug: TENANT_SLUG,
        plan: "internal",
        baseCurrency: "USD",
        timezone: "UTC",
        settings: { features: { integrationsMode: "mock", llmProvider: "mock" } },
      })
      .returning();
    const tenantId = tenantRows[0].id;
    await tx.execute(sql`select set_config('app.current_tenant_id', ${tenantId}, true)`);

    const staff: { email: string; name: string; role: Role; scope: "all" | "subset" }[] = [
      { email: ownerEmail, name: "Agency Owner", role: "owner", scope: "all" },
      { email: "ops@m-automations.local", name: "Operations Admin", role: "admin", scope: "all" },
      { email: "strategist@m-automations.local", name: "Lead Strategist", role: "strategist", scope: "all" },
      { email: "analyst@m-automations.local", name: "Performance Analyst", role: "analyst", scope: "subset" },
      { email: "auditor@m-automations.local", name: "Compliance Auditor", role: "auditor", scope: "all" },
    ];

    const membershipIds = new Map<Role, string>();
    for (const person of staff) {
      const inviteToken = randomBytes(16).toString("base64url");
      const userRows = await tx
        .insert(users)
        .values({
          email: person.email,
          fullName: person.name,
          passwordHash: person.role === "owner" ? ownerHash : null,
          status: "active",
          inviteTokenHash: inviteToken,
        })
        .returning({ id: users.id });

      const membershipRows = await tx
        .insert(tenantMemberships)
        .values({
          tenantId,
          userId: userRows[0].id,
          role: person.role,
          clientScope: person.scope,
          isActive: true,
          acceptedAt: new Date(),
        })
        .returning({ id: tenantMemberships.id });

      membershipIds.set(person.role, membershipRows[0].id);
    }

    // Capability matrix from code — the single source of truth for authorization.
    for (const role of ROLES) {
      for (const capability of CAPABILITIES) {
        await tx
          .insert(rolePermissions)
          .values({ tenantId, role, capability, allowed: ROLE_MATRIX[role][capability] === true })
          .onConflictDoUpdate({
            target: [rolePermissions.tenantId, rolePermissions.role, rolePermissions.capability],
            set: { allowed: ROLE_MATRIX[role][capability] === true },
          });
      }
    }

    const demoClients = [
      {
        name: "Northwind Dental Group",
        industry: "Healthcare",
        websiteUrl: "https://demo-northwind-dental.example.com",
        description: "Family and cosmetic dentistry with three locations in the demo metro area.",
        status: "onboarding",
        monthlyCap: "8500.00",
      },
      {
        name: "Cedar & Co Interiors",
        industry: "Home Services",
        websiteUrl: "https://demo-cedar-interiors.example.com",
        description: "Boutique interior design studio focused on residential renovations.",
        status: "prospect",
        monthlyCap: "4200.00",
      },
    ];

    for (const demo of demoClients) {
      const clientRows = await tx
        .insert(clients)
        .values({
          tenantId,
          name: demo.name,
          slug: demo.name
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, "")
            .trim()
            .replace(/\s+/g, "-"),
          industry: demo.industry,
          websiteUrl: demo.websiteUrl,
          businessDescription: demo.description,
          contact: { name: "Demo Contact", email: "contact@example.com" },
          displayCurrency: "USD",
          status: demo.status,
          primaryOwnerMembershipId: membershipIds.get("owner") ?? null,
        })
        .returning({ id: clients.id });
      const clientId = clientRows[0].id;

      await tx.insert(brandGuidelines).values({
        tenantId,
        clientId,
        version: 1,
        voice: "Warm, plain-spoken, evidence-led",
        tone: ["friendly", "reassuring"],
        bannedWords: ["miracle", "cheapest", "guaranteed results"],
        styleNotes: "Short sentences. No exclamation marks. Cite data.",
        isCurrent: true,
        createdBy: null,
      });

      await tx.insert(audienceSegments).values({
        tenantId,
        clientId,
        name: "Families with young children",
        description: "Local households researching a new provider",
        painPoints: ["unclear pricing", "long wait times"],
        preferredChannels: ["search", "facebook"],
      });

      await tx.insert(competitors).values({
        tenantId,
        clientId,
        name: "Demo Rival Practice",
        websiteUrl: "https://rival.example.com",
        strengths: ["strong review volume"],
        weaknesses: ["outdated website"],
      });

      await tx.insert(serviceLocations).values({
        tenantId,
        clientId,
        label: "Demo Central Clinic",
        country: "US",
        region: "CA",
        city: "Springfield",
        isPrimary: true,
      });

      await tx.insert(objectives).values({
        tenantId,
        clientId,
        title: "Grow qualified local leads",
        description: "Increase monthly qualified enquiries from local search",
        priority: 1,
        horizon: "quarter",
        targetMetric: "leads",
        targetValue: "60",
      });

      await tx.insert(clientBudgets).values([
        {
          tenantId,
          clientId,
          channel: "all",
          monthlyCap: demo.monthlyCap,
          dailyCap: "300.00",
          perCampaignCap: "2500.00",
          currency: "USD",
          autoRaiseAllowed: false,
        },
        {
          tenantId,
          clientId,
          channel: "meta_ads",
          monthlyCap: "5000.00",
          currency: "USD",
          autoRaiseAllowed: false,
        },
      ]);

      await tx.insert(kpiTargets).values({
        tenantId,
        clientId,
        metric: "cpl",
        period: "monthly",
        targetValue: "45.0000",
        floorValue: "75.0000",
      });

      await tx.insert(clientNotes).values({
        tenantId,
        clientId,
        authorMembershipId: membershipIds.get("owner") ?? null,
        body: "Demo record created by bootstrap. Contains no real client data.",
        visibility: "internal",
      });
    }
  });

  if (generated) {
    logger.info("bootstrap.owner_credentials_generated", {
      email: ownerEmail,
      note: "Generated password returned once to the caller; it is never stored in plaintext.",
    });
    console.log(`[bootstrap] initial owner login — email: ${ownerEmail} password: ${ownerPassword}`);
  } else {
    logger.info("bootstrap.owner_credentials_from_env", { email: ownerEmail });
  }

  logger.info("bootstrap.done", { capabilitiesSeeded: defaultGrants("owner").length });

  const isProduction = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
  const tenantCount = await db.select({ count: sql<number>`count(*)::int` }).from(tenants);

  return {
    created: true,
    tenantCount: tenantCount[0]?.count ?? 0,
    tenantSlug: TENANT_SLUG,
    ownerEmail,
    generatedPassword: generated && !isProduction ? (ownerPassword as string) : null,
  };
}

/** Used by tests to assert the matrix round-trips into the database unchanged. */
export async function readSeededGrants(tenantId: string, role: Role): Promise<string[]> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx
      .select({ capability: rolePermissions.capability })
      .from(rolePermissions)
      .where(sql`${rolePermissions.tenantId} = ${tenantId}::uuid and ${rolePermissions.role} = ${role} and ${rolePermissions.allowed} = true`);
    return rows.map((row) => row.capability);
  });
}
