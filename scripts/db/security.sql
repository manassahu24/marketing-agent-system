-- M Automations AI Marketing OS — database security layer (migration set 1).
--
-- Applied after `npx drizzle-kit push`. Idempotent: safe to re-run.
-- Docs: docs/DATABASE_SCHEMA.md §13, docs/SECURITY.md §4, docs/DECISIONS.md ADR-002/010/014.
--
-- Two roles:
--   app_owner  — migrations/bootstrap only. NEVER used at request time.
--   app_user   — request-time role. RLS enforced (no BYPASSRLS). Tenant isolation guaranteed here.
--
-- The local sandbox connects as the database owner (a superuser, which bypasses RLS by design).
-- Tenant isolation for the running app is therefore enforced in the repository layer
-- (src/server/db/tenant.ts) AND proven for app_user by tests/tenancy/rls.test.ts.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ────────────────────────────── roles ──────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_owner') THEN
    CREATE ROLE app_owner NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_user, app_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_owner;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user, app_owner;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_user;

-- Global identity tables are readable for auth but not deletable at request time.
REVOKE DELETE ON users FROM app_user;
REVOKE DELETE ON tenants FROM app_user;

-- ────────────────────────────── enumeration CHECK constraints (ADR-009) ──────────────────────────────
DO $$
DECLARE
  constraint_sql text;
BEGIN
  FOREACH constraint_sql IN ARRAY ARRAY[
    'ALTER TABLE tenants ADD CONSTRAINT tenants_plan_ck CHECK (plan IN (''internal'',''saas_starter'',''saas_pro''))',
    'ALTER TABLE users ADD CONSTRAINT users_status_ck CHECK (status IN (''invited'',''active'',''suspended''))',
    'ALTER TABLE tenant_memberships ADD CONSTRAINT memberships_role_ck CHECK (role IN (''owner'',''admin'',''account_manager'',''strategist'',''creative'',''analyst'',''client'',''auditor''))',
    'ALTER TABLE tenant_memberships ADD CONSTRAINT memberships_scope_ck CHECK (client_scope IN (''all'',''subset''))',
    'ALTER TABLE audit_log ADD CONSTRAINT audit_actor_type_ck CHECK (actor_type IN (''user'',''agent'',''system'',''connector''))',
    'ALTER TABLE clients ADD CONSTRAINT clients_status_ck CHECK (status IN (''prospect'',''onboarding'',''active'',''paused'',''archived''))',
    'ALTER TABLE brand_guidelines ADD CONSTRAINT brand_guidelines_version_ck CHECK (version >= 1)',
    'ALTER TABLE objectives ADD CONSTRAINT objectives_horizon_ck CHECK (horizon IN (''now'',''quarter'',''year''))',
    'ALTER TABLE objectives ADD CONSTRAINT objectives_priority_ck CHECK (priority BETWEEN 1 AND 5)',
    'ALTER TABLE client_budgets ADD CONSTRAINT client_budgets_channel_ck CHECK (channel IN (''all'',''meta_ads'',''google_ads'',''seo'',''content'',''social'',''cro''))',
    'ALTER TABLE client_budgets ADD CONSTRAINT client_budgets_monthly_ck CHECK (monthly_cap >= 0 AND (daily_cap IS NULL OR daily_cap >= 0) AND (per_campaign_cap IS NULL OR per_campaign_cap >= 0))',
    'ALTER TABLE client_budgets ADD CONSTRAINT client_budgets_window_ck CHECK (effective_to IS NULL OR effective_to >= effective_from)',
    'ALTER TABLE kpi_targets ADD CONSTRAINT kpi_metric_ck CHECK (metric IN (''leads'',''cpl'',''cpa'',''roas'',''ctr'',''cvr'',''organic_sessions'',''conversions'',''aov'',''impressions''))',
    'ALTER TABLE kpi_targets ADD CONSTRAINT kpi_period_ck CHECK (period IN (''monthly'',''quarterly''))',
    'ALTER TABLE client_notes ADD CONSTRAINT client_notes_visibility_ck CHECK (visibility IN (''internal'',''client''))',
    'ALTER TABLE knowledge_documents ADD CONSTRAINT knowledge_source_ck CHECK (source IN (''upload'',''url'',''note'',''report''))',
    'ALTER TABLE notifications ADD CONSTRAINT notifications_severity_ck CHECK (severity IN (''info'',''warning'',''critical''))',
    'ALTER TABLE rate_limit_buckets ADD CONSTRAINT rate_limit_count_ck CHECK (count >= 0)'
  ]
  LOOP
    BEGIN
      EXECUTE constraint_sql;
    EXCEPTION WHEN duplicate_object OR undefined_table OR undefined_column THEN
      NULL; -- already applied or table not present in this migration set
    END;
  END LOOP;
END $$;

-- ────────────────────────────── row level security (ADR-002) ──────────────────────────────
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
$$;

DO $$
DECLARE
  t text;
  policy_select text;
  policy_write text;
BEGIN
  -- Every table that carries tenant_id gets an identical isolation policy.
  FOREACH t IN ARRAY ARRAY[
    'tenant_memberships','client_scopes','sessions','role_permissions',
    'clients','onboarding_submissions','brand_guidelines','audience_segments','competitors',
    'service_locations','objectives','client_budgets','kpi_targets','client_notes',
    'knowledge_documents','notifications'
  ]
  LOOP
    policy_select := format(
      'CREATE POLICY %I_tenant_isolation ON %I USING (tenant_id = app_current_tenant())',
      t, t);
    policy_write := format(
      'CREATE POLICY %I_tenant_write ON %I FOR ALL USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      t, t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    BEGIN
      EXECUTE policy_write;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END LOOP;

  -- audit_log: readable within the tenant (system rows may be tenant-null), insertable always,
  -- and UPDATE/DELETE are blocked by trigger below rather than by policy.
  EXECUTE 'ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE audit_log FORCE ROW LEVEL SECURITY';
  BEGIN
    EXECUTE 'CREATE POLICY audit_log_tenant_read ON audit_log FOR SELECT USING (tenant_id = app_current_tenant() OR tenant_id IS NULL)';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'CREATE POLICY audit_log_tenant_insert ON audit_log FOR INSERT WITH CHECK (true)';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  EXECUTE 'ALTER TABLE rate_limit_buckets ENABLE ROW LEVEL SECURITY';
  BEGIN
    EXECUTE 'CREATE POLICY rate_limit_buckets_any ON rate_limit_buckets USING (true) WITH CHECK (true)';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  -- users is a global identity table: readable only when a membership ties the user to the tenant.
  EXECUTE 'ALTER TABLE users ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE users FORCE ROW LEVEL SECURITY';
  BEGIN
    EXECUTE 'CREATE POLICY users_member_read ON users FOR SELECT USING (EXISTS (
      SELECT 1 FROM tenant_memberships m
      WHERE m.user_id = users.id AND m.tenant_id = app_current_tenant()))';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'CREATE POLICY users_member_update ON users FOR UPDATE USING (EXISTS (
      SELECT 1 FROM tenant_memberships m
      WHERE m.user_id = users.id AND m.tenant_id = app_current_tenant()))
      WITH CHECK (EXISTS (
      SELECT 1 FROM tenant_memberships m
      WHERE m.user_id = users.id AND m.tenant_id = app_current_tenant()))';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    EXECUTE 'CREATE POLICY users_invite_insert ON users FOR INSERT WITH CHECK (true)';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;

-- ────────────────────────────── append-only enforcement (ADR-010) ──────────────────────────────
CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_log']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I_no_mutation ON %I', t, t);
    EXECUTE format(
      'CREATE TRIGGER %I_no_mutation BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_mutation()',
      t, t);
  END LOOP;
END $$;

-- ────────────────────────────── request-time role login ──────────────────────────────
-- app_user is created NOLOGIN above and enabled here. The password is supplied by the caller with
-- `psql -v app_user_password=...` (see scripts/db/apply.sh). The fallback is a documented local-only
-- value: this role holds no secrets and can only ever see rows its tenant_id permits via RLS.
DO $$
DECLARE
  login_password text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user' AND rolcanlogin = false) THEN
    login_password := COALESCE(current_setting('ma.app_user_password', true), NULL);
    IF login_password IS NULL THEN
      login_password := 'app_user_local_dev';
      RAISE NOTICE 'app_user password not supplied via psql variable; using the documented local fallback';
    END IF;
    EXECUTE format('ALTER ROLE app_user LOGIN PASSWORD %L', login_password);
  END IF;
END $$;

-- ────────────────────────────── search support for the knowledge base (ADR-005) ──────────────────────────────
CREATE INDEX IF NOT EXISTS knowledge_documents_content_trgm_idx
  ON knowledge_documents USING gin (content_text gin_trgm_ops);
