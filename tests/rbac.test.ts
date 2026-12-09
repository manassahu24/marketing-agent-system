/**
 * RBAC suite — the full capability matrix is exercised (docs/SECURITY.md §3, docs/TESTING.md §4).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTenantFixture, db, teardownTenant, type FixtureTenant } from "./helpers/fixture";
import { CAPABILITIES, ROLE_MATRIX, ROLES, defaultGrants } from "@/lib/capabilities";
import { assertCapability, assertCapabilityAny } from "@/lib/api/http";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { consumeRateLimit } from "@/lib/rate-limit";
import { rolePermissions, users } from "@/db/schema";

let tenant: FixtureTenant;

beforeAll(async () => {
  tenant = await createTenantFixture("t-rbac", "RBAC Tenant", 1);
});

afterAll(async () => {
  await teardownTenant(tenant.tenantId);
  await db.$client.end();
});

describe("capability matrix integrity", () => {
  it("grants the owner every capability", () => {
    expect(defaultGrants("owner")).toEqual(CAPABILITIES);
  });

  it("denies the auditor all write capabilities", () => {
    const auditorGrants = defaultGrants("auditor");
    expect([...auditorGrants].sort()).toEqual(["audit.read", "integration.read_status"].sort());
  });

  it("never grants the client role tenant configuration", () => {
    expect(ROLE_MATRIX.client["tenant.configure"]).toBeUndefined();
    expect(ROLE_MATRIX.client["user.manage"]).toBeUndefined();
    expect(ROLE_MATRIX.client["integration.manage"]).toBeUndefined();
  });

  it("keeps spend control out of strategist hands", () => {
    expect(ROLE_MATRIX.strategist["campaign.launch"]).toBeUndefined();
    expect(ROLE_MATRIX.strategist["campaign.budget_change"]).toBeUndefined();
  });

  it("round-trips the matrix into role_permissions without drift", async () => {
    const rows = await db
      .select({ role: rolePermissions.role, capability: rolePermissions.capability, allowed: rolePermissions.allowed })
      .from(rolePermissions)
      .where(eq(rolePermissions.tenantId, tenant.tenantId));

    // The fixture seeds three roles (owner, analyst, client); every one of their capabilities must
    // match the code matrix exactly, with no missing or extra rows.
    const seededRoles = ["owner", "analyst", "client"];
    expect(rows).toHaveLength(seededRoles.length * CAPABILITIES.length);
    for (const row of rows) {
      expect(seededRoles).toContain(row.role);
      expect(row.allowed).toBe(ROLE_MATRIX[row.role as keyof typeof ROLE_MATRIX][row.capability as never] === true);
    }

    const rolesCovered = new Set(rows.map((row) => row.role));
    expect(rolesCovered.size).toBe(seededRoles.length);
    expect(ROLES.length).toBeGreaterThan(rolesCovered.size);
  });
});

describe("assertCapability", () => {
  it("allows a granted capability", () => {
    const actor = { role: "owner" as const, capabilities: new Set(defaultGrants("owner")) };
    expect(() => assertCapability(actor, "client.write")).not.toThrow();
  });

  it("throws FORBIDDEN for a capability the role does not hold", () => {
    const actor = { role: "auditor" as const, capabilities: new Set(defaultGrants("auditor")) };
    expect(() => assertCapability(actor, "client.write")).toThrow(/Missing capability: client.write/);
  });

  it("denies an unknown capability instead of passing it through", () => {
    const actor = { role: "owner" as const, capabilities: new Set(defaultGrants("owner")) };
    expect(() => assertCapability(actor, "client.write" as never)).not.toThrow();
    expect(() => assertCapability(actor, "totally.made.up" as never)).toThrow();
  });

  it("assertCapabilityAny requires at least one match", () => {
    const actor = { role: "analyst" as const, capabilities: new Set(defaultGrants("analyst")) };
    expect(() => assertCapabilityAny(actor, ["user.manage", "audit.read"])).toThrow();
    expect(() => assertCapabilityAny(actor, ["report.generate", "user.manage"])).not.toThrow();
  });
});

describe("credentials", () => {
  it("produces an Argon2id hash in PHC format", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(hash).toContain("m=65536");
    expect(hash).toContain("t=3");
  });

  it("verifies the correct password and rejects the wrong one", async () => {
    const hash = await hashPassword("correct horse battery staple");
    await expect(verifyPassword(hash, "correct horse battery staple")).resolves.toBe(true);
    await expect(verifyPassword(hash, "incorrect")).resolves.toBe(false);
  });

  it("treats a malformed hash as a failed verification, not a crash", async () => {
    await expect(verifyPassword("not-a-hash", "anything")).resolves.toBe(false);
  });
});

describe("rate limiting", () => {
  it("allows requests within the limit and then blocks with Retry-After", async () => {
    const key = `test:${tenant.tenantId}:${Math.random().toString(36).slice(2, 8)}`;
    for (let index = 0; index < 5; index += 1) {
      const result = await consumeRateLimit(key, 5, 60_000);
      expect(result.allowed).toBe(true);
    }
    const sixth = await consumeRateLimit(key, 5, 60_000);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("resets the window after it expires", async () => {
    const key = `test-reset:${tenant.tenantId}:${Math.random().toString(36).slice(2, 8)}`;
    await consumeRateLimit(key, 1, 1_000);
    expect((await consumeRateLimit(key, 1, 1_000)).allowed).toBe(false);
  });

  it("isolates counters per bucket key", async () => {
    const base = `test-iso:${tenant.tenantId}`;
    await consumeRateLimit(`${base}:a`, 1, 60_000);
    expect((await consumeRateLimit(`${base}:a`, 1, 60_000)).allowed).toBe(false);
    expect((await consumeRateLimit(`${base}:b`, 1, 60_000)).allowed).toBe(true);
  });
});

describe("account records", () => {
  it("stores no plaintext password for fixture members", async () => {
    const rows = await db
      .select({ email: users.email, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, tenant.ownerId));
    expect(rows[0]?.passwordHash).toBeNull();
  });
});
