# Environment Audit — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Owner: Principal Architect / DevOps · Last updated: Phase 0
> Purpose: record what the development environment actually supports, so no design decision
> assumes a capability that does not exist. Every claim below was verified by running a command
> against this sandbox, not assumed.

## 1. Verified environment facts

| # | Fact | Verification method | Consequence for design |
|---|------|---------------------|------------------------|
| 1 | Node v22.23.4, npm available | `node -v` | Next.js 16 App Router + TypeScript is fully supported. |
| 2 | Python **3.11.2** present, but PEP 668 *externally managed* | `python3 --version`, `pip install fastapi` → `error: externally-managed-environment` | Python deps must live in a virtualenv (`.venv`). No global `pip install`. |
| 3 | **PyPI is reachable** | `curl https://pypi.org/simple/fastapi/` → HTTP 200 | FastAPI / LangGraph installs are feasible in the sandbox when a venv is used. |
| 4 | PostgreSQL **15.19** at `127.0.0.1:5432`, db `app_db` | `psql ... select version()` | Postgres-only queue/locking primitives are available (`SELECT … FOR UPDATE SKIP LOCKED`, advisory locks). |
| 5 | **`pgvector` is NOT available** in this cluster | `pg_available_extensions` → only `uuid-ossp`, `citext`, `pg_trgm` | Semantic memory cannot use `CREATE EXTENSION vector` here. Needs a capability probe + fallback. |
| 6 | `pg_trgm`, `citext`, `uuid-ossp` ARE available | same probe | Trigram keyword search + case-insensitive emails are usable immediately. |
| 7 | **No Redis** (`redis-server`, `redis-cli` absent, ping fails) | `which redis-cli`, `redis-cli ping` | Celery cannot be run as designed here. A broker-free queue is required for local mode. |
| 8 | **No Docker daemon** | `docker --version` → command not found | `docker compose up` cannot be executed *in this sandbox*. Compose is authored but validated later. |
| 9 | Managed runtime builds and starts **Next.js only**, healthcheck = `GET /api/health` | platform contract | A long-lived uvicorn sidecar cannot be relied on in the preview. Next.js must degrade gracefully. |
| 10 | Machine: 4 vCPU, ~3.9 GB RAM | `nproc`, `free -m` | Resource-conscious defaults: small model limits, bounded concurrency, no heavyweight local LLM by default. |
| 11 | No LLM provider keys are configured | `process.env` inspection | Provider-independent adapter must ship with a **deterministic mock LLM** as default. |
| 12 | Template already provides Next.js + Drizzle + Tailwind + `/api/health` | repo inspection | Phase 1 builds on this; schema file is empty (`export {}`). |
| 13 | `DATABASE_URL` is the only env var present | `.env` inspection | Env contract must be documented and defaulted; no secrets hardcoded. |

## 2. Architectural contradictions found and their resolutions

### C1 — "PostgreSQL + pgvector" vs. a cluster without pgvector
**Contradiction:** the spec requires pgvector; the available Postgres cannot enable it.
**Resolution (ADR-005):** a *storage-agnostic semantic memory* interface with two adapters:
- `pgvector` — used when `select 1 from pg_extension where extname='vector'` succeeds (Docker/local-pro prod).
- `jsonb + real[]` — cosine similarity computed in SQL (`vector <->` replaced by an aggregate expression) or, for small corpora, in-process; used in this sandbox.
Embedding dimensionality is fixed at 768 by contract; the adapter is chosen **at boot by probe**, and the chosen driver is surfaced in the UI (Integration status: "semantic memory: jsonb fallback (pgvector not installed)").

### C2 — "Redis + Celery" vs. no Redis
**Contradiction:** Celery needs a broker; none exists here.
**Resolution (ADR-006):** a `JobQueue` port with two adapters behind one interface:
- `celery_redis` — production/Docker Compose topology (Celery workers + beat).
- `pg_queue` — broker-free local mode using `job_queue` table + `FOR UPDATE SKIP LOCKED` + advisory locks + `attempts`/`max_attempts`/`not_before` for retries/backoff.
Both expose the same enqueue/claim/complete/fail API, so task handlers are written once.

### C3 — "Docker Compose for local development" vs. no Docker daemon
**Contradiction:** `docker-compose.yml` cannot be validated in this environment.
**Resolution (ADR-007):** compose files are authored as the *canonical* local topology for developer machines, but the system is explicitly runnable **without Docker** ("bare-metal mode"): Postgres on localhost, optional venv-based uvicorn, optional Redis. `make doctor` / `scripts/doctor.mjs` reports which mode is live. Honesty rule: compose is marked **untested in this sandbox** until a Docker host is available.

### C4 — "Python + FastAPI backend" vs. a Next.js-only managed runtime
**Contradiction:** the preview runtime healthchecks Next.js only; uvicorn cannot be guaranteed alive.
**Resolution (ADR-001, the most important decision in this document):** the **agent plane is Python/LangGraph, and the workflow definition is the shared contract.**
- Workflow DAGs, agent specs, tool permissions, approval gates and retry policies are **data** (seeded into `agent_registry`, `workflow_definitions`, `workflow_nodes`), versioned and tenant-agnostic.
- Two interchangeable executors read the same definitions and persist into the same tables:
  1. `LangGraphExecutor` (FastAPI, Python) — the production plane with real LLM adapters.
  2. `NodeKernelExecutor` (TypeScript, Next.js server runtime) — the always-available local/preview plane with the deterministic mock LLM adapter.
- The BFF proxies to FastAPI when `AGENT_API_URL` is reachable; otherwise it executes locally and sets `runtime: "node-kernel"` in the run trace. **No fabricated API responses are ever returned**; mock adapters label their output `source: "mock"`.
- A contract test suite asserts the Node kernel reproduces the LangGraph reference traces for every workflow, so the two executors cannot drift silently.

This keeps the required Python/LangGraph stack as the real engine while guaranteeing that the reviewer can run a working research→strategy→SEO workflow today, with zero paid services.

### C5 — Multi-tenant SaaS vs. single-agency internal tool
**Contradiction:** day-one data model must be multi-tenant, but day-one usage is one agency.
**Resolution (ADR-002):** every business row carries `tenant_id`; `tenants` is created at boot with the internal agency as tenant #1 (`plan: internal`). No row is ever written without a tenant scope. RLS policies exist from the first migration, so SaaS conversion is a licensing/billing change, not a schema migration.

### C6 — Human approval "enforced in backend services, not only prompts"
**Contradiction:** agents plan actions; enforcement must be deterministic.
**Resolution (ADR-003):** every *side-effecting capability* is a `capability` row with an `approval_policy` (`never_requires`, `requires_if_over_budget`, `always_requires`, `disabled`). Agents can only **propose** an `ActionProposal`. A `GuardService` (server-side, called by executors and by the public API) is the single choke point that converts a proposal into an executed action, and it re-checks role, budget cap, tenant scope and approval state at execution time — never trusting the agent's claim.

### C7 — "Never fabricate API responses" vs. demoing rich dashboards without credentials
**Resolution (ADR-004):** three-tier data provenance, mandatory on every integration record and every metric row: `live` | `mock` | `stale`. Dashboards render a provenance badge; anything `mock` cannot be filtered into a client-facing report without an explicit "contains simulated data" flag in the report record.

## 3. Capability matrix (what runs where)

| Capability | Docker Compose (dev machine) | This sandbox (managed runtime) | Production (target) |
|---|---|---|---|
| Next.js UI + BFF | ✅ | ✅ | ✅ |
| FastAPI + LangGraph agent plane | ✅ port 8000 | ⚠️ optional sidecar, not guaranteed | ✅ |
| Node kernel executor fallback | ✅ | ✅ default | ✅ (failover) |
| Postgres 15 | ✅ container | ✅ localhost | ✅ managed |
| pgvector | ✅ container (`pgvector/pgvector:pg15`) | ❌ → jsonb fallback | ✅ |
| Redis + Celery worker/beat | ✅ | ❌ → pg_queue | ✅ |
| n8n | ✅ container | ❌ optional via env | optional |
| LLM providers | ✅ via env keys | mock adapter default | ✅ via env keys |

## 4. Risks introduced by the environment

1. **Executor drift** — two executors can diverge. *Mitigation:* definitions as data + golden-trace contract tests (Phase 2).
2. **jsonb semantic search performance** — acceptable for ≤ ~20k chunks per tenant; a `pg_trgm` prefilter + tenant-scoped limits keep it cheap. *Mitigation:* hard chunk caps and tenant-scoped indexes; re-probe pgvector in production.
3. **pg_queue polling latency** — 1s poll vs. sub-second Redis. Acceptable for marketing workflows; beat-like scheduler uses the same table.
4. **Preview cold start** — no sidecar. *Mitigation:* `/api/health` reports component status; UI shows an honest "Agent plane: node-kernel (LangGraph plane offline)" banner.
5. **Resource ceiling (3.9 GB)** — no heavy local LLMs by default; `LOCAL_LLM_BASE_URL` is supported (Ollama/llama.cpp) but disabled unless configured.

## 5. Commands used for this audit

```bash
node -v && python3 --version && docker --version            # runtimes
psql "$DATABASE_URL" -c "select name from pg_available_extensions where name like '%vector%' or name in ('pg_trgm','citext','uuid-ossp');"
which redis-cli && redis-cli ping                            # broker check
curl -sS -o /dev/null -w "%{http_code}" https://pypi.org/simple/fastapi/
nproc && free -m                                             # resource ceiling
```
