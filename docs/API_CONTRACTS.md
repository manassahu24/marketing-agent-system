# API Contracts — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Two API surfaces: the **BFF** (Next.js route handlers, same-origin,
> session-cookie auth) and the **Agent Plane API** (FastAPI, service-to-service, shared-secret auth).
> Both are schema-validated. Errors use one envelope. Frontend and backend are kept in sync by
> generating zod schemas from these definitions (Phase 1) — no hand-written duplicate types.

## 0. Conventions

- Base path: `/api/v1` (versioned from day one; `/api/health` is the only unversioned route).
- Auth: `session` HttpOnly cookie (BFF) or `Authorization: Bearer <service-token>` (agent plane).
- Tenant resolution: from the session, **never** from a request body/query param.
- Envelope — success:
```json
{ "ok": true, "data": { }, "meta": { "requestId": "req_…", "page": 1, "pageSize": 25, "total": 0 } }
```
- Envelope — error:
```json
{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [],
  "requestId": "req_…" } }
```
- Error codes: `VALIDATION_ERROR` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 ·
  `NOT_FOUND` 404 · `CONFLICT` 409 · `RATE_LIMITED` 429 · `TENANT_VIOLATION` 403 (also audited) ·
  `BUDGET_CAP_EXCEEDED` 409 · `APPROVAL_REQUIRED` 202 (accepted, pending) ·
  `INTEGRATION_NOT_CONFIGURED` 409 · `DEGRADED` 200 with `meta.degraded=true` · `INTERNAL` 500.
- Pagination: `?page=&pageSize=` (max 100), sorting `?sort=field&dir=asc|desc`.
- Mutations require `X-CSRF-Token` matching the session CSRF secret.
- Every response includes provenance where data came from a connector: `meta.provenance`.

## 1. Health & system

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ ok, components: { db, agentPlane, queue, semanticMemory }, version }` — used by the platform healthcheck |

## 2. Auth & sessions (BFF)

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/v1/auth/login` | `{ email, password }` | `{ user, tenant, membership, capabilities[] }` + session cookie; 429 after 5 failures |
| POST | `/api/v1/auth/logout` | – | `{ ok: true }` |
| GET | `/api/v1/auth/me` | – | `{ user, tenant, membership, capabilities[], clientScopes[] }` |
| POST | `/api/v1/auth/invite` | `{ email, fullName, role, clientIds[] }` | owner/admin only |
| POST | `/api/v1/auth/accept-invite` | `{ token, password }` | sets password, activates membership |

## 3. Tenancy, users, roles

| Method | Path | Notes |
|---|---|---|
| GET/PATCH | `/api/v1/tenant` | name, settings, feature flags |
| GET/POST | `/api/v1/users` | list/create memberships; filter `role`, `status` |
| PATCH/DELETE | `/api/v1/users/{id}` | role, client scope, suspend |
| GET/PUT | `/api/v1/roles/{role}/capabilities` | capability matrix per role |

## 4. Clients

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/clients` | filters: `status`, `ownerId`, `q`; paginated |
| POST | `/api/v1/clients` | creates client + first brand guidelines version |
| GET/PATCH/DELETE | `/api/v1/clients/{id}` | soft delete requires `client.archive` |
| POST | `/api/v1/clients/{id}/onboarding` | `answers` (form version) → normalized writes |
| GET | `/api/v1/clients/{id}/onboarding/progress` | section completion |
| GET/POST | `/api/v1/clients/{id}/brand-guidelines` | new version on PUT |
| CRUD | `/api/v1/clients/{id}/audience-segments` | |
| CRUD | `/api/v1/clients/{id}/competitors` | |
| CRUD | `/api/v1/clients/{id}/locations` | |
| CRUD | `/api/v1/clients/{id}/objectives` | |
| GET/PUT | `/api/v1/clients/{id}/budgets` | caps per channel; writes audited |
| GET/PUT | `/api/v1/clients/{id}/kpi-targets` | |
| GET/POST | `/api/v1/clients/{id}/knowledge` | upload/url/note → ingestion job |

## 5. Agents, workflows, runs

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/agents` | registry: key, department, tools, schemas, enabled |
| GET | `/api/v1/agents/{key}` | full spec incl. system prompt (requires `agents.view_prompts`) |
| PATCH | `/api/v1/agents/{key}` | enable/disable, model policy, timeout, prompt version bump (audited) |
| GET | `/api/v1/workflows` | definitions + node graph |
| GET | `/api/v1/workflows/{key}/diagram` | nodes + edges for the UI graph view |
| POST | `/api/v1/workflows/{key}/runs` | `{ clientId, objective, input, idempotencyKey? }` → `{ runId }` |
| GET | `/api/v1/runs` | filters `status`, `clientId`, `runtime`, `workflowKey` |
| GET | `/api/v1/runs/{id}` | run + state + nodes + artefacts |
| GET | `/api/v1/runs/{id}/trace` | ordered `workflow_events` (paginated) |
| GET | `/api/v1/runs/{id}/executions/{nodeKey}` | agent input/output for a node attempt |
| POST | `/api/v1/runs/{id}/cancel` | audit-logged |
| POST | `/api/v1/runs/{id}/approve` | convenience resume for a single pending gate |
| GET | `/api/v1/executions` | cross-run agent execution history (filters: agent, client, status) |
| GET | `/api/v1/agents/{key}/health` | success rate, p50/p95 latency, token spend, failure classes |

## 6. Approval engine

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/approvals` | filters `status`, `clientId`, `riskLevel`, `actionKey` |
| GET | `/api/v1/approvals/{id}` | payload diff, budget impact, request context, audit history |
| POST | `/api/v1/approvals/{id}/decision` | `{ decision: 'approve'\|'reject'\|'revision', notes }` |
| POST | `/api/v1/approvals/{id}/cancel` | requester only, while pending |
| GET | `/api/v1/approvals/capabilities` | capability → policy matrix |
| PATCH | `/api/v1/approvals/capabilities/{key}` | change policy (owner only, audited) |

`approve` semantics: re-validates caps + role at decision time, marks approved, enqueues
`workflow.resume`, returns `{ runId, resumedNodeKey }`.

## 7. SEO

| Method | Path | Notes |
|---|---|---|
| POST | `/api/v1/clients/{id}/seo/keywords/research` | `{ seedTerms[], mode }` → run ref + keywords |
| GET | `/api/v1/clients/{id}/seo/keywords` | filters `intent`, `cluster`, `isNegative` |
| POST | `/api/v1/clients/{id}/seo/audit` | `{ url \| site }` |
| GET | `/api/v1/clients/{id}/seo/audits` | list + findings |
| PATCH | `/api/v1/seo/findings/{id}` | status transitions |
| GET | `/api/v1/clients/{id}/seo/gaps` | competitor content gaps |
| GET | `/api/v1/clients/{id}/seo/gsc` | Search Console rows (provenance-flagged) |
| GET | `/api/v1/clients/{id}/local-seo/listings` | GBP/listing snapshots |

## 8. Paid media

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/api/v1/clients/{id}/campaigns` | platform filter; POST creates draft (never launches) |
| GET/PATCH | `/api/v1/campaigns/{id}` | edit draft; changing budget/targeting may require approval |
| POST | `/api/v1/campaigns/{id}/launch` | creates approval; **202 APPROVAL_REQUIRED** unless auto-approved |
| POST | `/api/v1/campaigns/{id}/pause` | always allowed for owner/admin (audited) |
| GET | `/api/v1/campaigns/{id}/variants` | copy/creative/keyword variants |
| GET | `/api/v1/campaigns/{id}/metrics` | date range, provenance |
| GET | `/api/v1/clients/{id}/campaigns/insights` | aggregated insights + optimisation proposals |

## 9. Content & social

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/api/v1/clients/{id}/content` | type filter |
| GET/PATCH | `/api/v1/content/{id}` | body/status; status transitions validated |
| POST | `/api/v1/content/{id}/submit-review` | → creative_director review run |
| POST | `/api/v1/content/{id}/publish` | creates approval → publish via connector |
| GET | `/api/v1/clients/{id}/content/calendar?from=&to=` | month view payload |
| GET/POST | `/api/v1/clients/{id}/social/channels` | connect (mock/real) |
| GET/POST | `/api/v1/clients/{id}/social/posts` | schedule/publish |
| GET | `/api/v1/clients/{id}/social/interactions` | engagement inbox |
| POST | `/api/v1/social/interactions/{id}/reply` | may create approval |

## 10. CRO

| Method | Path | Notes |
|---|---|---|
| POST | `/api/v1/clients/{id}/cro/audits` | `{ urls[], funnelStage }` |
| GET | `/api/v1/clients/{id}/cro/audits` | list + findings |
| PATCH | `/api/v1/cro/findings/{id}` | status |
| GET/POST | `/api/v1/clients/{id}/cro/experiments` | backlog CRUD |

## 11. Analytics, leads, reports

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/clients/{id}/analytics/kpis?from=&to=&platform=` | provenance + completeness |
| GET | `/api/v1/clients/{id}/analytics/collection-checks` | verification results |
| GET | `/api/v1/clients/{id}/leads` | filters status/source; no cross-tenant search |
| PATCH | `/api/v1/leads/{id}` | status/value |
| GET/POST | `/api/v1/clients/{id}/reports` | type, period; POST enqueues generation |
| GET | `/api/v1/reports/{id}` | full payload + provenance summary |
| POST | `/api/v1/reports/{id}/send` | creates approval when required |

## 12. Integrations & settings

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/integrations` | connector status, capabilities, flags (**never** secrets) |
| POST | `/api/v1/integrations/{key}/credentials` | secret write-only; response `{ id, label, expiresAt }` |
| DELETE | `/api/v1/integrations/{key}/credentials` | revoke |
| POST | `/api/v1/integrations/{key}/test` | performs a read-only call, stores result |
| PATCH | `/api/v1/integrations/{key}` | enable/disable, config (non-secret) |
| GET | `/api/v1/integrations/{key}/calls` | connector call log (redacted) |

## 13. Notifications & activity

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/notifications` | filters `unread`, `severity` |
| POST | `/api/v1/notifications/{id}/read` | |
| GET | `/api/v1/activity` | audit trail, filters actor/action/entity (auditor role allowed) |

## 14. Agent Plane API (FastAPI, service-to-service)

Auth: `Authorization: Bearer $AGENT_SERVICE_TOKEN` + `X-Tenant-Id` header. All routes validate
Pydantic schemas mirrored from the JSON Schemas in `agents`.

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{ status, graph_count, llm_provider, degraded }` |
| GET | `/definitions/agents` | registry snapshot |
| GET | `/definitions/workflows/{key}` | node graph for this version |
| POST | `/runs` | `{ tenant_id, client_id, workflow_key, objective, input, deadline_ms? }` → `{ run_id }` |
| POST | `/runs/{id}/resume` | `{ approval_id, decision, notes }` |
| POST | `/runs/{id}/cancel` | |
| GET | `/runs/{id}` | state snapshot (read-only mirror of DB) |
| POST | `/tools/{tool_key}` | internal tool invocation with allowlist check |
| POST | `/llm/complete` | adapter dispatch; used for isolated agent tests |

**Sweeper contract:** the plane exposes `POST /internal/sweep` (token-authed) to expire stuck runs;
the queue/scheduler drives it.

## 15. Sync strategy (frontend ⇄ backend)

- `src/lib/api/` holds zod schemas + DTO types; components import types from there only.
- Route handlers validate with the same zod schemas they respond with → impossible to drift.
- FastAPI uses Pydantic models generated from the same JSON Schemas (checked by a contract test
  `tests/test_contract_schemas.py` that compares `$id`/`required`/`properties`).
- Breaking change rule: add optional fields first; bump `/api/v1` only for incompatible changes.

## 16. Rate limits (default, per tenant per minute)

| Scope | Limit |
|---|---|
| Auth login | 5 (per IP+email) |
| Workflow run start | 10 |
| Agent-plane tool calls | 120 |
| Connector test | 6 |
| Generic write | 120 |
| Generic read | 600 |
