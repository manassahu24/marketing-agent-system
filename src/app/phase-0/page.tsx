import Link from "next/link";
import { listDocs } from "@/lib/docs";

export const dynamic = "force-dynamic";

const contradictions = [
  ["pgvector required → not installed", "ADR-005", "Semantic memory behind a port: pgvector when present, jsonb + pg_trgm fallback chosen by probe."],
  ["Redis + Celery → no broker available", "ADR-006", "JobQueue port: celery_redis in production, pg_queue (SKIP LOCKED) locally."],
  ["Docker Compose → no daemon here", "ADR-007", "Compose authored as canonical topology; bare-metal mode is first-class."],
  ["Python/LangGraph backend → runtime starts Next.js only", "ADR-001", "Workflow definitions stored as data; LangGraph executor preferred, Node kernel executor as failover."],
  ["Multi-tenant SaaS → used internally today", "ADR-002", "tenant_id + RLS + ActorContext from migration set 1; internal agency seeded as tenant #1."],
  ["Agent autonomy → deterministic spend control", "ADR-003 / 012", "GuardService is the only path to a gated action; approvals are first-class rows."],
  ["Rich demo → never fabricate data", "ADR-004 / 013", "Mandatory provenance plus a deterministic mock LLM as the default provider."],
];

const notImplemented = [
  "Orchestrator, agent registry and approval engine (Phase 2)",
  "SEO, paid media, content, social and CRO agents (Phases 3–4)",
  "Connector adapters — every platform integration is still design-only (Phase 3+)",
  "Analytics, reports and schedulers (Phase 5)",
  "Production hardening and SaaS onboarding (Phase 6)",
];

export default async function Phase0ReviewPage() {
  const docs = await listDocs();
  const design = docs.filter((doc) =>
    ["ENVIRONMENT_AUDIT", "PRD", "SYSTEM_ARCHITECTURE", "DATABASE_SCHEMA", "AGENT_SPECIFICATIONS", "AGENT_WORKFLOWS", "API_CONTRACTS", "SECURITY", "INTEGRATIONS", "TESTING", "IMPLEMENTATION_ROADMAP", "DECISIONS"].includes(
      doc.slug,
    ),
  );

  return (
    <div className="space-y-6">
      <section className="card p-6">
        <div className="flex flex-wrap gap-2">
          <span className="badge badge-ok">PHASE 0 COMPLETE</span>
          <span className="badge badge-brand">PHASE 1 IMPLEMENTED</span>
          <span className="badge">{design.length} design documents</span>
          <span className="badge">15 ADRs</span>
        </div>
        <h1 className="mt-4 text-3xl font-bold tracking-tight">Architecture review packet</h1>
        <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[var(--text-muted)]">
          Phase 0 delivered the complete design set; Phase 1 implemented the multi-tenant foundation on top of it:
          migration set 1, RLS, session authentication with Argon2id, the capability registry, tenant-scoped
          repositories, client management with onboarding, and the dashboard shell.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/" className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white">
            Open the app dashboard
          </Link>
          <Link href="/docs/IMPLEMENTATION_ROADMAP" className="rounded-lg border px-4 py-2 text-[13px] font-semibold hover:bg-[var(--surface-muted)]">
            Read the roadmap
          </Link>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="border-b px-5 py-4">
          <h2 className="text-[17px] font-bold">Architectural contradictions found &amp; resolved</h2>
        </div>
        <ul className="divide-y">
          {contradictions.map(([label, adr, resolution]) => (
            <li key={label} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-start sm:gap-4">
              <span className="w-full text-[14px] font-semibold sm:w-[34%]">{label}</span>
              <span className="w-full sm:w-[120px]">
                <span className="badge badge-brand">{adr}</span>
              </span>
              <span className="text-[13.5px] text-[var(--text-muted)]">{resolution}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-[17px] font-bold">Design documents</h2>
          <ul className="mt-3 space-y-1.5">
            {design.map((doc) => (
              <li key={doc.slug} className="flex items-center gap-2">
                <Link href={`/docs/${doc.slug}`} className="text-[13.5px] font-semibold text-[var(--brand)] hover:underline">
                  {doc.slug}.md
                </Link>
                <span className="text-[11.5px] text-[var(--text-faint)]">{doc.wordCount.toLocaleString()} words</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card border-[#fedf89] bg-[var(--warn-soft)] p-5">
          <h2 className="text-[17px] font-bold text-[var(--warn)]">Honest status</h2>
          <ul className="mt-3 space-y-1.5">
            {notImplemented.map((item) => (
              <li key={item} className="flex gap-2 text-[13.5px] text-[var(--text-muted)]">
                <span className="text-[var(--warn)]">○</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
            No screen in this application pretends to call a platform API. Integration status is reported explicitly,
            and mock data is always labelled.
          </p>
        </section>
      </div>
    </div>
  );
}
