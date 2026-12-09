# Architecture Decision Log — M Automations AI Marketing OS

Format: ADR (Context → Decision → Consequences → Alternatives rejected → Status).

---

## ADR-001 — Dual-executor orchestration: LangGraph plane + Node kernel fallback
**Context.** The required stack is Python + FastAPI + LangGraph. The managed runtime in this
environment builds and starts **only** Next.js and healthchecks `/api/health`; a long-lived uvicorn
sidecar cannot be guaranteed (see `ENVIRONMENT_AUDIT.md` fact 9). Demanding a Python process before
any workflow can run would make the product un-demoable here.
**Decision.** Workflow definitions (agents, nodes, edges, policies, gates) are **data** in Postgres.
Two executors consume them: `LangGraphExecutor` (FastAPI, preferred) and `NodeKernelExecutor`
(TypeScript, always available). The BFF selects by health and records `runtime` in `workflow_runs`.
Golden-trace contract tests bind the two together.
**Consequences.** ✅ Always-runnable product; ✅ required Python/LangGraph stack remains the primary
engine; ✅ clean failover. ⚠️ Drift risk — mitigated by definitions-as-data and shared trace tests.
⚠️ Extra test surface.
**Rejected.** (a) Python-only: fails the "functional end-to-end workflows" requirement here.
(b) TypeScript-only: violates the stated stack. (c) Recomputing LLM output in the UI: insecure.
**Status.** Accepted (Phase 0). Re-review at end of Phase 2 with drift-test results.

## ADR-002 — Multi-tenant from the first migration
**Context.** Internal use today, SaaS later.
**Decision.** `tenant_id` on every business row, RLS from migration set 1, `ActorContext` mandatory,
first tenant seeded as the internal agency (`plan: internal`).
**Consequences.** ✅ No schema rewrite later; ✅ isolation testable early. ⚠️ Slightly more code per
query. **Rejected.** Single-agency schema + later retrofit (known source of data leaks).
**Status.** Accepted.

## ADR-003 — Enforcement in `GuardService`, not in prompts
**Context.** Requirement: enforce budget caps and permissions in backend services, not only agent prompts.
**Decision.** One server-side choke point evaluates capability + client scope + integration status +
budget arithmetic + approval policy, both when a proposal is created **and** again at decision time.
**Consequences.** ✅ No prompt-injection path to spend; ✅ one place to test. ⚠️ Guard must stay the
only entry point — enforced by code review and a test that scans for direct connector writes.
**Status.** Accepted.

## ADR-004 — Mandatory data provenance (`live | mock | stale`)
**Context.** Requirement: never fabricate API responses; local-first with no paid services.
**Decision.** Provenance is a non-null column on every metric-bearing row and every integration; the
Reporting Agent is forced to set `contains_simulated_data = true` when any contributing source is mock.
**Consequences.** ✅ Honest dashboards/reports; ✅ easy to audit. ⚠️ Mock-laden reports need an explicit
client warning. **Rejected.** Free-text "source" fields (untestable).
**Status.** Accepted.

## ADR-005 — Semantic memory: pgvector when available, jsonb + trigram otherwise
**Context.** This Postgres cluster cannot install `vector`.
**Decision.** Capability probe at boot selects the driver; both columns exist in the schema; a
`KnowledgeIndex` port hides the choice; driver surfaced in `/api/health` and the UI.
**Consequences.** ✅ Works everywhere; ✅ production upgrade is a `CREATE EXTENSION` + re-index.
⚠️ jsonb path is slower beyond ~20k chunks/tenant → bounded by caps + trigram prefilter.
**Status.** Accepted; re-probe in Phase 3.

## ADR-006 — `JobQueue` port with `pg_queue` and Celery adapters
**Context.** No Redis here; production wants Celery + beat.
**Decision.** One port, two adapters: `celery_redis` (prod) and `pg_queue`
(`FOR UPDATE SKIP LOCKED`, attempts, backoff, idempotency, `run_at` scheduling).
**Consequences.** ✅ Runs with zero extra infra locally; ✅ handlers written once.
⚠️ Polling latency ~1 s; advisory-lock care required. **Status.** Accepted.

## ADR-007 — Docker Compose is canonical, but bare-metal mode is first-class
**Context.** No Docker daemon in this environment; developer machines differ.
**Decision.** Ship `docker-compose.yml` (Postgres+pgvector, Redis, web, agent, worker, beat, n8n
profiles) **and** a documented bare-metal path plus a `doctor` check that reports live topology.
**Consequences.** ✅ Nothing is Docker-locked; ✅ compose is testable on any Docker host.
⚠️ Compose remains untested until a Docker host is available (honest flag in the roadmap).
**Status.** Accepted.

## ADR-008 — Drizzle is the schema source of truth; Python reads the same tables
**Context.** Two languages, one database.
**Decision.** Drizzle owns migrations; the agent plane uses SQLAlchemy Core with typed Table
definitions generated from the same DDL, verified by a contract test comparing table/column sets.
**Consequences.** ✅ No dual migration systems. ⚠️ A sync test is mandatory.
**Rejected.** Alembic + Drizzle in parallel (drift guaranteed). **Status.** Accepted.

## ADR-009 — Enumerations as `text` + `CHECK`, not native Postgres enums
**Context.** Marketing taxonomies evolve weekly.
**Decision.** `text` with `CHECK (col IN (...))` + a TypeScript union type + a Pydantic enum, all
generated from one constants module.
**Consequences.** ✅ Cheap extension. ⚠️ Slightly weaker DB-level guarantees than native enums.
**Status.** Accepted.

## ADR-010 — Append-only audit via triggers + insert-only app path
**Context.** Requirement: audit trails that cannot be rewritten.
**Decision.** `audit_log`, `workflow_events`, `approval_audit`, `connector_calls` are append-only with
BEFORE UPDATE/DELETE triggers raising an exception; app role has only INSERT/SELECT.
**Consequences.** ✅ Tamper-evident history. ⚠️ No corrections — mistakes are corrected by new rows.
**Status.** Accepted.

## ADR-011 — Opaque DB-backed sessions over stateless JWTs for the UI
**Context.** Need instant revocation on role change/suspension; single BFF domain.
**Decision.** Random 256-bit token, only the hash stored, cookie `__Host-`, DB lookup per request with
a short cache. Stateless JWTs reserved for the service-to-service plane (short-lived, signed).
**Consequences.** ✅ Revocable, auditable. ⚠️ One DB read per request (acceptable; indexed).
**Status.** Accepted.

## ADR-012 — Approvals are first-class rows, not run-state booleans
**Context.** Need audit history, expiry, escalation, revision, and resume.
**Decision.** `approvals` + `approval_audit` tables; the run stores a reference, not the decision.
**Consequences.** ✅ Survives process restarts; ✅ queryable approval centre; ✅ delegation/expiry.
**Status.** Accepted.

## ADR-013 — Mock LLM is the default provider
**Context.** No provider keys configured; must stay affordable; tests must be reproducible.
**Decision.** `LLM_PROVIDER=mock` default with deterministic, fixture-driven outputs; real providers
selected by env and only validated against output schemas.
**Consequences.** ✅ Zero-cost local dev and CI. ⚠️ Mock output is not marketing-grade prose —
explicitly labelled. **Status.** Accepted.

## ADR-014 — Repository layer with mandatory tenant context
**Context.** Prevention of cross-tenant access at the code level.
**Decision.** Repositories accept `ActorContext`; omitting tenant context is a type error at compile
time and a runtime throw; no unscoped `all()` methods exist.
**Consequences.** ✅ Structural isolation; RLS becomes a second net. **Status.** Accepted.

## ADR-015 — n8n is outbound-only and can never execute gated actions
**Context.** Requirement: optional n8n; security: external triggers must not bypass approvals.
**Decision.** n8n receives signed webhooks and may enqueue jobs; gated actions always resolve through
GuardService + a human decision.
**Consequences.** ✅ Automation without bypassing control. **Status.** Accepted.

---

## Contradictions resolved (summary)

| # | Contradiction | ADR |
|---|---|---|
| 1 | pgvector required vs unavailable | 005 |
| 2 | Redis+Celery required vs absent | 006 |
| 3 | Docker required vs absent | 007 |
| 4 | Python backend vs Next-only runtime | 001 |
| 5 | Multi-tenant SaaS vs single agency | 002 |
| 6 | Agent autonomy vs deterministic control | 003, 012 |
| 7 | Rich demo vs no fabricated data | 004, 013 |
