/**
 * Client management service (docs/PRD.md §6.1).
 *
 * Isolation rules (ADR-002 / ADR-014):
 *  - every function receives the ActorContext and only ever touches `actor.tenantId`
 *  - clients the actor cannot see (row-level scope) return the same NOT_FOUND as absent clients
 *  - all writes run inside `withTenant`, so RLS policies are active when the app connects as `app_user`
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  audienceSegments,
  brandGuidelines,
  clientBudgets,
  clientNotes,
  clients,
  competitors,
  kpiTargets,
  knowledgeDocuments,
  objectives,
  onboardingSubmissions,
  serviceLocations,
} from "@/db/schema";
import { ApiError, type ActorContext } from "@/lib/api/http";
import { withTenant } from "@/server/db/tenant";
import { createHash } from "node:crypto";

export const CLIENT_STATUSES = ["prospect", "onboarding", "active", "paused", "archived"] as const;
export const BUDGET_CHANNELS = ["all", "meta_ads", "google_ads", "seo", "content", "social", "cro"] as const;
export const KPI_METRICS = [
  "leads",
  "cpl",
  "cpa",
  "roas",
  "ctr",
  "cvr",
  "organic_sessions",
  "conversions",
  "aov",
  "impressions",
] as const;
export const OBJECTIVE_HORIZONS = ["now", "quarter", "year"] as const;

export type ClientSummary = {
  id: string;
  name: string;
  slug: string;
  industry: string | null;
  websiteUrl: string | null;
  status: string;
  displayCurrency: string;
  onboardedAt: string | null;
  createdAt: string;
  updatedAt: string;
  ownerMembershipId: string | null;
};

export function slugifyName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
}

/** Resolves a client for the actor or throws NOT_FOUND (identical for absent and out-of-scope). */
export async function requireClient(actor: ActorContext, clientId: string) {
  const rows = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, clientId), eq(clients.tenantId, actor.tenantId), isNull(clients.deletedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) throw new ApiError("NOT_FOUND", "Client not found");
  if (actor.allowedClientIds && !actor.allowedClientIds.includes(clientId)) {
    throw new ApiError("NOT_FOUND", "Client not found");
  }
  return row;
}

export async function listClients(
  actor: ActorContext,
  filters: { status?: string; q?: string; limit?: number; offset?: number } = {},
): Promise<{ items: ClientSummary[]; total: number }> {
  const conditions = [eq(clients.tenantId, actor.tenantId), isNull(clients.deletedAt)];

  if (filters.status && CLIENT_STATUSES.includes(filters.status as (typeof CLIENT_STATUSES)[number])) {
    conditions.push(eq(clients.status, filters.status));
  }
  if (filters.q) {
    const term = `%${filters.q}%`;
    const search = or(ilike(clients.name, term), ilike(clients.industry, term), ilike(clients.websiteUrl, term));
    if (search) conditions.push(search);
  }
  if (actor.allowedClientIds) {
    if (actor.allowedClientIds.length === 0) return { items: [], total: 0 };
    conditions.push(inArray(clients.id, actor.allowedClientIds));
  }

  const where = and(...conditions);
  const rows = await db
    .select()
    .from(clients)
    .where(where)
    .orderBy(desc(clients.createdAt))
    .limit(Math.min(filters.limit ?? 50, 100))
    .offset(filters.offset ?? 0);

  const counted = await db.select({ count: sql<number>`count(*)::int` }).from(clients).where(where);

  return {
    items: rows.map(toSummary),
    total: counted[0]?.count ?? 0,
  };
}

function toSummary(row: typeof clients.$inferSelect): ClientSummary {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    industry: row.industry,
    websiteUrl: row.websiteUrl,
    status: row.status,
    displayCurrency: row.displayCurrency,
    onboardedAt: row.onboardedAt ? row.onboardedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ownerMembershipId: row.primaryOwnerMembershipId,
  };
}

export async function createClient(
  actor: ActorContext,
  input: {
    name: string;
    industry?: string;
    websiteUrl?: string;
    businessDescription?: string;
    contact?: { name?: string; email?: string; phone?: string };
    displayCurrency?: string;
    ownerMembershipId?: string;
  },
): Promise<ClientSummary> {
  const baseSlug = slugifyName(input.name);
  if (!baseSlug) throw new ApiError("VALIDATION_ERROR", "Client name must contain alphanumeric characters");

  // Uniqueness is per tenant; the caller sees a validation error rather than a DB constraint dump.
  const existing = await db
    .select({ id: clients.id, slug: clients.slug })
    .from(clients)
    .where(and(eq(clients.tenantId, actor.tenantId), eq(clients.slug, baseSlug)))
    .limit(1);

  let slug = baseSlug;
  if (existing.length > 0) slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

  const ownerId = input.ownerMembershipId ?? actor.membershipId;

  return withTenant(actor.tenantId, async (tx) => {
    const inserted = await tx
      .insert(clients)
      .values({
        tenantId: actor.tenantId,
        name: input.name,
        slug,
        industry: input.industry ?? null,
        websiteUrl: input.websiteUrl ?? null,
        businessDescription: input.businessDescription ?? null,
        contact: input.contact ?? {},
        displayCurrency: input.displayCurrency ?? "USD",
        status: "onboarding",
        primaryOwnerMembershipId: ownerId,
      })
      .returning();

    const client = inserted[0];

    // Every client starts with brand guidelines v1 so downstream agents always have a contract.
    await tx.insert(brandGuidelines).values({
      tenantId: actor.tenantId,
      clientId: client.id,
      version: 1,
      voice: null,
      tone: [],
      bannedWords: [],
      isCurrent: true,
      createdBy: actor.userId,
    });

    await tx.insert(onboardingSubmissions).values({
      tenantId: actor.tenantId,
      clientId: client.id,
      formVersion: "v1",
      answers: {
        created: true,
        name: input.name,
        industry: input.industry ?? null,
      },
      submittedBy: actor.userId,
      completed: false,
    });

    return toSummary(client);
  });
}

export async function updateClient(
  actor: ActorContext,
  clientId: string,
  patch: Partial<{
    name: string;
    industry: string;
    websiteUrl: string;
    businessDescription: string;
    contact: Record<string, string>;
    address: Record<string, string>;
    displayCurrency: string;
    status: string;
    ownerMembershipId: string;
  }>,
): Promise<ClientSummary> {
  await requireClient(actor, clientId);

  if (patch.status && !CLIENT_STATUSES.includes(patch.status as (typeof CLIENT_STATUSES)[number])) {
    throw new ApiError("VALIDATION_ERROR", `status must be one of ${CLIENT_STATUSES.join(", ")}`);
  }

  return withTenant(actor.tenantId, async (tx) => {
    const updated = await tx
      .update(clients)
      .set({
        ...(patch.name ? { name: patch.name } : {}),
        ...(patch.industry !== undefined ? { industry: patch.industry } : {}),
        ...(patch.websiteUrl !== undefined ? { websiteUrl: patch.websiteUrl } : {}),
        ...(patch.businessDescription !== undefined ? { businessDescription: patch.businessDescription } : {}),
        ...(patch.contact ? { contact: patch.contact } : {}),
        ...(patch.address ? { address: patch.address } : {}),
        ...(patch.displayCurrency ? { displayCurrency: patch.displayCurrency } : {}),
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.ownerMembershipId ? { primaryOwnerMembershipId: patch.ownerMembershipId } : {}),
        ...(patch.status === "active" ? { onboardedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(clients.id, clientId), eq(clients.tenantId, actor.tenantId)))
      .returning();

    if (updated.length === 0) throw new ApiError("NOT_FOUND", "Client not found");
    return toSummary(updated[0]);
  });
}

export async function archiveClient(actor: ActorContext, clientId: string): Promise<ClientSummary> {
  await requireClient(actor, clientId);
  return withTenant(actor.tenantId, async (tx) => {
    const updated = await tx
      .update(clients)
      .set({ status: "archived", deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(clients.id, clientId), eq(clients.tenantId, actor.tenantId)))
      .returning();
    if (updated.length === 0) throw new ApiError("NOT_FOUND", "Client not found");
    return toSummary(updated[0]);
  });
}

/* ─────────────────────────── Onboarding ─────────────────────────── */

export type OnboardingSection = {
  key: "profile" | "brand" | "audience" | "competitors" | "locations" | "objectives" | "budgets" | "kpis";
  label: string;
  complete: boolean;
  count: number;
};

export async function getOnboardingProgress(actor: ActorContext, clientId: string) {
  const client = await requireClient(actor, clientId);

  const [brand, segments, comps, locs, objs, budgets, kpis] = await Promise.all([
    db.select().from(brandGuidelines).where(and(eq(brandGuidelines.clientId, clientId), eq(brandGuidelines.isCurrent, true))).limit(1),
    db.select({ c: sql<number>`count(*)::int` }).from(audienceSegments).where(eq(audienceSegments.clientId, clientId)),
    db.select({ c: sql<number>`count(*)::int` }).from(competitors).where(eq(competitors.clientId, clientId)),
    db.select({ c: sql<number>`count(*)::int` }).from(serviceLocations).where(eq(serviceLocations.clientId, clientId)),
    db.select({ c: sql<number>`count(*)::int` }).from(objectives).where(eq(objectives.clientId, clientId)),
    db.select({ c: sql<number>`count(*)::int` }).from(clientBudgets).where(eq(clientBudgets.clientId, clientId)),
    db.select({ c: sql<number>`count(*)::int` }).from(kpiTargets).where(eq(kpiTargets.clientId, clientId)),
  ]);

  const profile = Boolean(client.industry && client.websiteUrl);
  const brandComplete = Boolean(brand[0]?.voice);
  const sections: OnboardingSection[] = [
    { key: "profile", label: "Business profile", complete: profile, count: profile ? 1 : 0 },
    { key: "brand", label: "Brand guidelines", complete: brandComplete, count: brandComplete ? 1 : 0 },
    { key: "audience", label: "Target audience", complete: (segments[0]?.c ?? 0) > 0, count: segments[0]?.c ?? 0 },
    { key: "competitors", label: "Competitors", complete: (comps[0]?.c ?? 0) > 0, count: comps[0]?.c ?? 0 },
    { key: "locations", label: "Service locations", complete: (locs[0]?.c ?? 0) > 0, count: locs[0]?.c ?? 0 },
    { key: "objectives", label: "Objectives", complete: (objs[0]?.c ?? 0) > 0, count: objs[0]?.c ?? 0 },
    { key: "budgets", label: "Budget caps", complete: (budgets[0]?.c ?? 0) > 0, count: budgets[0]?.c ?? 0 },
    { key: "kpis", label: "KPI targets", complete: (kpis[0]?.c ?? 0) > 0, count: kpis[0]?.c ?? 0 },
  ];

  const completeCount = sections.filter((s) => s.complete).length;
  return { client, sections, completeCount, total: sections.length, ready: completeCount === sections.length };
}

export type OnboardingPayload = {
  profile?: {
    industry?: string;
    websiteUrl?: string;
    businessDescription?: string;
    contact?: { name?: string; email?: string; phone?: string };
    address?: Record<string, string>;
    displayCurrency?: string;
  };
  brand?: {
    voice: string;
    tone?: string[];
    bannedWords?: string[];
    styleNotes?: string;
    palette?: Record<string, string>;
    doDont?: { dos?: string[]; donts?: string[] };
  };
  audience?: {
    name: string;
    description?: string;
    demographics?: Record<string, unknown>;
    psychographics?: Record<string, unknown>;
    painPoints?: string[];
    triggers?: string[];
    preferredChannels?: string[];
  }[];
  competitors?: { name: string; websiteUrl?: string; notes?: string; strengths?: string[]; weaknesses?: string[] }[];
  locations?: {
    label: string;
    country?: string;
    region?: string;
    city?: string;
    postalCode?: string;
    isPrimary?: boolean;
  }[];
  objectives?: {
    title: string;
    description?: string;
    priority?: number;
    horizon?: (typeof OBJECTIVE_HORIZONS)[number];
    targetMetric?: string;
    targetValue?: string;
  }[];
  budgets?: {
    channel: (typeof BUDGET_CHANNELS)[number];
    monthlyCap: string;
    dailyCap?: string;
    perCampaignCap?: string;
    currency?: string;
    autoRaiseAllowed?: boolean;
  }[];
  kpis?: { metric: (typeof KPI_METRICS)[number]; period: "monthly" | "quarterly"; targetValue?: string; floorValue?: string }[];
};

/**
 * Applies the onboarding payload. Idempotent per section: submitting the same section twice
 * replaces the derived rows rather than duplicating them, and every submission is archived.
 */
export async function applyOnboarding(
  actor: ActorContext,
  clientId: string,
  payload: OnboardingPayload,
): Promise<{ sections: OnboardingSection[]; ready: boolean }> {
  await requireClient(actor, clientId);

  await withTenant(actor.tenantId, async (tx) => {
    if (payload.profile) {
      await tx
        .update(clients)
        .set({
          ...(payload.profile.industry !== undefined ? { industry: payload.profile.industry } : {}),
          ...(payload.profile.websiteUrl !== undefined ? { websiteUrl: payload.profile.websiteUrl } : {}),
          ...(payload.profile.businessDescription !== undefined
            ? { businessDescription: payload.profile.businessDescription }
            : {}),
          ...(payload.profile.contact ? { contact: payload.profile.contact } : {}),
          ...(payload.profile.address ? { address: payload.profile.address } : {}),
          ...(payload.profile.displayCurrency ? { displayCurrency: payload.profile.displayCurrency } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(clients.id, clientId), eq(clients.tenantId, actor.tenantId)));
    }

    if (payload.brand) {
      const current = await tx
        .select({ version: brandGuidelines.version })
        .from(brandGuidelines)
        .where(and(eq(brandGuidelines.clientId, clientId), eq(brandGuidelines.isCurrent, true)))
        .orderBy(desc(brandGuidelines.version))
        .limit(1);
      const nextVersion = (current[0]?.version ?? 0) + 1;

      await tx
        .update(brandGuidelines)
        .set({ isCurrent: false })
        .where(and(eq(brandGuidelines.clientId, clientId), eq(brandGuidelines.isCurrent, true)));

      await tx.insert(brandGuidelines).values({
        tenantId: actor.tenantId,
        clientId,
        version: nextVersion,
        voice: payload.brand.voice,
        tone: payload.brand.tone ?? [],
        bannedWords: payload.brand.bannedWords ?? [],
        styleNotes: payload.brand.styleNotes ?? null,
        palette: payload.brand.palette ?? {},
        doDont: payload.brand.doDont ?? {},
        isCurrent: true,
        createdBy: actor.userId,
      });
    }

    if (payload.audience?.length) {
      await tx.delete(audienceSegments).where(and(eq(audienceSegments.clientId, clientId), eq(audienceSegments.tenantId, actor.tenantId)));
      await tx.insert(audienceSegments).values(
        payload.audience.map((segment) => ({
          tenantId: actor.tenantId,
          clientId,
          name: segment.name,
          description: segment.description ?? null,
          demographics: segment.demographics ?? {},
          psychographics: segment.psychographics ?? {},
          painPoints: segment.painPoints ?? [],
          triggers: segment.triggers ?? [],
          preferredChannels: segment.preferredChannels ?? [],
        })),
      );
    }

    if (payload.competitors?.length) {
      await tx.delete(competitors).where(and(eq(competitors.clientId, clientId), eq(competitors.tenantId, actor.tenantId)));
      await tx.insert(competitors).values(
        payload.competitors.map((competitor) => ({
          tenantId: actor.tenantId,
          clientId,
          name: competitor.name,
          websiteUrl: competitor.websiteUrl ?? null,
          notes: competitor.notes ?? null,
          strengths: competitor.strengths ?? [],
          weaknesses: competitor.weaknesses ?? [],
        })),
      );
    }

    if (payload.locations?.length) {
      await tx.delete(serviceLocations).where(and(eq(serviceLocations.clientId, clientId), eq(serviceLocations.tenantId, actor.tenantId)));
      await tx.insert(serviceLocations).values(
        payload.locations.map((location) => ({
          tenantId: actor.tenantId,
          clientId,
          label: location.label,
          country: location.country ?? null,
          region: location.region ?? null,
          city: location.city ?? null,
          postalCode: location.postalCode ?? null,
          isPrimary: location.isPrimary ?? false,
        })),
      );
    }

    if (payload.objectives?.length) {
      await tx.delete(objectives).where(and(eq(objectives.clientId, clientId), eq(objectives.tenantId, actor.tenantId)));
      await tx.insert(objectives).values(
        payload.objectives.map((objective) => ({
          tenantId: actor.tenantId,
          clientId,
          title: objective.title,
          description: objective.description ?? null,
          priority: objective.priority ?? 3,
          horizon: objective.horizon ?? "quarter",
          targetMetric: objective.targetMetric ?? null,
          targetValue: objective.targetValue ?? null,
        })),
      );
    }

    if (payload.budgets?.length) {
      await tx.delete(clientBudgets).where(and(eq(clientBudgets.clientId, clientId), eq(clientBudgets.tenantId, actor.tenantId)));
      await tx.insert(clientBudgets).values(
        payload.budgets.map((budget) => ({
          tenantId: actor.tenantId,
          clientId,
          channel: budget.channel,
          monthlyCap: budget.monthlyCap,
          dailyCap: budget.dailyCap ?? null,
          perCampaignCap: budget.perCampaignCap ?? null,
          currency: budget.currency ?? "USD",
          autoRaiseAllowed: budget.autoRaiseAllowed ?? false,
        })),
      );
    }

    if (payload.kpis?.length) {
      for (const kpi of payload.kpis) {
        await tx
          .insert(kpiTargets)
          .values({
            tenantId: actor.tenantId,
            clientId,
            metric: kpi.metric,
            period: kpi.period,
            targetValue: kpi.targetValue ?? null,
            floorValue: kpi.floorValue ?? null,
          })
          .onConflictDoUpdate({
            target: [kpiTargets.clientId, kpiTargets.metric, kpiTargets.period],
            set: {
              targetValue: kpi.targetValue ?? null,
              floorValue: kpi.floorValue ?? null,
              updatedAt: new Date(),
            },
          });
      }
    }

    await tx.insert(onboardingSubmissions).values({
      tenantId: actor.tenantId,
      clientId,
      formVersion: "v1",
      answers: payload as unknown as Record<string, unknown>,
      submittedBy: actor.userId,
      completed: true,
    });
  });

  const progress = await getOnboardingProgress(actor, clientId);
  if (progress.ready) {
    await db
      .update(clients)
      .set({ status: "active", onboardedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(clients.id, clientId), eq(clients.tenantId, actor.tenantId)));
  }
  return { sections: progress.sections, ready: progress.ready };
}

/* ─────────────────────────── Knowledge base ─────────────────────────── */

export async function addKnowledge(
  actor: ActorContext,
  clientId: string,
  input: { title: string; content: string; source?: "upload" | "url" | "note" | "report" },
) {
  await requireClient(actor, clientId);
  const sha256 = createHash("sha256").update(input.content).digest("hex");

  return withTenant(actor.tenantId, async (tx) => {
    const inserted = await tx
      .insert(knowledgeDocuments)
      .values({
        tenantId: actor.tenantId,
        clientId,
        title: input.title,
        source: input.source ?? "note",
        mimeType: "text/plain",
        sizeBytes: Buffer.byteLength(input.content, "utf8"),
        sha256,
        contentText: input.content,
        ingestedAt: new Date(),
        createdBy: actor.userId,
      })
      .onConflictDoNothing({ target: [knowledgeDocuments.tenantId, knowledgeDocuments.clientId, knowledgeDocuments.sha256] })
      .returning();

    if (inserted.length === 0) {
      throw new ApiError("CONFLICT", "An identical document already exists for this client");
    }
    return inserted[0];
  });
}

export async function listKnowledge(actor: ActorContext, clientId: string) {
  await requireClient(actor, clientId);
  const rows = await db
    .select({
      id: knowledgeDocuments.id,
      title: knowledgeDocuments.title,
      source: knowledgeDocuments.source,
      sizeBytes: knowledgeDocuments.sizeBytes,
      ingestedAt: knowledgeDocuments.ingestedAt,
      createdAt: knowledgeDocuments.createdAt,
    })
    .from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.clientId, clientId), eq(knowledgeDocuments.tenantId, actor.tenantId), isNull(knowledgeDocuments.deletedAt)))
    .orderBy(desc(knowledgeDocuments.createdAt))
    .limit(100);
  return rows;
}

/* ─────────────────────────── Dashboard aggregates ─────────────────────────── */

export async function tenantOverview(actor: ActorContext) {
  // Row-level visibility is expressed as a parameterised array comparison (never string-built SQL).
  const visibility = actor.allowedClientIds
    ? actor.allowedClientIds.length === 0
      ? sql`false`
      : sql`c.id = any(${actor.allowedClientIds}::uuid[])`
    : sql`true`;

  const rows = await db.execute<{
    total_clients: number;
    active_clients: number;
    onboarding_clients: number;
    archived_clients: number;
  }>(sql`
    select
      count(*)::int as total_clients,
      count(*) filter (where c.status = 'active')::int as active_clients,
      count(*) filter (where c.status = 'onboarding')::int as onboarding_clients,
      count(*) filter (where c.status = 'archived')::int as archived_clients
    from clients c
    where c.tenant_id = ${actor.tenantId}::uuid and c.deleted_at is null and ${visibility}
  `);

  const budgetRows = await db.execute<{ monthly_cap: string; channel: string; client_name: string }>(sql`
    select b.monthly_cap, b.channel, c.name as client_name
    from client_budgets b
    join clients c on c.id = b.client_id
    where b.tenant_id = ${actor.tenantId}::uuid and c.deleted_at is null and ${visibility}
    order by b.monthly_cap desc
    limit 5
  `);

  const recent = await listClients(actor, { limit: 5 });

  const totals = rows.rows[0] ?? {
    total_clients: 0,
    active_clients: 0,
    onboarding_clients: 0,
    archived_clients: 0,
  };

  const monthlyBudget = budgetRows.rows.reduce((sum, row) => sum + Number(row.monthly_cap), 0);

  return {
    clients: totals,
    monthlyBudget,
    currency: "USD",
    topBudgets: budgetRows.rows.map((row) => ({
      client: row.client_name,
      channel: row.channel,
      monthlyCap: Number(row.monthly_cap),
    })),
    recentClients: recent.items,
  };
}

/** Loads the full client context in one call for the workspace UI. */
export async function getClientContext(actor: ActorContext, clientId: string) {
  const client = await requireClient(actor, clientId);
  const [brand, segments, comps, locs, objs, budgets, kpis] = await Promise.all([
    db
      .select()
      .from(brandGuidelines)
      .where(and(eq(brandGuidelines.clientId, clientId), eq(brandGuidelines.isCurrent, true)))
      .limit(1),
    db.select().from(audienceSegments).where(eq(audienceSegments.clientId, clientId)).orderBy(asc(audienceSegments.name)),
    db.select().from(competitors).where(eq(competitors.clientId, clientId)).orderBy(asc(competitors.name)),
    db.select().from(serviceLocations).where(eq(serviceLocations.clientId, clientId)).orderBy(asc(serviceLocations.label)),
    db.select().from(objectives).where(eq(objectives.clientId, clientId)).orderBy(asc(objectives.priority)),
    db.select().from(clientBudgets).where(eq(clientBudgets.clientId, clientId)).orderBy(desc(clientBudgets.effectiveFrom)),
    db.select().from(kpiTargets).where(eq(kpiTargets.clientId, clientId)).orderBy(asc(kpiTargets.metric)),
  ]);

  return {
    client,
    brand: brand[0] ?? null,
    segments,
    competitors: comps,
    locations: locs,
    objectives: objs,
    budgets,
    kpis,
  };
}

/* ─────────────────────────── Notes ─────────────────────────── */

export async function addNote(actor: ActorContext, clientId: string, body: string, visibility: "internal" | "client" = "internal") {
  await requireClient(actor, clientId);
  return withTenant(actor.tenantId, async (tx) => {
    const inserted = await tx
      .insert(clientNotes)
      .values({
        tenantId: actor.tenantId,
        clientId,
        authorMembershipId: actor.membershipId,
        body,
        visibility,
      })
      .returning();
    return inserted[0];
  });
}

export async function listNotes(actor: ActorContext, clientId: string) {
  await requireClient(actor, clientId);
  const rows = await db
    .select()
    .from(clientNotes)
    .where(and(eq(clientNotes.clientId, clientId), eq(clientNotes.tenantId, actor.tenantId)))
    .orderBy(asc(clientNotes.createdAt))
    .limit(100);
  return rows.filter((note) => (actor.role === "client" ? note.visibility === "client" : true));
}
