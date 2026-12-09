# Database Schema — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Engine: PostgreSQL 15 · ORM: Drizzle (`src/db/schema.ts` as source of truth)
> Conventions: `uuid` PKs (gen_random_uuid), `timestamptz` for all times, `snake_case`, every tenant
> table has `tenant_id uuid not null`, soft delete via `deleted_at`, provenance via `source_provenance`.

## 0. Design principles

1. **Tenant scoping everywhere** — no exceptions. RLS policy per table keyed to `app.current_tenant_id`.
2. **Normalized first** — no repeated business facts in JSONB; JSONB is reserved for agent payloads,
   draft documents, provider-native insight payloads and extensibility fields.
3. **Append-only history** — `audit_log`, `workflow_events`, `approval_audit`, `connector_calls`
   are insert-only (trigger rejects UPDATE/DELETE).
4. **Provenance on data** — `source_provenance text not null check (in ('live','mock','stale'))`.
5. **Idempotency** — unique keys on natural keys and on idempotency tokens.
6. **Money** — `numeric(14,2)` + ISO currency code; never floats.

## 1. Entity map

```
tenants ─┬─ tenant_memberships ── users ── sessions
         ├─ role_permissions
         ├─ integrations ── credentials ── connector_calls
         ├─ clients ─┬─ brand_guidelines, audience_segments, competitors, service_locations,
         │           │  objectives, client_budgets, kpi_targets, onboarding_submissions
         │           ├─ knowledge_documents ── knowledge_chunks (embedding)
         │           ├─ keywords, seo_audits ── seo_audit_findings, content_gaps,
         │           │  local_listings, search_console_rows
         │           ├─ ad_campaigns ─┬─ ad_variants, campaign_audiences, negative_keywords,
         │           │                └─ campaign_metrics
         │           ├─ content_items, social_channels ── social_posts ── social_interactions
         │           ├─ cro_audits ── cro_findings, cro_experiments
         │           ├─ analytics_snapshots, leads, reports
         │           └─ client_notes
         ├─ agents, workflows ── workflow_nodes ── workflow_node_deps
         ├─ workflow_runs ─┬─ agent_executions, workflow_events
         │                 └─ approvals ── approval_audit
         ├─ tasks, notifications, jobs, schedules
         └─ audit_log
```

## 2. Tenancy, identity, RBAC

### tenants
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| name | text not null | agency or customer agency name |
| slug | citext unique not null | URL-safe |
| plan | text not null default 'internal' | `internal \| saas_starter \| saas_pro` |
| base_currency | char(3) not null default 'USD' | money normalisation |
| settings | jsonb not null default '{}' | feature flags, locale, timezone |
| is_active | boolean not null default true | |
| created_at / updated_at / deleted_at | timestamptz | |

### users
| column | type | notes |
|---|---|---|
| id | uuid pk | global identity (a user may join several tenants later) |
| email | citext unique not null | |
| full_name | text not null | |
| password_hash | text not null | Argon2id (`PHC` string); null only for invited-pending users |
| status | text not null default 'invited' | `invited \| active \| suspended` |
| mfa_secret_enc | text | optional TOTP secret (envelope-encrypted) |
| last_login_at | timestamptz | |
| failed_login_count | int not null default 0 | lockout policy |
| created_at / updated_at | timestamptz | |

### tenant_memberships
`(id, tenant_id → tenants, user_id → users, role text not null in ('owner','admin','account_manager','strategist','creative','analyst','client','auditor'), client_scope text not null default 'all' check in ('all','subset'), is_active bool, invited_by uuid, invited_at, created_at, updated_at)`
**Unique:** `(tenant_id, user_id)`.

### client_scopes
`(id, tenant_membership_id, client_id)` — used only when `client_scope='subset'`. **Unique** pair.

### sessions
`(id uuid pk, tenant_id, user_id, token_hash text unique not null, ip inet, user_agent text, csrf_secret text, expires_at timestamptz not null, revoked_at timestamptz, created_at)`
**Index:** `(tenant_id, expires_at)`, `(user_id)`.

### role_permissions
`(id, tenant_id, role, capability text not null, allowed bool not null default true, unique(tenant_id, role, capability))`
Capability catalogue is seeded from code constants (single source of truth shared with the backend).

### audit_log *(append-only)*
`(id bigserial pk, tenant_id, actor_type text check in ('user','agent','system','connector'), actor_id uuid, actor_role text, action text not null, entity_type text, entity_id uuid, before jsonb, after jsonb, ip inet, reason text, created_at timestamptz not null default now())`
**Indexes:** `(tenant_id, created_at desc)`, `(entity_type, entity_id)`, `(action)`.
Special `action` values include `TENANT_VIOLATION`, `BUDGET_CAP_EXCEEDED`, `APPROVAL_DECIDED`, `CREDENTIAL_ROTATED`.

## 3. Clients & context

### clients
`(id, tenant_id, name, slug, industry, website_url, business_description, contact jsonb (name/email/phone), address jsonb, display_currency char(3), status text check in ('prospect','onboarding','active','paused','archived') default 'onboarding', primary_owner_membership_id, onboarded_at, retention_policy jsonb, created_at, updated_at, deleted_at)`
**Unique:** `(tenant_id, slug)`. **Indexes:** `(tenant_id, status)`, `(tenant_id, primary_owner_membership_id)`.

### onboarding_submissions
`(id, tenant_id, client_id, form_version text, answers jsonb not null, submitted_by, completed bool, created_at)` — keeps the raw form for audit while normalized tables hold the derived truth.

### brand_guidelines
`(id, tenant_id, client_id, version int not null, voice text, tone jsonb, banned_words text[], style_notes text, palette jsonb, do_dont jsonb, example_copy jsonb, is_current bool, created_by, created_at)`
**Index:** `(tenant_id, client_id, version desc)`, partial unique `(client_id, version)`.

### audience_segments
`(id, tenant_id, client_id, name, description, demographics jsonb, psychographics jsonb, pain_points text[], triggers text[], preferred_channels text[], created_at)`
**Index:** `(tenant_id, client_id)`.

### competitors
`(id, tenant_id, client_id, name, website_url, notes, strengths text[], weaknesses text[], estimated_share text, created_at)` **Index:** `(tenant_id, client_id)`.

### service_locations
`(id, tenant_id, client_id, label, country, region, city, postal_code, lat numeric(9,6), lng numeric(9,6), radius_km int, is_primary bool)` **Index:** `(tenant_id, client_id)`.

### objectives
`(id, tenant_id, client_id, title, description, priority int, horizon text check in ('now','quarter','year'), target_metric text, target_value numeric, created_at)`.

### client_budgets
`(id, tenant_id, client_id, channel text not null check in ('all','meta_ads','google_ads','seo','content','social','cro'), monthly_cap numeric(14,2) not null, daily_cap numeric(14,2), per_campaign_cap numeric(14,2), currency char(3), auto_raise_allowed bool not null default false, raise_threshold_pct numeric(5,2) default 20.00, effective_from date, effective_to date, created_at, updated_at)`
**Index:** `(tenant_id, client_id, channel, effective_from desc)`. Caps are **the** source for GuardService.

### kpi_targets
`(id, tenant_id, client_id, objective_id, metric text not null check in ('leads','cpl','cpa','roas','ctr','cvr','organic_sessions','conversions','aov','impressions'), period text not null check in ('monthly','quarterly'), target_value numeric(14,4), floor_value numeric(14,4), created_at)` **Unique:** `(client_id, metric, period)`.

### client_notes
`(id, tenant_id, client_id, author_membership_id, body text, visibility text check in ('internal','client'), created_at)`.

## 4. Knowledge base & memory

### knowledge_documents
`(id, tenant_id, client_id, title, source text check in ('upload','url','note','report'), mime_type, size_bytes, sha256 char(64), content_text, metadata jsonb, ingested_at, created_by, created_at, deleted_at)` **Unique:** `(tenant_id, client_id, sha256)` (dedupe).

### knowledge_chunks
`(id, tenant_id, client_id, document_id, chunk_index int, content text not null, token_count int, embedding jsonb /* real[] fallback */ , embedding_vector vector(768) /* only when pgvector present */, embedding_provider text, embedding_model text, embedding_status text check in ('pending','ready','failed') default 'pending', created_at)`
**Indexes:** `(tenant_id, client_id)`, `(document_id, chunk_index)`, GIN trigram on `content` (`gin_trgm_ops`), and when pgvector is present `ivfflat (embedding_vector vector_cosine_ops) WITH (lists = 100)` partial on `embedding_status='ready'`.
ADR-005: the two embedding columns are mutually exclusive at runtime; the driver is chosen by probe.

### agent_memory_entries
`(id, tenant_id, client_id, agent_key, scope text check in ('client','tenant','run'), kind text check in ('fact','decision','preference','insight'), content text, importance numeric(3,2), embedding jsonb, embedding_vector vector(768), source_run_id, source_node_key, expires_at, created_at)` **Index:** `(tenant_id, client_id, agent_key, created_at desc)`.

## 5. Agent registry & workflow definitions

### agents
`(id, tenant_id /* null = global template */, key citext not null, name, department text check in ('research','strategy','organic','paid_media','content','conversion','measurement','relationship'), responsibility text, system_prompt text not null, system_prompt_version int default 1, input_schema jsonb not null, output_schema jsonb not null, tools text[] not null default '{}', context_requirements text[] not null default '{}', model_policy jsonb not null, timeout_ms int not null default 60000, max_retries int not null default 2, is_enabled bool not null default true, created_at, updated_at)`
**Unique:** `(coalesce(tenant_id, '000…'), key)` expressed as a partial unique index on `key where tenant_id is null` plus `(tenant_id, key)`.

### workflows
`(id, tenant_id, key citext, name, description, version int not null, entry_node_key text not null, max_steps int not null default 24, max_replans int not null default 2, deadline_ms int not null default 300000, is_current bool, created_at, updated_at)` **Unique:** `(tenant_id, key, version)`.

### workflow_nodes
`(id, workflow_id, node_key text not null, type text not null check in ('agent','tool','approval_gate','router','join','input','output'), agent_key citext, name, config jsonb not null default '{}', retry_policy jsonb not null default '{}', timeout_ms int, visit_cap int not null default 2, on_failure text check in ('retry','skip','fail','fallback') default 'retry', fallback_node_key text, requires_approval jsonb /* capabilities gated here */)` **Unique:** `(workflow_id, node_key)`.

### workflow_node_deps
`(id, workflow_id, node_id, depends_on_node_id, kind text check in ('all','any') default 'all', artifact_key text)` **Unique:** `(node_id, depends_on_node_id)`.

## 6. Runs, executions, trace

### workflow_runs
`(id, tenant_id, client_id, workflow_id, workflow_key, workflow_version, status text check in ('queued','planning','running','awaiting_approval','succeeded','failed','partial','cancelled','expired') default 'queued', runtime text check in ('langgraph','node_kernel') not null, trigger text check in ('manual','schedule','api','webhook'), objective text, input jsonb, state jsonb not null default '{}', current_node_key text, step_count int default 0, replan_count int default 0, tool_call_count int default 0, deadline_at timestamptz, started_at, finished_at, last_error text, idempotency_key text, created_by, created_at, updated_at)`
**Unique:** `(tenant_id, idempotency_key)` where not null. **Indexes:** `(tenant_id, client_id, created_at desc)`, `(status)`, `(tenant_id, status, deadline_at)`.

### agent_executions
`(id, run_id, tenant_id, client_id, node_key, agent_key, attempt int, status text check in ('running','succeeded','failed','skipped','timeout','awaiting_approval'), input jsonb, output jsonb, input_hash char(64), provider text, model text, prompt_tokens int, completion_tokens int, cost_usd numeric(10,4), latency_ms int, error text, started_at, finished_at)`
**Unique:** `(run_id, node_key, attempt)` (idempotency). **Indexes:** `(run_id, started_at)`, `(tenant_id, agent_key, created_at desc)`.

### workflow_events *(append-only trace)*
`(id bigserial, tenant_id, run_id, node_key, agent_key, type text not null, payload jsonb, created_at timestamptz default now())`
`type` ∈ `run.started, node.entered, node.exit, llm.call, tool.call, artifact.written, approval.requested, approval.decided, state.patched, route.decided, retry.scheduled, run.finished, guard.rejected, budget.warning`.
**Indexes:** `(run_id, created_at)`, `(tenant_id, type, created_at desc)`.

### approvals
`(id, tenant_id, client_id, run_id, node_key, action_key text not null, title text, payload jsonb not null, budget_delta numeric(14,2), currency char(3), risk_level text check in ('low','medium','high','critical'), requested_by uuid, requested_by_role text, status text check in ('pending','approved','rejected','revision_requested','cancelled','expired') default 'pending', decision_notes text, decided_by uuid, decided_by_role text, decided_at, expires_at timestamptz, escalation_level int default 0, resumed_run_id uuid, created_at, updated_at)`
**Indexes:** `(tenant_id, status, created_at desc)`, `(client_id, status)`, `(run_id)`.

### approval_audit *(append-only)*
`(id bigserial, tenant_id, approval_id, action text check in ('created','viewed','approved','rejected','revision_requested','cancelled','expired','escalated'), actor_type, actor_id, notes text, created_at)`.

### tasks
`(id, tenant_id, client_id, run_id, agent_key, title, description, status text check in ('queued','in_progress','blocked','review','done','failed') default 'queued', priority int, assignee_membership_id, due_at, result jsonb, created_by, created_at, updated_at)` **Index:** `(tenant_id, status, due_at)`.

## 7. SEO

### keywords
`(id, tenant_id, client_id, term citext, match_type text check in ('exact','phrase','broad'), source text check in ('mock','gsc','ads','research_agent','manual'), avg_monthly_searches int, difficulty numeric(5,2), cpc numeric(10,4), intent text check in ('informational','commercial','transactional','navigational','local'), country char(2), language char(2), is_negative bool default false, notes, created_at)` **Unique:** `(tenant_id, client_id, term, country, language, source)`.

### seo_audits
`(id, tenant_id, client_id, url text, scope text check in ('page','site'), status_code int, title_tag text, meta_description text, h1_count int, word_count int, load_ms int, lcp_ms, cls numeric(5,3), inp_ms, robots_blocked bool, sitemap_found bool, issues jsonb, score numeric(5,2), provenance text, created_at)`.

### seo_audit_findings
`(id, tenant_id, audit_id, severity text check in ('critical','high','medium','low'), category text, title, detail, recommendation, effort text check in ('small','medium','large'), status text check in ('open','in_progress','resolved','wont_fix') default 'open', created_at)`.

### content_gaps
`(id, tenant_id, client_id, keyword_id, competitor_id, opportunity_note, priority int, status, created_at)`.

### local_listings
`(id, tenant_id, client_id, service_location_id, platform text check in ('google_business_profile','yelp','bing_places','facebook'), listing_url, name, phone, hours jsonb, categories text[], review_avg numeric(3,2), review_count int, last_synced_at, provenance, created_at)` **Unique:** `(tenant_id, client_id, platform, service_location_id)`.

### search_console_rows
`(id, tenant_id, client_id, date date, query text, page text, impressions int, clicks int, ctr numeric(6,4), avg_position numeric(6,2), provenance)` **Unique:** `(tenant_id, client_id, date, query, page)`.

## 8. Paid media

### ad_campaigns
`(id, tenant_id, client_id, platform text check in ('meta','google'), external_id text, name, objective text, status text check in ('draft','pending_review','active','paused','ended','rejected','archived') default 'draft', daily_budget numeric(14,2), monthly_budget numeric(14,2), spent numeric(14,2) default 0, currency char(3), targeting jsonb, schedule jsonb, draft_payload jsonb, provenance text, launch_approved_by uuid, launched_at, created_by, created_at, updated_at)`
**Index:** `(tenant_id, client_id, platform, status)`. `unique (tenant_id, platform, external_id)` where external_id not null.

### campaign_audiences
`(id, tenant_id, client_id, campaign_id, platform, name, definition jsonb, size_estimate int, rationale text, provenance, created_at)`.

### ad_variants
`(id, tenant_id, campaign_id, kind text check in ('headline','primary_text','description','cta','creative_brief','keyword_group','rsa_headline','rsa_description','sitelink'), position int, body text not null, status text check in ('draft','approved','rejected','live'), brand_voice_score numeric(4,2), notes, created_at)` **Index:** `(tenant_id, campaign_id, kind, position)`.

### negative_keywords
`(id, tenant_id, client_id, campaign_id, term citext, match_type text, reason, source text, created_at)` **Unique:** `(tenant_id, campaign_id, term, match_type)`.

### campaign_metrics
`(id, tenant_id, client_id, campaign_id, date date, impressions int, clicks int, spend numeric(14,2), conversions int, conversion_value numeric(14,2), leads int, raw jsonb, provenance, fetched_at)` **Unique:** `(tenant_id, campaign_id, date)`.

## 9. Content & social

### content_items
`(id, tenant_id, client_id, type text check in ('blog','caption','reel_script','carousel','email','landing_copy','ad_copy'), title, slug, brief text, body text, outline jsonb, keywords text[], channels text[], status text check in ('idea','drafting','in_review','approved','scheduled','published','rejected','archived') default 'idea', scheduled_at timestamptz, published_at, published_url text, publish_action_id uuid → approvals, author_membership_id, agent_run_id, brand_voice_score numeric(4,2), word_count int, created_at, updated_at)`
**Index:** `(tenant_id, client_id, status, scheduled_at)` (calendar query), `(tenant_id, type)`.

### social_channels
`(id, tenant_id, client_id, platform text check in ('facebook','instagram','linkedin','x','youtube','tiktok','gmb'), handle text, external_id text, status text check in ('connected','mock','disconnected','needs_attention'), credential_id, capabilities jsonb, last_synced_at, created_at)` **Unique:** `(tenant_id, client_id, platform)`.

### social_posts
`(id, tenant_id, client_id, channel_id, content_item_id, external_id, body text, media jsonb, status text check in ('draft','scheduled','publishing','published','failed','cancelled') default 'draft', scheduled_at, published_at, permalink text, error text, provenance, created_at, updated_at)` **Index:** `(tenant_id, status, scheduled_at)`.

### social_interactions
`(id, tenant_id, client_id, channel_id, post_id, platform, kind text check in ('comment','reply','message','reaction','mention'), author text, body text, sentiment numeric(3,2), requires_response bool, responded_at, external_ts timestamptz, provenance, created_at)`.

## 10. CRO

### cro_audits
`(id, tenant_id, client_id, url text, funnel_stage text check in ('awareness','consideration','conversion','retention'), score numeric(5,2), findings_summary jsonb, screenshot_url text, provenance, created_at)`.

### cro_findings
`(id, tenant_id, audit_id, element text check in ('hero','cta','form','navigation','trust','copy','speed','mobile','offer'), severity text, issue text, recommendation text, expected_impact text, evidence jsonb, status, created_at)`.

### cro_experiments
`(id, tenant_id, client_id, finding_id, hypothesis text, change_description, metric text, start_date date, end_date date, status text check in ('backlog','running','completed','archived'), result jsonb, winner text, created_at, updated_at)`.

## 11. Analytics, leads, reports

### analytics_snapshots
`(id, tenant_id, client_id, date date, platform text check in ('ga4','meta','google_ads','gsc','social','crm','manual'), metrics jsonb not null (typed keys: sessions, users, leads, conversions, spend, revenue, impressions, clicks, ctr, cvr, cpl, cpa, roas), provenance, completeness numeric(4,3), fetched_at)` **Unique:** `(tenant_id, client_id, date, platform)`.

### leads
`(id, tenant_id, client_id, external_id, name, email citext, phone, source text check in ('meta_ads','google_ads','organic','social','direct','referral','crm'), form_name, landing_url, utm jsonb, status text check in ('new','contacted','qualified','converted','lost','invalid') default 'new', value numeric(14,2), owner_membership_id, first_seen_at, last_event_at, created_at, updated_at)` **Index:** `(tenant_id, client_id, created_at desc)`, `(status)`.

### lead_events
`(id, tenant_id, lead_id, type text, payload jsonb, actor_type, actor_id, created_at)` — timeline for attribution notes.

### reports
`(id, tenant_id, client_id, type text check in ('weekly','monthly','custom'), period_start date, period_end date, title, summary text, highlights jsonb, recommendations jsonb, payload jsonb, contains_simulated_data bool not null default false, status text check in ('draft','pending_approval','approved','delivered','failed') default 'draft', delivered_to jsonb, delivered_at, delivery_channel text, run_id, created_by, created_at, updated_at)` **Unique:** `(tenant_id, client_id, type, period_start, period_end)`.

## 12. Integrations, credentials, queue, notifications

### integrations
`(id, tenant_id, connector_key text not null, status text check in ('not_configured','mock','connected','error','needs_attention','disabled') default 'not_configured', feature_flag text, is_enabled bool default false, credential_id, config jsonb (non-secret), capabilities jsonb, last_test_at, last_test_result jsonb, last_error, provenance, created_at, updated_at)` **Unique:** `(tenant_id, connector_key)`.

### credentials
`(id, tenant_id, integration_id, label, kind text check in ('oauth2','api_key','bearer','service_account','basic'), secret_ciphertext bytea not null, secret_iv bytea, secret_tag bytea, key_version int not null, expires_at, rotated_at, last_used_at, scopes text[], created_by, created_at)` — **plaintext never stored**; AES-256-GCM with a per-tenant data key wrapped by `CREDENTIALS_MASTER_KEY`.

### connector_calls *(append-only)*
`(id bigserial, tenant_id, integration_id, connector_key, operation, request_hash char(64), duration_ms int, status_code int, outcome text check in ('success','error','timeout','mock'), provenance, error_class text, redacted_request jsonb, created_at)` **Index:** `(tenant_id, connector_key, created_at desc)`.

### jobs (pg_queue)
`(id uuid pk default gen_random_uuid(), tenant_id, kind text not null, payload jsonb not null, status text check in ('queued','running','succeeded','failed','cancelled') default 'queued', priority int default 5, attempts int default 0, max_attempts int default 5, run_at timestamptz default now(), locked_by text, locked_at timestamptz, idempotency_key text, last_error text, created_at, updated_at)`
**Claim query:** `SELECT … WHERE status='queued' AND run_at<=now() ORDER BY priority, run_at FOR UPDATE SKIP LOCKED LIMIT n`.
**Index:** partial `(status, run_at) where status='queued'`.

### schedules
`(id, tenant_id, client_id, kind text check in ('report.weekly','report.monthly','connector.sync','workflow.run','retention.sweep'), cron text not null, timezone text, payload jsonb, is_active bool default true, last_run_at, next_run_at, created_at)` **Index:** `(is_active, next_run_at)`.

### notifications
`(id, tenant_id, recipient_membership_id, client_id, kind text, title, body, severity text check in ('info','warning','critical'), link text, read_at, created_at)` **Index:** `(recipient_membership_id, read_at, created_at desc)`.

### webhooks_out
`(id, tenant_id, url, secret_ref int → credentials, events text[], is_active bool, last_status int, created_at)` — n8n endpoints; signed with HMAC.

## 13. Row Level Security

```sql
-- per tenant table (example)
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients FORCE ROW LEVEL SECURITY;
CREATE POLICY clients_tenant_isolation ON clients
  USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

-- append-only enforcement
CREATE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only table'; END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
```

Application connects as role `app_user` (RLS enforced, no BYPASSRLS) and runs
`SET LOCAL app.current_tenant_id = '<uuid>'` at transaction start. Migrations run as `app_owner`.
The TypeScript repository layer also sets the parameter via the pooled connection, so both defence
layers (app guard + RLS) are active. `app_owner` is never used at request time.

## 14. Index & constraint summary

- Every tenant table: `index (tenant_id, <hot column>)`.
- Hot UI queries covered: pending approvals per tenant, runs per client newest-first, calendar
  month view, campaign metrics by date range, keywords by client, leads newest-first.
- Money columns `numeric`, no floats; booleans explicit; enums as `text + check` (easier to extend
  than native enums without migration churn — ADR-009).
- FKs are `on delete restrict` except: `knowledge_chunks.document_id → cascade`,
  `seo_audit_findings.audit_id → cascade`, `social_posts.content_item_id → set null`,
  `client_scopes.* → cascade`.

## 15. Migration plan

| Phase | Migrations |
|---|---|
| 1 | tenants, users, tenant_memberships, client_scopes, sessions, role_permissions, audit_log, clients, onboarding_submissions, brand_guidelines, audience_segments, competitors, service_locations, objectives, client_budgets, kpi_targets, client_notes, notifications |
| 2 | agents, workflows, workflow_nodes, workflow_node_deps, workflow_runs, agent_executions, workflow_events, approvals, approval_audit, tasks, knowledge_documents, knowledge_chunks, agent_memory_entries, jobs, schedules |
| 3 | keywords, seo_audits, seo_audit_findings, content_gaps, local_listings, search_console_rows, ad_campaigns, campaign_audiences, ad_variants, negative_keywords, campaign_metrics, integrations, credentials, connector_calls |
| 4 | content_items, social_channels, social_posts, social_interactions, cro_audits, cro_findings, cro_experiments, webhooks_out |
| 5 | analytics_snapshots, leads, lead_events, reports |
| 6 | retention/purge helpers, RLS hardening pass, partitioning decision for append-only tables |
