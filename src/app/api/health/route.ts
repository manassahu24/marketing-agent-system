import { sql } from "drizzle-orm";
import { db } from "@/db";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

type Component = { status: "ok" | "degraded" | "down"; detail: string };

/**
 * Platform healthcheck.
 *
 * The platform contract is `{ ok: boolean }`; `components` is additive and reports only what was
 * actually probed in this request — never an assumed value. This is how the honest-status rule is
 * enforced operationally: if the agent plane, RLS layer or queue driver is not available, the
 * response says so rather than reporting a green checkmark.
 */
async function probeComponents() {
  const components: Record<string, Component> = {
    db: { status: "down", detail: "not probed" },
    migrations: { status: "down", detail: "not probed" },
    securityLayer: { status: "down", detail: "not probed" },
    semanticMemory: { status: "degraded", detail: "not probed" },
    queue: { status: "degraded", detail: "not probed" },
    agentPlane: { status: "degraded", detail: "not probed" },
    llmProvider: { status: "degraded", detail: "not probed" },
    seed: { status: "down", detail: "not probed" },
  };

  try {
    await db.execute(sql`select 1`);
    components.db = { status: "ok", detail: "postgres reachable" };
  } catch (error) {
    components.db = { status: "down", detail: error instanceof Error ? error.message : "unknown error" };
    return components;
  }

  // Migration set 1 present?
  try {
    const tables = await db.execute<{ present: number }>(sql`
      select count(*)::int as present from information_schema.tables
      where table_schema = 'public'
        and table_name in ('tenants','users','tenant_memberships','client_scopes','sessions','role_permissions',
                           'audit_log','clients','onboarding_submissions','brand_guidelines','audience_segments',
                           'competitors','service_locations','objectives','client_budgets','kpi_targets',
                           'client_notes','knowledge_documents','notifications','rate_limit_buckets')
    `);
    const present = Number(tables.rows[0]?.present ?? 0);
    components.migrations = {
      status: present === 20 ? "ok" : "degraded",
      detail: `${present}/20 migration set 1 tables present`,
    };
  } catch (error) {
    components.migrations = { status: "down", detail: error instanceof Error ? error.message : "probe failed" };
  }

  // Security layer applied? (RLS enabled + append-only trigger)
  try {
    const rls = await db.execute<{ enabled: number }>(sql`
      select count(distinct c.relname)::int as enabled
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relrowsecurity = true
        and c.relname in ('clients','tenant_memberships','client_scopes','sessions','role_permissions',
                          'brand_guidelines','audience_segments','competitors','service_locations','objectives',
                          'client_budgets','kpi_targets','client_notes','knowledge_documents','notifications','audit_log')
    `);
    const trigger = await db.execute<{ present: number }>(sql`
      select count(*)::int as present from information_schema.triggers
      where trigger_name = 'audit_log_no_mutation'
    `);
    const enabled = Number(rls.rows[0]?.enabled ?? 0);
    const appendOnly = Number(trigger.rows[0]?.present ?? 0);
    components.securityLayer = {
      status: enabled >= 16 && appendOnly > 0 ? "ok" : "degraded",
      detail: `RLS enabled on ${enabled} tables, append-only audit trigger ${appendOnly > 0 ? "installed" : "missing"}`,
    };
  } catch (error) {
    components.securityLayer = { status: "degraded", detail: error instanceof Error ? error.message : "probe failed" };
  }

  // Semantic memory driver (ADR-005)
  try {
    const vector = await db.execute<{ extname: string }>(
      sql`select extname from pg_extension where extname = 'vector'`,
    );
    components.semanticMemory =
      vector.rows.length > 0
        ? { status: "ok", detail: "pgvector driver" }
        : { status: "degraded", detail: "jsonb + pg_trgm fallback (pgvector not installed)" };
  } catch {
    components.semanticMemory = { status: "degraded", detail: "probe failed, assuming jsonb fallback" };
  }

  // Queue driver (ADR-006)
  const queueDriver = process.env.QUEUE_DRIVER ?? "pg_queue";
  components.queue =
    queueDriver === "celery_redis"
      ? { status: "degraded", detail: "celery_redis selected; broker health is reported by the worker process" }
      : { status: "ok", detail: "pg_queue on postgres (FOR UPDATE SKIP LOCKED)" };

  // Orchestration plane (ADR-001)
  const agentApiUrl = process.env.AGENT_API_URL;
  const agentMode = process.env.AGENT_PLANE_MODE ?? "node_kernel";
  if (!agentApiUrl || agentMode === "node_kernel") {
    components.agentPlane = {
      status: "degraded",
      detail: `node_kernel executor selected (${agentMode}${agentApiUrl ? "" : "; AGENT_API_URL unset"}) — LangGraph plane is Phase 2`,
    };
  } else {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const response = await fetch(`${agentApiUrl.replace(/\/$/, "")}/health`, {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      components.agentPlane = {
        status: response.ok ? "ok" : "degraded",
        detail: response.ok ? `langgraph plane reachable at ${agentApiUrl}` : `langgraph plane returned ${response.status}`,
      };
    } catch {
      components.agentPlane = {
        status: "degraded",
        detail: "langgraph plane unreachable — BFF fails over to the node_kernel executor",
      };
    }
  }

  // LLM provider (ADR-013) — key presence only, never the value
  const provider = process.env.LLM_PROVIDER ?? "mock";
  const providerEnvKeys: Record<string, string> = {
    gemini: "LLM_GEMINI_API_KEY",
    openai: "LLM_OPENAI_API_KEY",
    anthropic: "LLM_ANTHROPIC_API_KEY",
    local: "LOCAL_LLM_BASE_URL",
  };
  if (provider === "mock") {
    components.llmProvider = { status: "ok", detail: "deterministic mock adapter (no external spend)" };
  } else {
    const keyName = providerEnvKeys[provider];
    const configured = keyName ? Boolean(process.env[keyName]) : false;
    components.llmProvider = {
      status: configured ? "ok" : "degraded",
      detail: configured
        ? `${provider} selected (credential present, never logged)`
        : `${provider} selected but ${keyName ?? "required credential"} missing — executor degrades to mock`,
    };
  }

  // Bootstrap state
  try {
    const tenants = await db.execute<{ count: number }>(sql`select count(*)::int as count from tenants`);
    const grants = await db.execute<{ count: number }>(sql`select count(*)::int as count from role_permissions`);
    const tenantCount = Number(tenants.rows[0]?.count ?? 0);
    const grantCount = Number(grants.rows[0]?.count ?? 0);
    components.seed = {
      status: tenantCount > 0 && grantCount > 0 ? "ok" : "degraded",
      detail: `${tenantCount} tenant(s), ${grantCount} capability grant rows`,
    };
  } catch (error) {
    components.seed = { status: "down", detail: error instanceof Error ? error.message : "probe failed" };
  }

  return components;
}

export async function GET() {
  const components = await probeComponents();
  const critical: Component[] = [components.db, components.migrations];
  const ok = critical.every((component) => component.status === "ok");

  if (!ok) logger.warn("health.degraded", { components });

  return Response.json(
    { ok, components, service: "m-automations-ai-marketing-os", phase: 1 },
    { status: ok ? 200 : 500 },
  );
}
