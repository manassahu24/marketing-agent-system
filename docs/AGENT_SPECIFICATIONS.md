# Agent Specifications — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · 14 agents · Registry-backed (`agents` table) · Prompts are versioned data, never hardcoded in the executor.

## 0. Shared contract (applies to every agent)

### 0.1 Agent runtime envelope
```
AgentInput  { tenant_id, client_id, run_id, node_key, attempt,
              objective, artifacts, client_context, memory_refs, tools, constraints }
AgentOutput { status: ok | partial | needs_input | failed,
              artifacts: Record<artifact_key, Artifact>,
              memory_writes: MemoryWrite[],
              proposals: ActionProposal[],       // empty unless a gated action is suggested
              route_hints: { next?: node_key, rationale: string },
              warnings: string[], metrics: { prompt_tokens, completion_tokens, cost_usd } }
```
Rules that apply to **all** agents:

1. **Typed I/O.** Every agent has `input_schema` and `output_schema` (JSON Schema, mirrored by zod in
   the BFF and Pydantic in the agent plane). An output that fails validation is not an artefact.
2. **Tool allowlist.** `tools` is enforced by the executor. A tool call outside the list is rejected
   *before* it runs and logged as `guard.rejected`.
3. **No side effects.** Agents produce `ActionProposal`s; execution happens only through `GuardService`
   + approval. The only side effects an agent may make directly are *writes to its own tables*
   (artifacts, memory, drafts) which are non-public and reversible.
4. **Provenance honesty.** Any figure an agent reports must carry the provenance of its source.
   Agents must never invent metrics. If data is missing, `status: needs_input` with `warnings`.
5. **Client context injection.** `client_context` is assembled by `ContextService` from
   profile/brand/audience/locations/budget/KPIs and the top-k relevant memory chunks — never the raw
   knowledge base dump (token discipline).
6. **Error handling.** On tool failure: degrade, note the missing source, and either `partial` or
   `needs_input`. Never silently continue with fabricated values. Retries follow `retry_policy`.
7. **Budget & token discipline.** Agents declare `max_tokens`; long outputs are chunked. The
   orchestrator enforces a per-run token ceiling and a per-run cost ceiling.
8. **Determinism in tests.** With `LLM_PROVIDER=mock`, output is a pure function of
   `hash(input) + fixture` — reproducible and asserted by golden traces.

### 0.2 Tool catalogue (registry-managed)
| Tool key | Provides | Real source (flagged) |
|---|---|---|
| `kb.search` | client knowledge base retrieval (semantic + trigram) | internal |
| `memory.read` / `memory.write` | shared client memory | internal |
| `web.search` | external SERP-ish research | mock → real via `SEARCH_PROVIDER` |
| `page.fetch` | raw page fetch + extraction | real (HTTP), rate-limited |
| `serp.inspect` | ranking + competitor SERP features | mock → real |
| `gsc.stats` | Search Console rows | mock → real |
| `ga4.report` | GA4 metrics | mock → real |
| `meta.insights` / `meta.draft` | Meta campaign data / draft payload | mock → real |
| `google_ads.insights` / `google_ads.draft` | Google Ads data / draft payload | mock → real |
| `wp.publish` | WordPress REST publish | mock → real |
| `social.publish` | channel publishing | mock → real |
| `crm.push` | CRM lead sync | mock → real |
| `cro.inspect` | page structure/form/CTA extraction | real (fetch) |
| `notify.user` | notification creation | internal |

### 0.3 Status semantics
`ok` (validated artefacts, no blockers) · `partial` (some artefacts, some sources degraded) ·
`needs_input` (blocked on human/client data — surfaced as a task) · `failed` (error, orchestrator
applies retry policy).

---

## 1. Market Research Agent
- **Department:** research · **Key:** `market_research` · **Tools:** `web.search`, `page.fetch`, `kb.search`, `serp.inspect`, `memory.write`
- **Responsibility:** build the factual baseline for a client: market context, competitor set, audience truth, demand signals and positioning whitespace.

**System prompt (v1, excerpt — full text seeded in `agents.system_prompt`):**
> You are the Market Research Agent for a digital marketing agency. Work only from tool outputs and
> the client knowledge base. For every claim, cite the source and its provenance (`live`/`mock`).
> Never invent market sizes, competitor names or statistics. If evidence is missing, say so in
> `warnings` and set `status: partial`. Separate *facts*, *inferences* and *hypotheses* explicitly.

**Input schema:** `{ objective, industry, website_url, service_locations[], audience_hints[], competitor_hints[], research_questions[] }`
**Output schema:**
```
{ market_summary, demand_signals: [{topic, evidence, provenance}],
  competitor_set: [{name, url, positioning, strengths[], weaknesses[], evidence}],
  audience_insights: [{segment, needs, objections, channels, evidence}],
  whitespace: [{angle, rationale, confidence: low|med|high}],
  citations: [{claim_id, source_url, retrieved_at, provenance}] }
```
**Error handling:** fetch failures → skip competitor with warning; zero results → `needs_input`.
**Tests:** fixture SERP → 3 competitors extracted, no invented names; citation list non-empty; output validates.

## 2. Marketing Strategist Agent
- **Dept:** strategy · **Key:** `marketing_strategist` · **Tools:** `kb.search`, `memory.read/write`
- **Responsibility:** convert research + client objectives into a measurable channel strategy: positioning, offer hierarchy, channel mix, budget allocation, KPI ladder, sequencing.

**System prompt (v1, excerpt):**
> You are the Marketing Strategist Agent. Produce strategy grounded strictly in the supplied
> research artefacts and client objectives. Every channel allocation must sum to the monthly budget
> and respect `client_budgets`. Every KPI must map to an existing `kpi_targets` metric key. State
> trade-offs. Do not recommend spend above caps; if the objective is unreachable within budget,
> raise a warning instead of exceeding it.

**Input:** `{ objective, budget_caps, kpi_targets, research_artifacts, audience_segments, historical_performance? }`
**Output:** `{ positioning_statement, offer_ladder[], channel_mix: [{channel, allocation_pct, monthly_budget, rationale, expected_kpis[]}], kpi_ladder: [{metric, target, period}], phased_plan: [{phase, weeks, activities[], dependencies[]}], risks[], assumptions[] }`
**Invariants (executor-checked):** `sum(channel_mix.allocation_pct) == 100`; each `monthly_budget <= channel cap`; `kpi_ladder[].metric ∈ metric enum`.
**Tests:** allocations sum to 100; budget-cap invariant enforced; invalid metric key → validation failure + repair.

## 3. SEO Agent
- **Dept:** organic · **Key:** `seo` · **Tools:** `serp.inspect`, `gsc.stats`, `page.fetch`, `kb.search`, `memory.write`
- **Responsibility:** keyword research, competitor gap, technical audit, on-page recommendations.

**Input:** `{ mode: 'keywords'|'audit'|'onpage'|'gap'|'monitor', url?, seed_terms[], competitor_urls[], gsc_window_days }`
**Output:** `{ keywords: [{term, intent, est_volume, difficulty, cpc, provenance}], clusters[], audit_findings[], onpage_recs: [{url, title, meta, h1, schema_type, internal_links[]}], gaps: [{term, competitor, opportunity}] }`
**Rules:** volumes are estimates with `provenance`; never present an estimate as measured. Technical findings must cite the measured field (status code, LCP ms…).
**Tests:** audit fixture page (missing meta, 2 H1s, no sitemap) yields exactly the expected findings; `provenance` non-null on every keyword.

## 4. Local SEO Agent
- **Dept:** organic · **Key:** `local_seo` · **Tools:** `page.fetch`, `kb.search`, `memory.write`, `gsc.stats`
- **Responsibility:** local pack visibility: NAP consistency, GBP fields, location pages, review velocity, citations, service-area coverage.

**Input:** `{ service_locations[], listing_snapshots[], review_data?, target_services[] }`
**Output:** `{ nap_inconsistencies[], gbp_recommendations[], location_page_briefs: [{location, url_slug, title, services[], schema_type:'LocalBusiness', unique_content_angles[]}], citation_backlog[], review_requests_plan }`
**Invariants:** one brief per `service_location`; NAP comparison must use provided snapshots only.
**Tests:** mismatched phone across two snapshots → one inconsistency row each; briefs count == locations count.

## 5. Meta Ads Agent
- **Dept:** paid_media · **Key:** `meta_ads` · **Tools:** `meta.insights`, `meta.draft`, `kb.search`, `memory.read`
- **Responsibility:** audience research, campaign planning, ad copy, creative briefs, insights, budget monitoring, optimisation proposals.

**Input:** `{ mode: 'audience'|'plan'|'copy'|'creative'|'insights'|'optimize', objective, monthly_budget, audience_segments[], historical_metrics[], constraints }`
**Output:** `{ audiences: [{name, definition(jsonb), size_estimate, rationale, provenance}], campaign_plan: [{objective, optimization_goal, daily_budget, schedule}], ad_copy: [{primary_text, headline, description, cta}], creative_briefs: [{format:'reel|image|carousel', hook, body, cta, aspect_ratio}], proposals[] }`
**Gated capabilities emitted:** `meta_ads.launch_campaign`, `meta_ads.increase_budget`, `meta_ads.change_targeting`.
**Hard rules:** `daily_budget * days_in_month <= monthly_cap`; a `launch` proposal always carries `budget_delta`; creative claims must be supportable by client brand/product facts (`kb.search`).
**Tests:** budget-cap invariant; copy length limits (primary ≤ 125 chars headline ≤ 40) enforced by schema; proposal requires approval flag true.

## 6. Google Ads Agent
- **Dept:** paid_media · **Key:** `google_ads` · **Tools:** `google_ads.insights`, `google_ads.draft`, `serp.inspect`, `kb.search`
- **Responsibility:** keyword research, negatives, campaign planning, RSA copy, conversion tracking checks, insights, optimisation.

**Input:** `{ mode: 'keywords'|'negatives'|'plan'|'copy'|'conversion_check'|'insights'|'optimize', objective, monthly_budget, seed_terms[], existing_keywords[], conversion_config? }`
**Output:** `{ keywords: [{term, match_type, est_cpc, intent}], negatives: [{term, match_type, reason}], campaign_plan: [{type:'search|pmax|performance', daily_budget, locations, ad_groups: [{name, keywords[], rsa: {headlines[≤15], descriptions[≤4]}}]}], conversion_checks: [{check, status:'pass|fail|unknown', detail}], proposals[] }`
**Gated capabilities:** `google_ads.launch_campaign`, `google_ads.increase_budget`, `google_ads.change_bidding`.
**Tests:** RSA count limits enforced; negative-keyword collision check (no duplicate of a positive exact term); conversion check `unknown` when config absent (never "pass").

## 7. Content Agent
- **Dept:** content · **Key:** `content` · **Tools:** `kb.search`, `memory.read`, `page.fetch`
- **Responsibility:** blogs, captions, reel scripts, carousels, calendar, brand-voice compliance.

**Input:** `{ mode: 'blog'|'caption'|'reel_script'|'carousel'|'calendar', topic?, calendar_window_days, brand_guidelines, keywords[], seo_recs?, word_count_target? }`
**Output:** `{ items: [{type, title, outline?, body?, scenes?: [{shot, narration, on_screen_text, seconds}], slides?: [{headline, body, image_brief}], keywords[], cta, brand_voice_score, checklist: {banned_words_clean, word_count_ok, cta_present}}] }`
**Rules:** banned words from `brand_guidelines` are checked mechanically by the executor; a hit forces `status: partial` and removes the item from `approved` eligibility.
**Tests:** banned word in fixture output → flagged; reel scene timings sum ≤ 60s; calendar items unique per slot.

## 8. Creative Director Agent
- **Dept:** content · **Key:** `creative_director` · **Tools:** `kb.search`, `memory.read`
- **Responsibility:** review and improve creative: hooks, offer clarity, visual direction, accessibility, consistency with brand; returns pass/revise verdicts.

**Input:** `{ items[], brand_guidelines, campaign_objective, placement }`
**Output:** `{ reviews: [{item_ref, verdict:'approve'|'revise'|'reject', score, issues[], revision_notes[], art_direction: {palette, composition, typography, assets_needed[]}}] }`
**Tests:** verdict enum respected; `revise` always carries `revision_notes`; score normalised 0–10.

## 9. Social Media Manager Agent
- **Dept:** content · **Key:** `social_media_manager` · **Tools:** `social.publish` (proposal only), `kb.search`, `memory.read`, `notify.user`
- **Responsibility:** channel plan, posting cadence, scheduling, engagement triage, response drafting.

**Input:** `{ mode:'calendar'|'schedule'|'engagement', channels[], content_items[], interactions[], cadence_targets }`
**Output:** `{ channel_plans: [{platform, cadence_per_week, best_times[], format_mix}], schedule: [{channel_id, content_item_id, scheduled_at, notes}], engagement_triage: [{interaction_id, priority, requires_response, suggested_reply, escalation?}] }`
**Gated capability:** `social.publish_post` (always requires approval unless channel policy is `mock` and tenant flag `auto_publish_non_public=false`).
**Tests:** no two posts on the same channel within min-gap; `suggested_reply` present when `requires_response`; publish proposal carries approval requirement.

## 10. CRO Agent
- **Dept:** conversion · **Key:** `cro` · **Tools:** `cro.inspect`, `page.fetch`, `ga4.report`
- **Responsibility:** landing page and funnel audits, CTA/form recommendations, prioritised experiment backlog.

**Input:** `{ urls[], funnel_stage, form_definition?, analytics_metrics?, device_focus }`
**Output:** `{ audit: {score, sections: [{element, issue, severity, evidence}]}, funnel_map: [{stage, dropoff_pct, provenance}], recommendations: [{element, change, rationale, expected_impact, effort}], experiments: [{hypothesis, metric, priority_score}] }`
**Rules:** `dropoff_pct` requires analytics data with provenance; without it → `needs_input` for the funnel section.
**Tests:** severity mapping deterministic; experiments sorted by `priority_score` desc; missing analytics → funnel section empty + warning (no invented dropoff).

## 11. Analytics Agent
- **Dept:** measurement · **Key:** `analytics` · **Tools:** `ga4.report`, `meta.insights`, `google_ads.insights`, `gsc.stats`, `crm.push` (read)
- **Responsibility:** verify data collection, compute KPIs, track leads, derive CPL/CPA/ROAS, state attribution limits.

**Input:** `{ period: {start, end}, platforms[], expected_events[], client_id }`
**Output:** `{ collection_checks: [{check:'tag_present|conversion_event|dedup|timezone|attribution_window', status:'pass|fail|unknown', detail}], kpis: [{metric, value, period, provenance, source_platform}], lead_summary: {total, by_source{}, qualified}, attribution_notes: {model, limitations[]}, data_quality: {completeness, gaps[] } }`
**Hard rules:** a KPI is never emitted with `provenance: 'mock'` into a client-facing report without `contains_simulated_data = true` on the report row. Division by zero → `null`, not 0.
**Tests:** fixture metrics → CPL/CPA/ROAS computed correctly; zero conversions → ROAS `null`; missing platform → `collection_checks[].status = 'unknown'`.

## 12. Optimization Agent
- **Dept:** measurement · **Key:** `optimization` · **Tools:** `ga4.report`, `meta.insights`, `google_ads.insights`, `memory.read/write`
- **Responsibility:** turn performance deltas into prioritised, gated optimisation proposals.

**Input:** `{ kpis, kpi_targets, campaign_metrics, constraints{max_budget_delta_pct, auto_raise_allowed}, prior_decisions[] }`
**Output:** `{ insights: [{finding, evidence, affected_entity}], proposals: [{action_key, entity_ref, change, estimated_budget_delta, expected_effect, priority_score, requires_approval, rationale}], learnings: MemoryWrite[] }`
**Invariants:** `estimated_budget_delta` must satisfy caps; `requires_approval` is computed from policy **and** re-verified by GuardService (never trusted from the model).
**Tests:** proposal exceeding cap → rejected by GuardService (unit test); duplicate proposal for same entity+day deduped.

## 13. Client Success Agent
- **Dept:** relationship · **Key:** `client_success` · **Tools:** `kb.search`, `memory.read/write`, `notify.user`
- **Responsibility:** health scoring, QBR prep, churn-risk detection, next-best-actions, client communication drafts (gated when `client.communications.require_approval`).

**Input:** `{ mode:'health'|'qbr'|'comms'|'checkin', client_id, performance_summary, open_issues[], sla_state, last_meeting_notes? }`
**Output:** `{ health_score, health_factors: [{factor, status:'good|watch|risk', detail}], risks[], next_best_actions[], comms_draft?: {channel, subject, body, tone_check} }`
**Gated capability:** `client.send_communication` when tenant/client flag requires it.
**Tests:** health score = weighted average of factors (deterministic); comms draft always carries `tone_check` against brand guidelines; gating flag honoured.

## 14. Reporting Agent
- **Dept:** measurement · **Key:** `reporting` · **Tools:** `kb.search`, `memory.read`, `notify.user`
- **Responsibility:** assemble weekly/monthly client reports from verified data, highlights, recommendations, and next-period plan; produce delivery-ready artefacts.

**Input:** `{ report_type:'weekly'|'monthly', period, kpis[], campaign_metrics[], seo_metrics[], content_performance[], prior_report? }`
**Output:** `{ title, executive_summary, highlights: [{metric, value, delta, interpretation}], sections: [{heading, body, chart_spec?}], recommendations: [{action, owner, expected_effect, requires_approval}], next_period_plan[], data_provenance_summary, contains_simulated_data }`
**Rules:** `contains_simulated_data` is true if **any** contributing metric is `mock`; the executor sets it, the model cannot set it to false.
**Tests:** one mock metric → flag true; period-boundary correctness; report row uniqueness constraint enforced.

---

## 15. Coverage matrix (agents × departments × gating)

| Agent | Dept | Writes public data | Gated capabilities |
|---|---|---|---|
| Market Research | research | no | – |
| Marketing Strategist | strategy | no | – |
| SEO | organic | no (recommendations) | `seo.publish_site_change` |
| Local SEO | organic | no | `seo.publish_site_change` |
| Meta Ads | paid_media | drafts only | `meta_ads.launch_campaign`, `meta_ads.increase_budget`, `meta_ads.change_targeting` |
| Google Ads | paid_media | drafts only | `google_ads.launch_campaign`, `google_ads.increase_budget`, `google_ads.change_bidding` |
| Content | content | drafts only | – (publish handled downstream) |
| Creative Director | content | reviews | – |
| Social Media Manager | content | drafts only | `social.publish_post` |
| CRO | conversion | recommendations | `seo.publish_site_change` |
| Analytics | measurement | no | – |
| Optimization | measurement | no | `meta_ads.increase_budget`, `google_ads.increase_budget`, `meta_ads.change_targeting`, `google_ads.change_bidding` |
| Client Success | relationship | drafts only | `client.send_communication` |
| Reporting | measurement | client-facing artefact | `reporting.send_report` |

Capability → approval policy defaults are seeded in `role_permissions`/capability registry and
enforced in `GuardService` (`docs/SECURITY.md` §6).
