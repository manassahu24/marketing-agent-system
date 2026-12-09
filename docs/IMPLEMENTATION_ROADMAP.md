# Implementation Roadmap — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Six phases, each ending in a demonstrable, tested increment.
> Definition of done for every phase: code + tests passing + docs updated + honest status notes.

## Phase 0 — Foundations & design (this phase)

| Deliverable | State |
|---|---|
| Environment audit with verified facts | ✅ `docs/ENVIRONMENT_AUDIT.md` |
| PRD | ✅ `docs/PRD.md` |
| Architecture spec (dual-executor, ports/adapters) | ✅ `docs/SYSTEM_ARCHITECTURE.md` |
| Database design (41 tables, RLS, indexes) | ✅ `docs/DATABASE_SCHEMA.md` |
| Agent specifications (14 agents) | ✅ `docs/AGENT_SPECIFICATIONS.md` |
| Workflow specifications (11 workflows) | ✅ `docs/AGENT_WORKFLOWS.md` |
| API contracts (BFF + agent plane) | ✅ `docs/API_CONTRACTS.md` |
| Security design (RBAC, RLS, approvals, secrets) | ✅ `docs/SECURITY.md` |
| Integration plan with honest status | ✅ `docs/INTEGRATIONS.md` |
| Testing strategy | ✅ `docs/TESTING.md` |
| ADR log | ✅ `docs/DECISIONS.md` |
| Docs portal (readable in the app) | ✅ implemented this phase |
| Local topology files (compose, env example) | ✅ authored; **compose untested — no Docker in sandbox** |
| Risks | ✅ `docs/ENVIRONMENT_AUDIT.md` §4, `docs/DECISIONS.md` |

**Explicitly NOT built in Phase 0:** no app modules, no agents, no DB tables, no auth. The only
runtime additions are the docs portal and the extended health endpoint.

## Phase 1 — Backend foundation, tenancy, clients, dashboard shell

**Goal:** a logged-in, tenant-scoped app with real client data.

1. Schema migration set 1 (tenancy, auth, clients, context tables, audit, notifications) + RLS policies + `app_user` role.
2. `ActorContext`, session auth (Argon2id, DB sessions, CSRF), capability registry + `requireCapability`.
3. Repository layer with enforced tenant scoping; `withTenant` transaction helper.
4. Client management APIs + onboarding form flow (multi-section, versioned submissions).
5. Client workspace UI: profile, brand, audience, competitors, locations, objectives, budgets, KPIs, knowledge base.
6. Agency dashboard shell + navigation + empty states; design system primitives (cards, tables, badges, provenance chips).
7. Rate limiting; structured logging with redaction; `/api/health` component reporting.
8. **Tests:** tenant isolation (API + SQL), RBAC matrix, auth flows, onboarding validation, budget-cap write validation.
9. **Demo:** log in → create client → complete onboarding → knowledge base ingested (mock embeddings).

## Phase 2 — Orchestrator, registry, memory, approval engine

**Goal:** W1 runs end-to-end locally, resumable through an approval interrupt.

1. Schema set 2 (agents, workflows, nodes, deps, runs, executions, events, approvals, audit, tasks, knowledge, memory, jobs, schedules).
2. Seed agent registry (14 agents, prompts v1, schemas, tool allowlists) + workflow definitions W1.
3. `JobQueue` port + `pg_queue` adapter (Celery adapter interface stubbed, documented).
4. `LLMPort` + adapters: `mock` (deterministic), `gemini`, `openai`, `anthropic`, `local` — real ones behind keys, contract-tested against schema validation only.
5. `NodeKernelExecutor` (TS) + `LangGraphExecutor` (FastAPI) reading the same definitions; failover in BFF.
6. `GuardService` + approval rows + resume; `/approvals` UI with approve/reject/revision.
7. `/agents`, `/runs`, `/runs/[id]` UI (timeline, state diff, agent I/O, retries).
8. **Tests:** W1 happy path, interrupt+resume, reject, revision, loop guards, timeout, idempotency, guard budget arithmetic, approval expiry.
9. **Demo:** run W1 → approval → resume → artefacts visible in client workspace.

## Phase 3 — SEO + paid media with mock connectors

**Goal:** W2/W3/W4 produce drafts and gated launches.

1. Schema set 3 (SEO, campaigns, variants, negatives, metrics, integrations, credentials, connector_calls).
2. Connector port + mock adapters (meta_ads, google_ads, search_console, search_provider) + fixture library.
3. SEO, Local SEO, Meta Ads, Google Ads agents (full schemas) + workflows W2/W3/W4.
4. `/seo`, `/campaigns` UI; campaign draft editor; launch → approval → connector execution (mock).
5. Real adapters behind flags: **Search Console first (lowest risk, read-only)**, then Meta insights (read-only), then Google Ads (read-only). Writes (launch) remain flag-gated until sandbox-validated.
6. Credentials vault with envelope encryption + rotation + `/settings/integrations` UI + `test()`.
7. **Tests:** keyword fixtures, audit findings, RSA limits, negative collisions, budget invariants, connector error paths, secret vault round-trip, SSRF guard, rate limits, tenant-scoped connector logs.

## Phase 4 — Content, creative, social, CRO, publishing

**Goal:** W5/W6/W7 with approval-gated publishing.

1. Schema set 4 (content, channels, posts, interactions, CRO tables, webhooks_out).
2. Content, Creative Director, Social Media Manager, CRO agents + workflows.
3. Content calendar UI (month view, drag-to-slot), review workflow, publish → WordPress/social mock.
4. CRO audit UI (findings, experiments backlog).
5. Real adapters (behind flags, tested): WordPress publish, GBP where supported, social publish per platform.
6. **Tests:** brand-voice mechanical checks, calendar uniqueness, publish gating, engagement triage, CRO severity mapping, WP adapter contract test.

## Phase 5 — Analytics, optimization, reporting, schedules

**Goal:** scheduled data → verified KPIs → gated reports.

1. Schema set 5 (snapshots, leads, lead_events, reports).
2. Analytics, Optimization, Reporting, Client Success agents + workflows W8–W11.
3. Scheduler (`schedules` + beat/pg cron), daily sync, weekly optimization, weekly/monthly reports.
4. `/analytics`, `/reports` UI with provenance legend; `/activity`, `/notifications`.
5. GA4 + CRM real adapters (read-only) behind flags; email delivery adapter.
6. Cost/token governors; metrics dashboards for the OS itself.
7. **Tests:** KPI math, division-by-zero → null, provenance contamination flag, report uniqueness, schedule firing, retention sweep.

## Phase 6 — Hardening, deployment, SaaS foundations

1. Security pass: CSP, headers, dependency scanning, `pip-audit`, session hardening, MFA.
2. Load/rate-limit tuning; queue concurrency; connection pooling; index review with `EXPLAIN`.
3. Deployment docs: Docker Compose production profile, migration strategy, backup/restore drill, monitoring + alerting, incident runbook.
4. SaaS foundations: tenant provisioning flow, plan limits, onboarding checklist, usage metering, billing stub (no payment integration claimed).
5. Client portal (read-only dashboards + scoped approvals) if approved in PRD open question #1.
6. Penetration test checklist; `docs/` final review; honest status matrix of every integration.

## Sequencing rules

- Nothing enters a phase before its predecessor's tests pass in CI order: `lint → typecheck → unit → api → integration → workflow → e2e`.
- Every phase ships a "what is NOT implemented yet" note in this file (appended at phase end).
- Integrations never move from `mock` to `live` without a passing `test()` and a doc update.
- Budget/approval logic is written once in GuardService; UI never re-implements policy.

## Effort estimate (calendar, single team)

| Phase | Estimate | Critical path |
|---|---|---|
| 0 | done | – |
| 1 | 1.5–2 weeks | schema + RLS + auth + client module |
| 2 | 2–3 weeks | dual-executor equivalence + approval resume |
| 3 | 2–3 weeks | 4 agents + 2 real read-only adapters |
| 4 | 2 weeks | 4 agents + publish gating |
| 5 | 2 weeks | scheduler + 4 agents + 2 real adapters |
| 6 | 1.5–2 weeks | hardening + deployment + SaaS plumbing |
| **Total** | **~11–13 weeks** | |
