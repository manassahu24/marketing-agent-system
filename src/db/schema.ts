/**
 * Drizzle schema — migration set 1 (Phase 1).
 *
 * Scope (docs/IMPLEMENTATION_ROADMAP.md, Phase 1):
 *   tenancy, identity, RBAC, client management + onboarding, brand/audience/competitor/location/
 *   objective/budget/KPI context, knowledge base, append-only audit trail, notifications,
 *   durable rate-limit buckets.
 *
 * Conventions (docs/DATABASE_SCHEMA.md):
 *   - uuid PKs (gen_random_uuid), timestamptz everywhere, soft delete via deleted_at
 *   - every tenant-scoped table carries tenant_id
 *   - enumerations are text + CHECK (ADR-009); CHECK constraints live in scripts/db/security.sql
 *   - money is numeric(14,2) + currency code, never floats
 *   - append-only tables (audit_log) are protected by triggers in scripts/db/security.sql
 */
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/* ─────────────────────────── Tenancy, identity, RBAC ─────────────────────────── */

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    plan: text("plan").notNull().default("internal"),
    baseCurrency: text("base_currency").notNull().default("USD"),
    timezone: text("timezone").notNull().default("UTC"),
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("tenants_slug_uq").on(t.slug)],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    passwordHash: text("password_hash"),
    status: text("status").notNull().default("invited"),
    inviteTokenHash: text("invite_token_hash"),
    mfaSecretEnc: text("mfa_secret_enc"),
    failedLoginCount: integer("failed_login_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

export const tenantMemberships = pgTable(
  "tenant_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    clientScope: text("client_scope").notNull().default("all"),
    isActive: boolean("is_active").notNull().default(true),
    invitedBy: uuid("invited_by"),
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("tenant_memberships_tenant_user_uq").on(t.tenantId, t.userId),
    index("tenant_memberships_tenant_idx").on(t.tenantId, t.isActive),
  ],
);

/** Row-level client restriction, used only when membership.client_scope = 'subset'. */
export const clientScopes = pgTable(
  "client_scopes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => tenantMemberships.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("client_scopes_pair_uq").on(t.membershipId, t.clientId),
    index("client_scopes_tenant_idx").on(t.tenantId, t.membershipId),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => tenantMemberships.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    csrfSecret: text("csrf_secret").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    idleExpiresAt: timestamp("idle_expires_at", { withTimezone: true }).notNull(),
    absoluteExpiresAt: timestamp("absolute_expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_uq").on(t.tokenHash),
    index("sessions_tenant_expires_idx").on(t.tenantId, t.absoluteExpiresAt),
    index("sessions_user_idx").on(t.userId),
  ],
);

/** Capability grants per role, editable by `owner` (audited). Deny-by-default. */
export const rolePermissions = pgTable(
  "role_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    capability: text("capability").notNull(),
    allowed: boolean("allowed").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("role_permissions_uq").on(t.tenantId, t.role, t.capability)],
);

/* ─────────────────────────── Audit trail (append-only) ─────────────────────────── */

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id"),
    actorType: text("actor_type").notNull().default("user"),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: uuid("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    reason: text("reason"),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_action_idx").on(t.action),
  ],
);

/* ─────────────────────────── Clients ─────────────────────────── */

export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    industry: text("industry"),
    websiteUrl: text("website_url"),
    businessDescription: text("business_description"),
    contact: jsonb("contact").notNull().default(sql`'{}'::jsonb`),
    address: jsonb("address").notNull().default(sql`'{}'::jsonb`),
    displayCurrency: text("display_currency").notNull().default("USD"),
    status: text("status").notNull().default("onboarding"),
    primaryOwnerMembershipId: uuid("primary_owner_membership_id"),
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
    retentionPolicy: jsonb("retention_policy").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("clients_tenant_slug_uq").on(t.tenantId, t.slug),
    index("clients_tenant_status_idx").on(t.tenantId, t.status),
    index("clients_tenant_owner_idx").on(t.tenantId, t.primaryOwnerMembershipId),
  ],
);

export const onboardingSubmissions = pgTable(
  "onboarding_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    formVersion: text("form_version").notNull().default("v1"),
    answers: jsonb("answers").notNull(),
    submittedBy: uuid("submitted_by"),
    completed: boolean("completed").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("onboarding_submissions_client_idx").on(t.tenantId, t.clientId, t.createdAt)],
);

export const brandGuidelines = pgTable(
  "brand_guidelines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    voice: text("voice"),
    tone: jsonb("tone").notNull().default(sql`'[]'::jsonb`),
    bannedWords: text("banned_words").array().notNull().default(sql`'{}'::text[]`),
    styleNotes: text("style_notes"),
    palette: jsonb("palette").notNull().default(sql`'{}'::jsonb`),
    doDont: jsonb("do_dont").notNull().default(sql`'{}'::jsonb`),
    exampleCopy: jsonb("example_copy").notNull().default(sql`'[]'::jsonb`),
    isCurrent: boolean("is_current").notNull().default(true),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("brand_guidelines_client_version_uq").on(t.clientId, t.version),
    index("brand_guidelines_client_idx").on(t.tenantId, t.clientId, t.version),
  ],
);

export const audienceSegments = pgTable(
  "audience_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    demographics: jsonb("demographics").notNull().default(sql`'{}'::jsonb`),
    psychographics: jsonb("psychographics").notNull().default(sql`'{}'::jsonb`),
    painPoints: text("pain_points").array().notNull().default(sql`'{}'::text[]`),
    triggers: text("triggers").array().notNull().default(sql`'{}'::text[]`),
    preferredChannels: text("preferred_channels").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [index("audience_segments_client_idx").on(t.tenantId, t.clientId)],
);

export const competitors = pgTable(
  "competitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    websiteUrl: text("website_url"),
    notes: text("notes"),
    strengths: text("strengths").array().notNull().default(sql`'{}'::text[]`),
    weaknesses: text("weaknesses").array().notNull().default(sql`'{}'::text[]`),
    estimatedShare: text("estimated_share"),
    createdAt: createdAt(),
  },
  (t) => [index("competitors_client_idx").on(t.tenantId, t.clientId)],
);

export const serviceLocations = pgTable(
  "service_locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    country: text("country"),
    region: text("region"),
    city: text("city"),
    postalCode: text("postal_code"),
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lng: numeric("lng", { precision: 9, scale: 6 }),
    radiusKm: integer("radius_km"),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("service_locations_client_idx").on(t.tenantId, t.clientId)],
);

export const objectives = pgTable(
  "objectives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    priority: integer("priority").notNull().default(3),
    horizon: text("horizon").notNull().default("quarter"),
    targetMetric: text("target_metric"),
    targetValue: numeric("target_value", { precision: 14, scale: 2 }),
    createdAt: createdAt(),
  },
  (t) => [index("objectives_client_idx").on(t.tenantId, t.clientId, t.priority)],
);

export const clientBudgets = pgTable(
  "client_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    monthlyCap: numeric("monthly_cap", { precision: 14, scale: 2 }).notNull(),
    dailyCap: numeric("daily_cap", { precision: 14, scale: 2 }),
    perCampaignCap: numeric("per_campaign_cap", { precision: 14, scale: 2 }),
    currency: text("currency").notNull().default("USD"),
    autoRaiseAllowed: boolean("auto_raise_allowed").notNull().default(false),
    raiseThresholdPct: numeric("raise_threshold_pct", { precision: 5, scale: 2 }).notNull().default("20.00"),
    effectiveFrom: date("effective_from").notNull().defaultNow(),
    effectiveTo: date("effective_to"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("client_budgets_lookup_idx").on(t.tenantId, t.clientId, t.channel, t.effectiveFrom)],
);

export const kpiTargets = pgTable(
  "kpi_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    objectiveId: uuid("objective_id"),
    metric: text("metric").notNull(),
    period: text("period").notNull().default("monthly"),
    targetValue: numeric("target_value", { precision: 14, scale: 4 }),
    floorValue: numeric("floor_value", { precision: 14, scale: 4 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("kpi_targets_client_metric_period_uq").on(t.clientId, t.metric, t.period)],
);

export const clientNotes = pgTable(
  "client_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    authorMembershipId: uuid("author_membership_id"),
    body: text("body").notNull(),
    visibility: text("visibility").notNull().default("internal"),
    createdAt: createdAt(),
  },
  (t) => [index("client_notes_client_idx").on(t.tenantId, t.clientId, t.createdAt)],
);

/* ─────────────────────────── Knowledge base ─────────────────────────── */

export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    source: text("source").notNull().default("note"),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    sha256: text("sha256").notNull(),
    contentText: text("content_text").notNull(),
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("knowledge_documents_dedupe_uq").on(t.tenantId, t.clientId, t.sha256),
    index("knowledge_documents_client_idx").on(t.tenantId, t.clientId, t.createdAt),
  ],
);

/* ─────────────────────────── Notifications ─────────────────────────── */

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    recipientMembershipId: uuid("recipient_membership_id")
      .notNull()
      .references(() => tenantMemberships.id, { onDelete: "cascade" }),
    clientId: uuid("client_id"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    severity: text("severity").notNull().default("info"),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_recipient_idx").on(t.tenantId, t.recipientMembershipId, t.readAt, t.createdAt)],
);

/* ─────────────────────────── Durable rate limiting ─────────────────────────── */

export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id"),
    bucketKey: text("bucket_key").notNull(),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
    count: integer("count").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("rate_limit_buckets_key_uq").on(t.bucketKey), index("rate_limit_buckets_window_idx").on(t.windowStartedAt)],
);
