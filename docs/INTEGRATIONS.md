# Integrations — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · Rule of the house: **a connector is either `mock`, or `live` after a
> passing read-only connection test. Nothing in between, nothing fabricated.**

## 1. Connector contract

```ts
interface ConnectorPort {
  key: string;                                  // e.g. "meta_ads"
  capabilities: Capability[];                   // what it can do
  requiresCredentials: CredentialKind[];        // what must be vaulted
  status(): Promise<{ status: IntegrationStatus; provenance: Provenance; detail?: string }>;
  test(): Promise<TestResult>;                  // read-only call, stores last_test_result
  // typed operations, each returning { data, provenance, raw? }
}
```
Every adapter returns `provenance: 'live' | 'mock'` and writes a `connector_calls` row
(operation, request hash, duration, status, outcome, redacted request). A real adapter that fails
auth/network sets the integration to `needs_attention` and returns a typed error — the orchestrator
downgrades dependent nodes with warnings instead of inventing data.

## 2. Connector inventory

| Connector key | Used by agents | Capabilities | Credentials required | Status today |
|---|---|---|---|---|
| `meta_ads` | Meta Ads, Analytics, Optimization | audiences, campaign plan, draft, insights, budget read | OAuth2: `META_APP_ID`, `META_APP_SECRET`, `META_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID` | **mock implemented in design; real adapter Phase 3** |
| `google_ads` | Google Ads, Analytics, Optimization | keyword ideas, negatives, draft, insights, conversion check | OAuth2 + developer token: `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REFRESH_TOKEN`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID` | **mock; real Phase 3** |
| `ga4` | Analytics, Optimization, CRO | sessions, users, conversions, events, landing pages | Service account JSON: `GA4_PROPERTY_ID` + key file | **mock; real Phase 5** |
| `search_console` | SEO, Analytics | queries, pages, CTR, position | Service account: `GSC_SITE_URL` + key file | **mock; real Phase 3** |
| `google_business_profile` | Local SEO | listing fields, reviews (where supported) | OAuth2/service account | **mock; capability-limited, real Phase 4 (API availability to be verified)** |
| `wordpress` | Content, CRO | publish post/page, update meta, fetch forms | Application password: `WP_BASE_URL`, `WP_USER`, `WP_APP_PASSWORD` | **mock; real Phase 4** |
| `social_publish` | Social Media Manager | schedule, publish, comments (per-platform) | per-platform OAuth2 | **mock; real per platform Phase 4 — publish scope availability varies by platform and will be tested before enabling** |
| `crm` | Client Success, Analytics | lead push, status sync | API key/bearer (`CRM_BASE_URL`, `CRM_API_KEY`) | **mock; real Phase 5** |
| `email_delivery` | Reporting, Client Success | send report/communication | SMTP or provider key | **mock; real Phase 5** |
| `n8n` | any (outbound) | trigger external workflows, receive events | `N8N_BASE_URL`, `N8N_WEBHOOK_SECRET` | **optional; outbound webhooks Phase 5** |
| `search_provider` | Market Research, SEO | external search results | `SEARCH_PROVIDER_API_KEY` | **mock; real optional Phase 3** |

## 3. Mock adapters — what they do and do not do

**Do:** deterministic fixtures derived from client context (so a demo looks plausible), explicit
`provenance: 'mock'` on every row, realistic error shapes (401/429/500 paths are exercisable),
latency simulation for timeout tests, fixture-driven edge cases (e.g. a campaign over budget).

**Do not:** pretend to be live, mutate external state, or claim deliverability (a mock publish
creates a `social_posts` row with `status='published'`, `provenance='mock'`, `permalink=null` and the
UI labels it "simulated publish").

Fixtures live in `fixtures/` and are versioned so tests are reproducible:
`fixtures/meta_campaign.json`, `fixtures/google_ads_keywords.json`, `fixtures/ga4_metrics.json`,
`fixtures/gsc_queries.json`, `fixtures/serp.json`, `fixtures/wordpress_post.json`, `fixtures/crm_leads.json`.

## 4. Real adapter delivery process (per connector)

1. **Spec check** — confirm the current API version, auth flow, scopes and rate limits from vendor docs (recorded here with a date).
2. **Read-only first** — implement `test()` + one read operation; no writes.
3. **Sandbox account** — validate against a test account/sandbox property, never a client asset.
4. **Contract test** — recorded-response (VCR-style) tests + live smoke test behind a flag.
5. **Enablement** — integration stays `mock` until: credentials present in the vault, `test()` passes, feature flag on, tenant explicitly enabled.
6. **Writes last** — publish/launch operations go live only after the approval gate is exercised end-to-end in sandbox.

Vendor API references will be re-read at implementation time; no adapter is written from memory of a
changelog. Each real adapter PR must update this file with the verified version and date.

## 5. Credential storage & rotation

- Vault: `credentials` table, AES-256-GCM, per-tenant data key wrapped by `CREDENTIALS_MASTER_KEY`.
- Write-only API: secrets accepted, never returned (masked preview only).
- Rotation: `POST /api/v1/integrations/{key}/credentials` replaces in place; `key_version` bumped; old ciphertext retained for 24 h for rollback, then purged by `retention.sweep`.
- Expiry: OAuth tokens carry `expires_at`; refresh handled by the adapter; failure → `needs_attention` + notification.
- Never in env per tenant — env holds only the app-level master key and provider app credentials for *our own* internal tenant.

## 6. Feature flags

| Flag | Default | Meaning |
|---|---|---|
| `INTEGRATIONS_MODE` | `mock` | `mock` \| `live` \| `hybrid` (per-connector decision) |
| `ENABLE_META_ADS_LIVE` | `false` | gate for the real Meta adapter |
| `ENABLE_GOOGLE_ADS_LIVE` | `false` | |
| `ENABLE_GA4_LIVE` | `false` | |
| `ENABLE_GSC_LIVE` | `false` | |
| `ENABLE_GBP_LIVE` | `false` | |
| `ENABLE_WORDPRESS_LIVE` | `false` | |
| `ENABLE_SOCIAL_PUBLISH_LIVE` | `false` | |
| `ENABLE_CRM_LIVE` | `false` | |
| `ENABLE_N8N_OUTBOUND` | `false` | |
| `LLM_PROVIDER` | `mock` | `mock` \| `gemini` \| `openai` \| `anthropic` \| `local` |
| `AGENT_PLANE_MODE` | `node_kernel` | `node_kernel` \| `langgraph` \| `auto` |

`hybrid` mode is the honest default in production: some connectors live, others mock — the UI shows
per-connector status so nobody mistakes simulated numbers for measured ones.

## 7. Failure & degradation policy

| Situation | Behaviour |
|---|---|
| Credentials missing | connector `not_configured`; dependent agent nodes skipped with warning |
| 401/403 from provider | `needs_attention` + notification; no retry storm (max 1 retry) |
| 429 from provider | respect `Retry-After`, backoff, mark rate-limited |
| 5xx / timeout | 3 retries with jitter → node `partial` + warning |
| Schema drift from provider | adapter raises typed error; `connector_calls.error_class='SCHEMA_DRIFT'`; data not stored |
| Provider unreachable at report time | report marks `data_quality.gaps` and `completeness` < 1.0; still deliverable with honest caveat |

## 8. Rate limits and cost control

- Per-connector token buckets (Meta: ~200 calls/hour/account default; Google Ads: per-customer daily ops cap; GA4: tokens/day).
- `connector_calls` enforces a per-tenant per-hour cap; exceeding → queue with `run_at` delay.
- All real calls are batched where the API allows (metrics date ranges, keyword ideas).

## 9. Honest status reporting

`/settings/integrations` renders for each connector: status badge, last test timestamp + result,
capabilities enabled, credential label + expiry, and a one-line "what this means for your data"
explainer. `/api/v1/integrations` never returns credential material. Reports embed a provenance
legend so a client can always tell measured from simulated data.
