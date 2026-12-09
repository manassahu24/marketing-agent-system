# M Automations AI Marketing OS — Documentation Index

> Status: **Approved (Phase 0)** · Start here. Every document below is readable inside the app at
> `/docs/[slug]` (escape-first rendering, no third-party markdown dependency).

| Document | Purpose | Read when |
|---|---|---|
| [ENVIRONMENT_AUDIT.md](ENVIRONMENT_AUDIT.md) | Verified environment facts, capability matrix, the 7 architectural contradictions and their resolutions | First — everything else assumes it |
| [PRD.md](PRD.md) | Problem, vision, users, roles, functional requirements, journeys, success metrics, open questions | Deciding what we build |
| [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) | Three planes, dual-executor strategy, orchestration design, LLM abstraction, failure modes | Designing or reviewing |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | 41 tables, columns, constraints, indexes, RLS, migration plan per phase | Writing schema or queries |
| [AGENT_SPECIFICATIONS.md](AGENT_SPECIFICATIONS.md) | All 14 agents: responsibility, system prompt, typed I/O, tools, error handling, tests | Implementing an agent |
| [AGENT_WORKFLOWS.md](AGENT_WORKFLOWS.md) | 11 workflow DAGs, routing, dependency/fallback rules, resume semantics, test matrix | Implementing orchestration |
| [API_CONTRACTS.md](API_CONTRACTS.md) | BFF + agent-plane routes, envelopes, error codes, rate limits, sync strategy | Touching any endpoint |
| [SECURITY.md](SECURITY.md) | AuthN/AuthZ, tenant isolation layers, secrets, GuardService, injection control, audit | Anything touching data or spend |
| [INTEGRATIONS.md](INTEGRATIONS.md) | Connector contract, inventory, mock adapters, real-adapter delivery process, feature flags | Wiring a platform |
| [TESTING.md](TESTING.md) | Test pyramid, reproducible commands, fixtures, coverage gates, CI sketch | Writing or running tests |
| [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md) | Six phases with deliverables, tests and demos; honest status per phase | Planning work |
| [DECISIONS.md](DECISIONS.md) | 15 ADRs plus the contradiction-resolution summary | Disagreeing with a design |
| [.env.example](../.env.example) | Full environment contract (no secrets committed) | Configuring locally |
| [docker-compose.yml](../docker-compose.yml) | Canonical local topology (Postgres+pgvector, Redis, web, agent, worker, beat, n8n) | Running the stack |

## Phase 0 in one paragraph

The environment cannot run the stack exactly as originally specified (no pgvector, no Redis, no
Docker, Next.js-only managed runtime). Instead of pretending otherwise, the design keeps the required
Python/LangGraph plane as the **primary** orchestration engine and makes **workflow definitions data**
so a Node kernel executor can reproduce identical behaviour locally. Semantic memory, the job queue and
the LLM are all behind ports with a local-first adapter and a production adapter. Tenant isolation is
structural (`tenant_id` + RLS + typed actor context), approval and budget enforcement lives in one
server-side `GuardService` rather than in prompts, and every piece of data carries provenance so the
product never presents simulated numbers as measured ones.

## Honest implementation status

| Area | Status |
|---|---|
| Design documents | ✅ complete (this directory) |
| Docs portal + component-aware health endpoint | ✅ implemented in Phase 0 |
| Docker Compose topology | ⚠️ authored, **unexecuted** (no Docker daemon in sandbox) |
| Database migrations | ❌ not applied yet (Phase 1) |
| Authentication / RBAC / tenant guard | ❌ Phase 1 |
| Orchestrator, agents, approval engine | ❌ Phase 2 |
| Connector adapters (mock or real) | ❌ Phase 3+ |
| Analytics, reports, schedulers | ❌ Phase 5 |
| Production hardening, SaaS onboarding | ❌ Phase 6 |

## How to review this packet

1. Read `ENVIRONMENT_AUDIT.md` (10 minutes) — it explains every deviation from the original brief.
2. Read `DECISIONS.md` ADR-001 and ADR-003 — the two decisions with the largest consequences.
3. Skim `PRD.md` §10 for the five open questions that need a product decision.
4. Skim `SYSTEM_ARCHITECTURE.md` §1–3, then `DATABASE_SCHEMA.md` §0–2 and `SECURITY.md` §4–6.
5. Approve, or comment on the open questions — Phase 1 starts with the schema in `DATABASE_SCHEMA.md`.
