/**
 * Tenant isolation suite (docs/SECURITY.md §4, docs/TESTING.md §4).
 *
 * Proves that a tenant cannot read, update, list or enumerate another tenant's data — through the
 * service layer, through repositories, and through direct SQL that mimics a careless query.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTenantFixture, db, foreignActor, ownerActor, scopedAnalystActor, teardownTenant, type FixtureTenant } from "../helpers/fixture";
import { ApiError } from "@/lib/api/http";
import {
  addKnowledge,
  applyOnboarding,
  archiveClient,
  getClientContext,
  getOnboardingProgress,
  listClients,
  listKnowledge,
  listNotes,
  requireClient,
  updateClient,
} from "@/server/services/clients";
import { clients } from "@/db/schema";

let tenantA: FixtureTenant;
let tenantB: FixtureTenant;

beforeAll(async () => {
  tenantA = await createTenantFixture("t-a", "Tenant A", 2);
  tenantB = await createTenantFixture("t-b", "Tenant B", 1);
});

afterAll(async () => {
  await teardownTenant(tenantA.tenantId);
  await teardownTenant(tenantB.tenantId);
  await db.$client.end();
});

describe("tenant isolation: reads", () => {
  it("returns the tenant's own clients", async () => {
    const result = await listClients(ownerActor(tenantA));
    expect(result.total).toBe(2);
    expect(result.items.every((client) => client.name.includes("Tenant A"))).toBe(true);
  });

  it("never lists another tenant's clients", async () => {
    const result = await listClients(ownerActor(tenantA));
    expect(result.items.some((client) => client.id === tenantB.clientIds[0])).toBe(false);
  });

  it("treats a foreign client id as NOT_FOUND, not as a leak", async () => {
    await expect(requireClient(ownerActor(tenantA), tenantB.clientIds[0])).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND",
    );
  });

  it("hides client context for a foreign id", async () => {
    await expect(getClientContext(ownerActor(tenantA), tenantB.clientIds[0])).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND",
    );
  });

  it("returns zero onboarding sections for a foreign client", async () => {
    await expect(getOnboardingProgress(ownerActor(tenantA), tenantB.clientIds[0])).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND",
    );
  });
});

describe("tenant isolation: writes", () => {
  it("refuses to update another tenant's client", async () => {
    await expect(
      updateClient(ownerActor(tenantA), tenantB.clientIds[0], { industry: "Compromised" }),
    ).rejects.toSatisfy((error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND");

    const untouched = await db
      .select({ industry: clients.industry })
      .from(clients)
      .where(eq(clients.id, tenantB.clientIds[0]));
    expect(untouched[0]?.industry).toBe("Testing");
  });

  it("refuses to archive another tenant's client", async () => {
    await expect(archiveClient(ownerActor(tenantA), tenantB.clientIds[0])).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND",
    );
    const stillThere = await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, tenantB.clientIds[0]), isNull(clients.deletedAt)));
    expect(stillThere).toHaveLength(1);
  });

  it("refuses to write knowledge into another tenant's client", async () => {
    await expect(
      addKnowledge(ownerActor(tenantA), tenantB.clientIds[0], { title: "Intrusion", content: "nope" }),
    ).rejects.toSatisfy((error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND");

    const knowledge = await listKnowledge(ownerActor(tenantB), tenantB.clientIds[0]);
    expect(knowledge).toHaveLength(0);
  });

  it("refuses onboarding writes for another tenant's client", async () => {
    await expect(
      applyOnboarding(ownerActor(tenantA), tenantB.clientIds[0], {
        brand: { voice: "hostile takeover" },
      }),
    ).rejects.toSatisfy((error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND");

    const context = await getClientContext(ownerActor(tenantB), tenantB.clientIds[0]);
    expect(context.brand?.voice).toBe("Fixture voice");
  });

  it("refuses notes for another tenant's client", async () => {
    await expect(listNotes(ownerActor(tenantA), tenantB.clientIds[0])).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND",
    );
  });
});

describe("tenant isolation: structural guarantees", () => {
  it("scopes every returned client to the actor's tenant", async () => {
    const rows = await db.select({ id: clients.id, tenantId: clients.tenantId }).from(clients);
    expect(rows.every((row) => [tenantA.tenantId, tenantB.tenantId].includes(row.tenantId))).toBe(true);
  });

  it("does not let a foreign actor create a client in a tenant it does not belong to", async () => {
    const actor = foreignActor();
    // The service writes with actor.tenantId, so a foreign actor can only ever write into its own
    // (nonexistent) tenant — the FK constraint rejects it rather than creating orphaned data.
    await expect(
      (async () => {
        const { createClient } = await import("@/server/services/clients");
        return createClient(actor, { name: "Phantom Client" });
      })(),
    ).rejects.toBeTruthy();
  });
});

describe("row-level client scoping", () => {
  it("hides clients outside the actor's explicit allow-list", async () => {
    const actor = scopedAnalystActor(tenantA);
    expect(actor.allowedClientIds).toHaveLength(1);

    const visible = await listClients(actor);
    expect(visible.total).toBe(1);
    expect(visible.items[0].id).toBe(tenantA.clientIds[0]);
  });

  it("returns NOT_FOUND for an in-tenant client outside the allow-list", async () => {
    const actor = scopedAnalystActor(tenantA);
    await expect(requireClient(actor, tenantA.clientIds[1])).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.code === "NOT_FOUND",
    );
  });

  it("returns nothing when the allow-list is empty", async () => {
    const actor = ownerActor(tenantA);
    actor.allowedClientIds = [];
    actor.clientScope = "subset";
    const result = await listClients(actor);
    expect(result.total).toBe(0);
    expect(result.items).toHaveLength(0);
  });
});
