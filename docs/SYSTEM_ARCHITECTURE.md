# System Architecture — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Supersedes: nothing · Read with `docs/ENVIRONMENT_AUDIT.md`,
> `docs/DECISIONS.md` (ADR-001…ADR-010) and `docs/SECURITY.md`.

## 1. High-level topology

```
                        ┌───────────────────────────────────────────────┐
                        │                EXPERIENCE PLANE               │
                        │  Next.js 16 (App Router, RSC) + Tailwind v4   │
                        │  • SaaS UI (light-first, responsive)          │
                        │  • BFF: /api/** route handlers                │
                        │    - auth/session, RBAC, tenant guard         │
                        │    - proxies agent plane, fails over          │
                        └───────────────┬───────────────────────────────┘
                                        │ HTTP (typed DTOs, zod-validated)
                    ┌───────────────────┴───────────────────┐
                    │            ORCHESTRATION PLANE        │
                    │  FastAPI (Python 3.11) + LangGraph    │
                    │  • Planner / Router / Supervisor      │
                    │  • Agent registry + 14 agents         │
                    │  • Tool adapters, retry/timeout       │
                    │  • Approval interrupts (interrupt())  │
                    └───────────────────┬───────────────────┘
                                        │  shared Postgres, single source of truth
        ┌───────────────────────────────┼───────────────────────────────┐
        ▼                               ▼                               ▼
┌────────────────────┐        ┌────────────────────┐          ┌────────────────────┐
│   DATA PLANE       │        │   QUEUE PLANE      │          │  INTEGRATION PLANE │
│ PostgreSQL 15      │        │ Redis + Celery     │          │ Connector port +   │
│ (+ pgvector when   │        │ (worker + beat)    │          │ adapters: Meta,    │
│  available)        │        │ ── OR (local) ──   │          │ Google Ads, GA4,   │
│ 41 tables, RLS     │        │ pg_queue on        │          │ GSC, GBP, WP,      │
│ audit trail        │        │ Postgres SKIP      │          │ social, CRM, n8n   │
└────────────────────┘        │ LOCKED             │          │ mock adapters      │
                              └────────────────────┘          └────────────────────┘
```

### The one rule that makes two runtimes safe
**Workflow definitions are data, not code.** Agents, nodes, edges, retry/timeout policies, tool
permissions and approval gates live in `agents`, `workflows`, `workflow_nodes`, `workflow_node_deps`.
Two executors read the same rows and write the same tables:

| Executor | Language | When used | LLM adapter |
|---|---|---|---|
| `LangGraphExecutor` | Python (FastAPI) | Preferred, when `AGENT_API_URL` is healthy | Gemini / OpenAI / Anthropic / local / mock |
| `NodeKernelExecutor` | TypeScript (Next.js server runtime) | Local, preview, or agent-plane failover | mock / local / provider via env |

Both persist to `workflow_runs`, `agent_executions`, `workflow_events`, `approvals`.
Golden-trace contract tests keep them behaviourally identical (Phase 2).

## 2. Layering rules (enforced by lint/review)

```
UI (RSC + client components)
        │ fetch same-origin /api/**
BFF route handlers  ── zod in/out, session check, tenant guard, RBAC, rate limit
        │
service layer (pure TS functions, no HTTP types)
        │
repository layer (Drizzle, always tenant-scoped)
        │
Postgres (RLS + constraints + indexes)
```

- Route handlers never touch Drizzle directly.
- Services never read cookies/headers; the context object is passed in (`ActorContext`).
- Repositories receive `tenantId` as a parameter and append it to every `where`.
- No cross-plane imports: UI never imports from the agent plane, and vice versa.

## 3. Orchestration design (LangGraph-shaped, runtime-agnostic)

### 3.1 Graph shape
```
[ingest_context] → [planner] → conditional edge → [agent nodes …]
                                   │
                     (any node may propose a gated action)
                                   ▼
                          [approval_gate] ──approve──▶ [resume node]
                                   │
                                reject/revision
                                   ▼
                        [replan / terminate] (bounded replans ≤ 2)
```

### 3.2 Shared state (`WorkflowState`)
Typed record persisted as JSONB on `workflow_runs.state`:
`tenant_id`, `client_id`, `objective`, `inputs`, `artifacts` (keyed by node), `memory_refs`,
`proposals[]`, `approvals{}`, `budget{spend, caps}`, `warnings[]`, `errors[]`,
`step_count`, `visited_nodes{}`, `deadline_at`, `runtime`, `version`.

### 3.3 Determinism and safety
| Concern | Mechanism |
|---|---|
| Infinite loops | `max_steps` (default 24), per-node `visit_cap` (default 2), tool-call budget (default 40), planner output cycle check, global `deadline_at` |
| Agent replan loops | ≤ 2 replans per run; the second replan must narrow scope |
| Tool misuse | Tool allowlist per agent, enforced by the executor (not by prompt) |
| Duplicated work | Artifact cache keyed `client_id + node_key + input_hash` |
| Partial failure | Node-level retry (exp backoff, jitter), idempotency key = `run_id + node_key + attempt` |
| Stuck runs | `deadline_at` sweep job → `failed:timeout`, plus a human "cancel run" action |
| Lost interrupts | Approval rows are persisted; resume reads state from DB, never from process memory |

### 3.4 Approval interrupt (resume-safe)
1. Agent emits `ActionProposal` (typed, includes `estimated_budget_delta`).
2. Executor calls `GuardService.evaluate()` → returns `APPROVED` (within policy) or `REQUIRED`.
3. If `REQUIRED`: state is written, `approvals` row created, run status `awaiting_approval`, LangGraph `interrupt()` / node-kernel early-return.
4. A human decides in `/approvals` → `approve` / `reject` / `request_revision` (+ notes).
5. Resume: executor reloads state, injects the decision, continues at the stored checkpoint node. Revision requests re-enter the producing agent once.

## 4. Agent architecture

Each agent is a registry row plus a Python class and a TypeScript kernel function:

```
AgentSpec {
  key, name, department, responsibility,
  system_prompt (versioned),
  input_schema (JSON Schema, zod-generated), output_schema,
  tools: ["web.search", "serp.inspect", "ads.insights", …],
  context_requirements: ["client.profile", "client.brand", "memory.recent"],
  model_policy: { provider, temperature, max_tokens, fallback },
  policies: { timeout_ms, max_retries, requires_approval_for: [capability…] }
}
```

| Department | Agents |
|---|---|
| Research | Market Research |
| Strategy | Marketing Strategist |
| Organic | SEO, Local SEO |
| Paid media | Meta Ads, Google Ads |
| Content | Content, Creative Director, Social Media Manager |
| Conversion | CRO |
| Measurement | Analytics, Optimization, Reporting |
| Relationship | Client Success |

Full contracts: `docs/AGENT_SPECIFICATIONS.md`. Workflow wiring: `docs/AGENT_WORKFLOWS.md`.

## 5. LLM abstraction (provider-independent)

```
LLMPort.complete(LLMRequest) -> LLMResponse
LLMRequest{ tenant_id, agent_key, messages, json_schema?, temperature, max_tokens, metadata }
LLMResponse{ text, parsed?, usage{input,output}, cost_usd, provider, model, latency_ms, degraded? }
```

Adapters: `gemini`, `openai`, `anthropic`, `local` (OpenAI-compatible, e.g. Ollama), `mock` (default).
Selection order: explicit `LLM_PROVIDER` → per-agent `model_policy` → `mock`.
The mock adapter is **deterministic**: same input hash → same output, seeded by a fixture library, so
tests are reproducible and the product is demoable with zero spend. Every response carries
`provider` and, for mocks, `source: "mock"`; UI renders provenance badges.

Structured output: providers are asked for JSON; the executor validates against the agent's
`output_schema`. On validation failure → one repair attempt → then `retry`/`degrade` per policy.
No raw provider payload is ever trusted as "live data".

## 6. Data plane

- Postgres 15, Drizzle ORM (TypeScript) + SQLAlchemy Core (Python) reading the same schema; **Drizzle is the migration source of truth**, Python uses read-only typed views of the same tables (ADR-008).
- `pgvector` when available; else `jsonb` embeddings + `pg_trgm` prefilter (ADR-005).
- Row Level Security on every tenant table, app roles `app_user` (RLS enforced) and `app_owner` (migrations only).
- Append-only `audit_log` with trigger-based insert-only enforcement.
- Full DDL: `docs/DATABASE_SCHEMA.md`.

## 7. Queue plane

`JobQueue` port: `enqueue(kind, payload, opts)`, `claim(worker_id)`, `complete`, `fail(attemptable)`, `schedule(kind, cron)`.
Adapters: `celery_redis` (prod) and `pg_queue` (local). Job kinds: `workflow.run`, `workflow.resume`,
`connector.sync`, `report.generate`, `schedule.tick`, `retention.sweep`, `integration.test`.

## 8. Integration plane

`Connector` port with capability metadata:
```
ConnectorPort { key, capabilities[], requires_credentials[], test(), fetch(...), write(...), provenance() }
```
- `Mock*` adapters ship for every connector; `Real*` adapters land only behind a feature flag **and** a passed connection test.
- `connector_calls` logs every call: connector, operation, request hash, duration, status, provenance — **never** the credential or raw body containing PII (hash + redacted summary).
- Secrets live in `credentials` (AES-256-GCM envelope, per-tenant data key wrapped by `CREDENTIALS_MASTER_KEY`), never in env, never in logs, never in the agent prompt.

## 9. Observability and operations

- Structured JSON logs: `ts, level, tenant_id, run_id, node_key, agent_key, msg, err_type` — with a redaction filter for `authorization`, `token`, `secret`, `password`, `bearer`.
- Trace view = `workflow_events` timeline in `/runs/[id]`.
- `/api/health` reports `{ ok, components: { db, agentPlane, queue, semanticMemory } }`.
- Metrics (Phase 5): run duration, node failure rate, token spend per client per agent, approval latency, connector error rate, queue depth.

## 10. Failure modes and designed responses

| Failure | Response |
|---|---|
| LLM provider down / invalid key | Retry 1× → degrade to `mock` with `degraded: true` marker + warning in state; run never silently fakes "live" |
| Connector unauthorised | Mark integration `needs_attention`, skip dependent nodes with warning, surface in `/settings/integrations` |
| Agent output schema invalid | Repair attempt → node failure → retry per policy → run `partial` |
| Approval never given | `expires_at` + escalation notification; run stays resumable for 30 days, then archived |
| Budget cap breach attempted | `GuardService` rejects with `BUDGET_CAP_EXCEEDED`, audit logged, agent told to replan within cap |
| Cross-tenant access attempt | Repository guard + RLS → empty result + `audit_log` `TENANT_VIOLATION` event |
| Duplicate webhook/enqueue | Idempotency key unique index → no-op |
