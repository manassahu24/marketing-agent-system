# Testing Strategy — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Principle: every claim in the UI is backed by a test, and every
> test is reproducible from a single command with no paid services.

## 1. Test pyramid

| Layer | Where | Tooling | Runs in CI |
|---|---|---|---|
| Static | repo | `tsc --noEmit`, `eslint`, `mypy` (agent plane), `ruff` | every commit |
| Unit (TS) | `src/**/*.test.ts` | `vitest` | every commit |
| Unit (Python) | `agent/tests/unit` | `pytest` | every commit |
| API/BFF | `src/app/api/**/__tests__` | `vitest` + supertest-style fetch | every commit |
| Agent plane API | `agent/tests/api` | `pytest` + `httpx` | every commit |
| Workflow | `tests/workflows` | pytest + vitest against fixtures | every commit |
| Approval | `tests/approvals` | pytest | every commit |
| Tenant isolation | `tests/tenancy` | pytest + raw SQL as `app_user` | every commit |
| Integration (connectors) | `tests/connectors` | recorded responses (VCR-style) + optional live smoke behind flag | every commit (recorded) |
| E2E | `tests/e2e` | Playwright (Chromium) | nightly + pre-release |
| Contract | `tests/contract` | schema comparison Drizzle ↔ SQLAlchemy ↔ zod ↔ Pydantic | every commit |
| Security | `tests/security` | ssrf, rate limit, secrets-in-logs, header checks | nightly |

## 2. Reproducible commands

```bash
# --- environment sanity (no Docker needed) ---
npm run lint && npx tsc --noEmit
bash scripts/doctor.mjs        # reports DB, pgvector, redis, agent plane, LLM provider

# --- TypeScript / Next.js ---
npx vitest run                 # unit + api + contract (TS side)
npx playwright test            # e2e (Phase 4+)

# --- Python agent plane ---
python3 -m venv .venv && .venv/bin/pip install -r agent/requirements-dev.txt
.venv/bin/pytest agent/tests -q          # unit + api + workflow + approvals
.venv/bin/pytest agent/tests/tenancy -q  # tenant isolation
.venv/bin/mypy agent/app

# --- end-to-end local stack (developer machine with Docker) ---
docker compose up -d postgres redis agent worker beat web n8n
docker compose exec web npm run test:e2e

# --- all green in one shot ---
make verify   # lint + typecheck + vitest + pytest + build
```

## 3. Fixtures (deterministic, versioned)

| Fixture | Used by | Contents |
|---|---|---|
| `fixtures/tenants.json` | tenancy | 2 tenants, 3 users each, memberships, client scopes |
| `fixtures/clients.json` | most suites | 3 clients with brand, audience, competitors, locations, budgets, KPIs |
| `fixtures/knowledge.json` | memory/SEO | documents + pre-computed 768-d embeddings (seeded, not random) |
| `fixtures/serp.json` | research/SEO | SERP pages, competitors, ranking positions |
| `fixtures/gsc_queries.json` | SEO/GSC | 90 days of query/page rows |
| `fixtures/meta_campaign.json` | Meta Ads | audiences, campaign, insights incl. an over-budget case |
| `fixtures/google_ads_keywords.json` | Google Ads | keyword ideas, negatives, RSA drafts, conversion configs (pass/fail) |
| `fixtures/ga4_metrics.json` | analytics | daily metrics with a deliberately incomplete day |
| `fixtures/wordpress_post.json` | content publish | REST response shapes |
| `fixtures/crm_leads.json` | CRM | lead payloads incl. duplicates |
| `fixtures/llm_mock_library.json` | LLM mock | prompt-hash → deterministic output per agent |
| `fixtures/approvals.json` | approvals | proposals across all capabilities, incl. cap-exceeding |

Rules: fixtures contain **no real client data** and no secrets; IDs are deterministic UUIDs so
assertions are stable; embeddings are small real vectors (not random noise) so similarity tests are
meaningful.

## 4. Key test cases by area

**Tenancy (Phase 1)** — user A(t1) cannot GET/PUT/DELETE/list t2 clients; `app_user` SQL with
`app.current_tenant_id='t1'` returns 0 rows for t2 tables; violation attempts write `audit_log`;
404 (not 500) is returned for foreign IDs; knowledge chunk retrieval never crosses tenants.

**RBAC (Phase 1)** — every capability in the matrix is exercised: allowed role succeeds, denied role
returns 403; unknown capability → 403; client-scope `subset` blocks other clients; `owner` is the only
role able to change approval policy or read credentials.

**Auth (Phase 1)** — login/logout/me; 5 failed logins → 429 + lockout; CSRF missing → 403; expired
session → 401; role change revokes sessions; password hash format verified (Argon2id).

**Orchestrator (Phase 2)** — W1 happy path produces expected artefacts; dependency ordering respected;
node failure triggers retry then fallback; `deadline_at` expiry; `max_steps` trip; planner cycle
rejection; `visit_cap` prevents re-entry; idempotency key prevents duplicate runs; state patches are
recorded as events; resume after interrupt reproduces state exactly.

**Approval engine (Phase 2)** — gated action creates an approval and pauses the run; approve resumes;
reject ends branch `partial`; revision re-runs producer once with notes; second revision stops;
expired approval refuses resume; cap change between request and decision refuses execution;
budget-cap-exceeding proposal denied with `BUDGET_CAP_EXCEEDED` audit.

**Agents (Phase 2–5)** — per agent: output validates against `output_schema`; tools outside allowlist
rejected; no fabricated metrics (missing data → `needs_input`/warning); provenance present; mock
determinism (same input hash twice → identical output).

**Connectors (Phase 3+)** — mock adapter returns provenance `mock`; missing credentials →
`not_configured`; 401 → `needs_attention`; 429 → backoff respected; schema drift raises typed error;
`test()` stores `last_test_result`; `connector_calls` rows are redacted.

**Security (Phases 1–6)** — SSRF guard blocks private ranges/redirects; rate limits return 429 with
`Retry-After`; secrets never appear in logs (grep-based assertion over captured log stream);
markdown renderer escapes `<script>`; append-only tables reject UPDATE/DELETE; RLS blocks even a
buggy query; cookie flags correct in production mode.

**E2E (Phase 4+)** — onboard client → run strategy → approve → artefact in workspace → schedule
content → approve publish → weekly report generated with provenance legend.

## 5. Coverage gates

| Suite | Gate |
|---|---|
| TS unit | ≥ 80% lines on `src/lib`, `src/db`, `src/server` |
| Python unit | ≥ 85% on `agent/app/services` and `agent/app/agents` |
| Guard/approval | 100% branch coverage (policy matrix) |
| Tenancy | must include at least one test per tenant-scoped table |

## 6. CI pipeline sketch

```
install → lint → typecheck → unit(ts) → unit(py) → api → workflow → approval → tenancy →
connectors(recorded) → contract → build → e2e(nightly) → security(nightly)
```
Secrets in CI: only `DATABASE_URL` to an ephemeral Postgres service container; no provider keys;
`LLM_PROVIDER=mock`, `INTEGRATIONS_MODE=mock`, `AGENT_PLANE_MODE=node_kernel`.
