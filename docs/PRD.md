# PRD — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Product: AI-powered digital marketing agency operating system
> Product owner: M Automations · Doc set: see `docs/` index · Related: `SYSTEM_ARCHITECTURE.md`,
> `DATABASE_SCHEMA.md`, `AGENT_SPECIFICATIONS.md`, `AGENT_WORKFLOWS.md`, `API_CONTRACTS.md`,
> `SECURITY.md`, `INTEGRATIONS.md`, `IMPLEMENTATION_ROADMAP.md`, `DECISIONS.md`.

## 1. Problem statement

M Automations runs marketing for multiple clients across SEO, paid ads, content, social, CRO and
analytics. Today that coordination lives in chat threads, spreadsheets and human memory. The result:

- Strategy and execution knowledge is not retained per client (no shared memory).
- Handoffs between research → strategy → execution → reporting are manual and error-prone.
- Risky actions (launching campaigns, raising budgets, publishing publicly) depend on individual judgement.
- Reporting is assembled by hand every week/month.
- Nothing can be sold to other agencies as a product because there is no tenant model.

## 2. Vision

A single operating system where a **central orchestrator** delegates work to **14 specialised AI
agents**, produces reviewable artefacts, and executes real-world actions only after **deterministic
human approval**. Initially used internally by M Automations; designed to become multi-tenant SaaS
without schema rewrites.

## 3. Goals and non-goals (Phase-aware)

**Goals (product):**
1. G1 — Onboard a client in ≤ 15 minutes with a structured profile, brand, audience, competitors, locations, budget and KPIs.
2. G2 — Run an end-to-end research → strategy → execution workflow producing reviewable artefacts with a full audit trace.
3. G3 — Every side-effecting action is gated by the approval engine with budget caps enforced in services.
4. G4 — One shared semantic memory per client so agents stop re-discovering the same facts.
5. G5 — Weekly/monthly client reports assembled from verified data with explicit provenance.
6. G6 — Tenant isolation proven by tests (one tenant can never read another tenant's data).

**Non-goals (explicitly out of scope for now):**
- Building our own ad bidding algorithms; we plan and draft, platforms execute.
- Replacing analytics platforms; we ingest GA4 / Ads / Meta insights.
- Public self-serve signup/billing in Phase 0–5 (Phase 6 foundation only).
- Autonomous spend without a human in the loop — **permanently a non-goal**.

## 4. Users and roles

| Persona | Role key | Primary jobs |
|---|---|---|
| Agency owner / Principal | `owner` | Tenants, users, roles, integrations, budget ceilings, everything |
| Agency admin | `admin` | Clients, teams, workflows, approvals within delegated scope |
| Account / Client Success Manager | `account_manager` | Client workspaces, comms, approvals, reports |
| Strategist / Marketer | `strategist` | Strategy, SEO, ads, content work and agent task kickoff |
| Creative / Content | `creative` | Content, creatives, calendars, publishing drafts |
| Analyst | `analyst` | Analytics, optimisation, reports; read-mostly + insight runs |
| Client (portal, Phase 6) | `client` | Read-only dashboards, approve/reject scoped items, comment |
| Auditor | `auditor` | Read-only audit trail, no PII exports |

Roles are per-tenant and per-client scoping is layered on top (a user may be limited to a subset of clients).

## 5. Product surface (UI modules)

| Module | Route | Purpose |
|---|---|---|
| Agency dashboard | `/` | Portfolio health: clients, active runs, pending approvals, spend vs cap, provenance badges |
| Client workspaces | `/clients`, `/clients/[id]` | Onboarding, business profile, brand, audience, competitors, budget, KPIs, knowledge base |
| Agent control centre | `/agents` | Registry, capability matrix, system-prompt viewer, tool permissions, health |
| Runs & history | `/runs`, `/runs/[id]` | Workflow runs, node timeline, state diff, agent I/O, retries, interrupts |
| Campaigns | `/campaigns` | Meta + Google campaign plans, drafts, insights, budget monitoring |
| SEO | `/seo` | Keyword sets, technical audits, content gaps, local SEO, GSC monitoring |
| Content calendar | `/content/calendar` | Blogs, captions, reels scripts, carousels, approvals, publish state |
| Social | `/social` | Channels, scheduling, publishing status, engagement |
| CRO | `/cro` | Landing page audits, funnels, CTA/form recommendations |
| Approvals | `/approvals` | Central queue: approve / reject / request revision + audit history |
| Analytics | `/analytics` | KPIs (CPL, CPA, ROAS, CTR, CVR), lead tracking, attribution notes |
| Reports | `/reports` | Weekly/monthly report runs, summaries, recommendations, delivery log |
| Integrations | `/settings/integrations` | Connector status, credential vault, feature flags, test buttons |
| Users & permissions | `/settings/users` | Users, roles, client scopes, capability grants |
| Activity & notifications | `/activity`, `/notifications` | Audit trail, alerts, digests |

## 6. Functional requirements

### 6.1 Client management (FR-C)
- FR-C1 Onboarding form capturing business profile, brand guidelines (voice, palette, banned words), target audience segments, competitors, service locations, objectives, budget and KPIs.
- FR-C2 Per-client knowledge base (documents, brand notes, past reports) chunked + embedded into shared memory.
- FR-C3 Budget ceilings: `monthly_cap`, `daily_cap`, `per_campaign_cap`, `auto_raise_allowed` flag.
- FR-C4 Client-specific agent context assembly (profile + brand + audience + memory snippets) injected into every agent run.
- FR-C5 Strict tenant separation at storage, query and API layers.
- FR-C6 Archive/retain: retention policy per client with soft delete.

### 6.2 Orchestration (FR-O)
- FR-O1 Plan-and-delegate: planner emits a typed DAG of agent tasks with dependencies.
- FR-O2 Conditional routing based on state (e.g. no keyword data → run SEO research first).
- FR-O3 Shared workflow state, versioned per step, with state diff in the trace.
- FR-O4 Agent handoffs with explicit producer/consumer contract on every edge.
- FR-O5 Dependency management: a node runs only when all parents succeed or a fallback is defined.
- FR-O6 Human approval interrupts: run enters `awaiting_approval`, persists state, and **resumes** on decision.
- FR-O7 Retry with exponential backoff and per-node timeout; idempotency keys for tool calls.
- FR-O8 Loop prevention: hard step budget, node visit cap, tool-call budget, global wall-clock deadline, planner cycle rejection.
- FR-O9 Full execution history: every agent I/O, token/cost accounting, errors, retries, decisions.

### 6.3 Marketing operations (FR-M) — see `AGENT_WORKFLOWS.md`
- FR-M1 SEO: keyword research, competitor analysis, technical audit, content gaps, on-page recs, local SEO, GSC monitoring.
- FR-M2 Meta Ads: audience research, campaign planning, ad copy, creative briefs, campaign draft, insights, budget monitoring, optimisation.
- FR-M3 Google Ads: keyword research, negative keywords, campaign planning, ad copy, draft, conversion checks, insights, optimisation.
- FR-M4 Content: blogs, captions, reels scripts, carousels, content calendar, brand-voice checks, approval workflow.
- FR-M5 Social: channel connect, scheduling, publishing via supported APIs, comments/engagement monitoring.
- FR-M6 CRO: landing page audit, funnel mapping, CTA recs, form optimisation, prioritised experiment backlog.
- FR-M7 Analytics: verified ingestion, KPI computation, lead tracking, CPL/CPA/ROAS, documented attribution limits.
- FR-M8 Reporting: scheduled weekly/monthly reports, performance summary, recommendations, delivery log.

### 6.4 Approval engine (FR-A)
- FR-A1 `ApprovableAction` catalogue with per-action policy (`never_requires`, `requires_if_over_budget`, `always_requires`, `disabled`).
- FR-A2 Mandatory approval for: campaign launch, budget increase, public content publish, significant website change, targeting/bidding change beyond approved limits, client-facing comms when configured.
- FR-A3 Decisions: approve, reject, request revision (with notes) → resume or replan the run.
- FR-A4 Budget caps enforced in `GuardService` before any API call to a platform.
- FR-A5 Immutable audit history (append-only) with actor, reason, diff and timestamp.
- FR-A6 Delegation + expiry + escalation for pending approvals.

### 6.5 Integrations (FR-I)
- FR-I1 Modular connector port + adapters: Meta Marketing API, Google Ads, GA4, Search Console, Google Business Profile, WordPress REST, social publishing APIs, CRM.
- FR-I2 Mock adapters default; real adapters behind feature flags and credential presence checks.
- FR-I3 Per-tenant credential storage with envelope encryption (AES-256-GCM) and no secrets in logs.
- FR-I4 Connection test endpoint per connector that performs a read-only call and records the result.
- FR-I5 n8n outbound webhooks for external automations, signed payloads.

## 7. Key user journeys

### J1 — Onboard + first strategy (the Phase 1/2 proof)
Onboarding form → client created → knowledge base ingested → user clicks **Run strategy workflow**
→ planner builds DAG → Market Research → Strategist (draft) → **interrupt: approval required** →
admin approves → Strategist finalises + writes objectives/KPI targets → artefacts + report summary.

### J2 — Paid campaign from plan to launch
Strategist objectives → Meta Ads Agent audience + plan + copy + creative brief → campaign **draft**
(status `draft`) → `campaign.launch` proposal → GuardService checks cap → approval required →
human approves → real connector call (or mock) → status `pending_review`/`active` → insights sync →
Optimisation Agent proposes changes → approval if beyond limits.

### J3 — Content to publish
Content calendar → Content Agent drafts blog/caption/reel script → Creative Director review →
`content.publish` proposal → approval → WordPress/social connector publishes → provenance + URL recorded.

### J4 — Weekly reporting
Scheduler enqueues weekly job → Analytics Agent verifies data completeness → Reporting Agent renders
report → stored as artefact → client-facing delivery requires approval if configured → delivery logged.

## 8. Success metrics

| Metric | Target |
|---|---|
| Time to onboard a client | ≤ 15 min |
| Research→strategy workflow (mock LLM) | ≤ 30 s, 100% resumable after approval interrupt |
| Approval engine coverage | 100% of side-effecting capabilities gated (no bypass path) |
| Tenant isolation | 0 cross-tenant reads in the isolation test suite |
| Report assembly time | ≤ 2 min weekly per client |
| Agent runs with complete trace | 100% |

## 9. Acceptance criteria for Phase 0 (this phase)

- AC1 Environment audited with verified facts, contradictions documented and resolved as ADRs.
- AC2 PRD, architecture, DB design, agent specs, workflow specs, API contracts, security design, integration plan and roadmap delivered.
- AC3 Every design decision that contradicts the environment has an explicit ADR with a resolution and a test plan.
- AC4 Honest capability matrix: what is implemented vs designed-only is stated in the docs index and the docs portal.
- AC5 A reviewer can read the whole design from `docs/` without asking a question.

## 10. Open questions for review (need product decisions)

1. Client portal (read-only + approvals) — Phase 6 or Phase 4? **Recommendation: Phase 6.**
2. Should budget increases auto-escalate to `owner` when > 20% of monthly cap? **Recommendation: yes.**
3. Currency handling for multi-country budgets — single currency per tenant vs per client. **Recommendation: per-tenant base currency + per-client display currency.**
4. Retention default for agent I/O logs (contains prompts with client data). **Recommendation: 180 days hot, then archive; client data purge honouring contract.**
5. Do we allow n8n to trigger approval-requiring actions? **Recommendation: no — n8n may enqueue, never execute gated actions.**
