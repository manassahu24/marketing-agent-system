# Security Design — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Threat model: multi-tenant SaaS holding client business data,
> ad-platform credentials and brand IP. Highest-value assets: tenant data isolation, ad-platform
> credentials, spend control.

## 1. Security principles

1. **Tenant isolation is structural, not procedural.** Row scoping + RLS + a typed `ActorContext`.
2. **Least privilege everywhere.** Roles → capabilities → per-client scopes. Agents get tool
   allowlists, not "all tools".
3. **Enforcement in code, not in prompts.** GuardService is the single choke point for gated actions.
4. **No secrets in code, logs, prompts or URLs.**
5. **Everything sensitive is audited**, append-only.
6. **Fail closed.** Missing config → feature disabled, not permissive.
7. **Honesty about data provenance** to prevent fabricated results reaching clients.

## 2. Authentication

- **Sessions:** DB-backed opaque 256-bit random token; only its SHA-256 hash is stored.
  Cookie: `__Host-ma_session`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no domain wildcard.
- **Password hashing:** Argon2id (m=64 MB, t=3, p=1) via `@node-rs/argon2` / `argon2-cffi`.
- **Brute force:** per-IP+email counter, exponential lockout (5 fails → 15 min), audit `AUTH_FAILED`.
- **CSRF:** per-session secret, double-submit header `X-CSRF-Token` on all mutations.
- **MFA:** optional TOTP per user (Phase 6), secret stored envelope-encrypted.
- **Service-to-service:** `AGENT_SERVICE_TOKEN` constant-time compared; separate from user sessions;
  never used by browser code.
- **Session lifecycle:** 8 h idle / 12 h absolute for staff, 30 min for `client` role; revocation on
  role change, password change and logout; `sessions.token_hash` unique index.

## 3. Authorization (RBAC + scopes)

```
ActorContext = { tenantId, userId, membershipId, role, clientScopes, capabilities: Set<string>, requestId }
```
- **Capability checks** in the service layer: `client.read`, `client.write`, `client.archive`,
  `workflow.run`, `workflow.cancel`, `agent.configure`, `approval.decide`, `approval.configure`,
  `campaign.create`, `campaign.launch`, `campaign.budget_change`, `content.publish`,
  `social.publish`, `seo.site_change`, `report.generate`, `report.send`, `integration.manage`,
  `integration.read_status`, `user.manage`, `audit.read`, `tenant.configure`, `agent.view_prompts`.
- **Client scoping:** `tenant_memberships.client_scope = 'all' | 'subset'`; when `subset`, every
  client-scoped repository call must intersect with `client_scopes`.
- **Deny by default:** a capability absent from the seeded catalogue is a 403, never a pass-through.
- Capability matrix lives in `role_permissions` and is editable by `owner` (audited).

### Role → default capabilities
| Capability | owner | admin | account_manager | strategist | creative | analyst | client | auditor |
|---|---|---|---|---|---|---|---|---|
| client.read / write | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | own | ❌ |
| client.archive | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| workflow.run / cancel | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| agent.configure / view_prompts | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| approval.decide | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | own-scope | ❌ |
| approval.configure | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| campaign.create / launch | ✅✅ | ✅✅ | ✅/✅ | ✅/❌ | ❌ | ❌ | ❌ | ❌ |
| campaign.budget_change | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| content.publish / social.publish | ✅ | ✅ | ✅ | ❌ | ✅/✅ | ❌ | ❌ | ❌ |
| seo.site_change | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| report.generate / send | ✅✅ | ✅✅ | ✅✅ | ✅/❌ | ❌ | ✅/❌ | ❌ | ❌ |
| integration.manage | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| user.manage | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| audit.read | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

## 4. Tenant isolation (implementation + proof)

**Layer 1 — repository:** every Drizzle query includes `eq(table.tenantId, ctx.tenantId)`; the
repository base throws if a caller omits tenant context. No repository exposes an unscoped `all()`.

**Layer 2 — Postgres RLS:** `app_user` role, `FORCE ROW LEVEL SECURITY`, policies per tenant table
keyed to `current_setting('app.current_tenant_id')`. The pool sets the GUC per transaction
(`SET LOCAL app.current_tenant_id = $1`) via a helper `withTenant(ctx, fn)`.

**Layer 3 — API guard:** route handler middleware builds `ActorContext`, rejects cross-tenant IDs
in paths/bodies, logs `TENANT_VIOLATION`.

**Layer 4 — tests:** `tests/test_tenant_isolation.py` + `src/lib/__tests__/tenant-isolation.test.ts`
assert: user from tenant A cannot read/update/delete/list tenant B rows via API **and** via raw SQL as
`app_user`; UUID guessing across tenants returns 404 (not leak-by-404-difference timing); audit rows
are written for every denied attempt; files/knowledge chunks cannot be fetched cross-tenant.

## 5. Secrets management

| Secret type | Storage | Access |
|---|---|---|
| App config (env) | `.env` (never committed; `.env.example` documents keys) | server only |
| Connector credentials | `credentials` table, AES-256-GCM envelope, per-tenant data key wrapped by `CREDENTIALS_MASTER_KEY` (env/KMS) | `integration.manage` only, decrypted in-memory for the call duration |
| Session tokens | hash only | – |
| Service token | env | server only |
| OAuth refresh tokens | same vault; rotation on use where provider supports | – |

Rules:
- `CREDENTIALS_MASTER_KEY` is 32 bytes base64; **key versioning** allows rotation
  (`credentials.key_version`, re-encrypt job `retention.sweep`-like `crypto.rotate`).
- Decryption happens only inside `SecretVault.open(integrationId)`; the plaintext never crosses a
  service boundary, is never logged, and never enters an LLM prompt.
- Masking helper `maskSecret()` renders `sk-…4f2a` style previews only.
- Redaction middleware strips `authorization`, `cookie`, `token`, `secret`, `password`, `api_key`,
  `refresh_token`, `client_secret` from every log line (key + regex-based value scan).

## 6. Approval & budget enforcement (server-side, deterministic)

```
GuardService.evaluate(ctx, capability, payload) -> { decision: 'allow'|'require_approval'|'deny', approvalId?, reason? }
```
Checks, in order, all server-side:
1. `ctx.capabilities.has(capability)` → else `deny FORBIDDEN`.
2. Client scope contains `payload.client_id` → else `deny TENANT_VIOLATION` (audited).
3. Integration status for the target platform is `connected` or `mock` → else `deny INTEGRATION_NOT_CONFIGURED`.
4. Budget arithmetic: `current_month_spend + payload.budget_delta <= monthly_cap`, and
   `daily_cap`, `per_campaign_cap` respected → else `deny BUDGET_CAP_EXCEEDED` (audited).
5. Approval policy from the capability registry:
   - `disabled` → deny.
   - `never_requires` → allow.
   - `requires_if_over_budget` → allow if `budget_delta == 0` and `auto_raise_allowed == false`;
     otherwise require approval.
   - `always_requires` → require approval.
6. Create `approvals` row (+ `approval_audit`), set run `awaiting_approval`.
7. On decision, **re-run steps 1–4** before executing. A stale approval (expired / revoked role /
   changed cap) is refused and the run goes to `revision`.

Spend figures used by step 4 come from `campaign_metrics` + `analytics_snapshots` with provenance;
if spend data is unavailable, the guard refuses to allow a budget increase (`SPEND_DATA_MISSING`)
rather than guessing.

## 7. Input validation & injection control

- All external input validated with zod (BFF) / Pydantic (agent plane) at the boundary.
- SQL: parameterised Drizzle/SQLAlchemy only; no string-built SQL; identifiers whitelisted in order-by.
- Prompt injection: tool results and web content are wrapped in delimited, untrusted blocks; agents
  may not change tool allowlists, approval policies or budgets; policy strings come from the DB, never
  from model output; the executor re-parses all model JSON and ignores unrecognised keys.
- SSRF: `page.fetch`/`cro.inspect` resolve DNS and block private/link-local/metadata ranges
  (169.254.0.0/16, 10/8, 172.16/12, 192.168/16, ::1, fc00::/7), limit redirects (≤3), timeout 10 s,
  content-type allowlist, 2 MB body cap.
- XSS: all rendered markdown/HTML is escaped-then-formatted by the in-house renderer; no
  `dangerouslySetInnerHTML` on user or provider content; report payloads are rendered as text.
- File uploads: MIME sniffing, size cap (10 MB), `sha256` dedupe, stored outside webroot, served via
  authorized route.
- Webhook out: HMAC-SHA256 signature + timestamp to prevent replay; n8n may enqueue only, never
  execute gated actions.

## 8. Rate limiting & abuse control

- Per-tenant + per-identity token bucket: Redis when present, else a Postgres `rate_limit_buckets`
  table (Phase 1) or in-process LRU in single-node mode.
- Limits table in `API_CONTRACTS.md` §16; `429` with `Retry-After`.
- LLM spend governor: per-tenant daily token/cost ceiling; exceeded → `DEGRADED` with mock adapter
  and warning (never silent).

## 9. Audit trail

Append-only `audit_log` (trigger blocks UPDATE/DELETE). Records actor, action, entity, before/after,
IP, reason. Trigger-driven events: auth failures, role changes, capability policy changes, approval
decisions, credential create/rotate/delete, budget-cap rejections, tenant violations, connector
credential use, retention purges. Retention: hot 180 days, archived afterwards; purge honours
per-client `retention_policy`.

## 10. Data protection, retention & privacy

- PII minimisation: leads hold contact data only where needed; exports are capability-gated.
- Retention jobs (`retention.sweep`): purge expired knowledge chunks, agent I/O beyond hot window,
  expired sessions, stale connector logs; soft-delete then hard-delete after the retention window.
- Client data deletion: on `client.archive` → soft delete; after retention window → hard delete of
  knowledge base, memory, drafts, with audit record.
- Right-to-erasure export: JSON export per client (capability `client.export`).
- Encryption in transit (TLS) and at rest (disk/volume encryption in production; envelope encryption
  for credentials regardless).

## 11. Agent-specific security

| Risk | Control |
|---|---|
| Agent exceeds tool allowlist | executor rejects pre-call; `guard.rejected` event |
| Agent proposes spend over cap | GuardService denies; agent told to replan |
| Agent fabricates platform data | provenance required on metrics; connectors are the only source of `live` |
| Agent writes public content directly | impossible: publish is a capability, not a tool |
| Model output contains HTML/script | escaped at render; validated against schema |
| Memory poisoning across clients | memory writes are tenant+client scoped and carry `source_run_id`; retrieval filters by both |
| Prompt contains credentials | secrets are never placed in prompts; ContextService excludes credential fields |

## 12. Security testing plan

| Suite | Focus | Phase |
|---|---|---|
| `tests/test_tenant_isolation.py` | cross-tenant read/write/list | 1 |
| `src/**/__tests__/rbac.test.ts` | capability matrix, deny by default | 1 |
| `tests/test_approval_workflow.py` | gate → decide → resume; caps; expiry; stale refusal | 2 |
| `tests/test_guard_service.py` | budget arithmetic, policy branches, audit rows | 2 |
| `tests/test_secrets.py` | no plaintext at rest, no secrets in logs, rotation | 3 |
| `tests/test_ssrf_guard.py` | private-range fetch blocking | 3 |
| `tests/test_rate_limit.py` | 429 + Retry-After | 3 |
| `tests/e2e/*` | onboarding → workflow → approval → report | 4–5 |
| `npm run lint` + `npm audit` + `pip-audit` | dependency hygiene | every phase |

## 13. Hardening checklist for production (Phase 6)

TLS/HSTS, CSP (nonce-based), `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
secure cookies in production only, dependency scanning in CI, image scanning, non-root containers,
read-only filesystems, secrets from a managed store (not env files), log aggregation with redaction,
backups + restore drill, incident runbook, breach notification template, penetration test before
first external tenant.
