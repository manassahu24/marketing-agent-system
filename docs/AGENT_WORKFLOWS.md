# Agent Workflows — M Automations AI Marketing OS

> Status: **Approved (Phase 0)** · LangGraph-shaped DAGs stored as data (`workflows`, `workflow_nodes`, `workflow_node_deps`) and executable by both the LangGraph plane and the Node kernel.

## 0. Workflow execution contract

- **Entry:** `workflow_runs` row created with `status='queued'`, tenant/client, objective, input, `deadline_at`.
- **State:** `WorkflowState` JSONB, patched only through `state.patched` events (full history).
- **Node ready rule:** all parents `succeeded` (or `skipped` with a defined fallback) → node runs.
- **Routing:** `router` nodes read `state` and return the next node key from an allowed set; unknown targets are rejected by the executor.
- **Interrupt:** an approval gate node → run `awaiting_approval`; state persisted; resume from checkpoint.
- **Termination:** `output` node, `deadline_at`, `max_steps`, `max_replans`, or unrecoverable failure.
- **Loop guards:** step budget, per-node `visit_cap`, tool budget, planner cycle rejection, idempotency per `(run_id, node_key, attempt)`.

## W1 — Research → Strategy (the Phase 2 proof, must run end-to-end locally)

```
input.objective
  → n.research_context   (tool: kb.search + client context assembly)
  → n.market_research    (agent: market_research)
  → router.strategy_ready
        ├─ if competitor_set.empty  → n.research_more (market_research, visit_cap 2) → back to router
        └─ else                     → n.strategy_draft (agent: marketing_strategist)
  → n.strategy_review    (tool: invariant check: allocations sum, budget caps, KPI keys)
        ├─ pass  → n.strategy_finalize (agent: marketing_strategist, mode=finalize)
        └─ fail  → n.strategy_revise (agent: marketing_strategist, replan_count += 1) → n.strategy_review
  → n.approval_gate_strategy   [approval_gate: strategy.approve_plan]
        ├─ approved  → n.persist_strategy (tool) → output
        └─ rejected  → n.revise_after_feedback (marketing_strategist) → n.approval_gate_strategy (visit_cap 2)
  → output
```
**Artifacts:** `research.market`, `strategy.plan`, `strategy.kpi_ladder`.
**State patches:** after each node, `artifacts` + `route_hints`.
**Acceptance (Phase 2):** with `LLM_PROVIDER=mock`, run completes in ≤ 30 s, produces both artefacts,
and a mid-run approval interrupt resumes correctly with decision notes propagated.

## W2 — SEO Pipeline

```
input { mode: 'full' | 'keywords' | 'audit' | 'monitor' }
  → n.context (kb.search)
  → n.keyword_research (seo, mode='keywords')            artifacts: seo.keywords, seo.clusters
  → router.data_available
        ├─ gsc connected? → n.gsc_pull (tool gsc.stats)  artifacts: seo.gsc_rows
        └─ else           → n.gsc_skipped (tool, provenance='mock'/'unavailable')
  → n.competitor_gap (seo, mode='gap')                   artifacts: seo.gaps
  → n.technical_audit (seo, mode='audit')                artifacts: seo.audit
  → router.critical_findings
        ├─ any critical → n.onpage_recs (seo, mode='onpage') → n.approval_gate_site_change
        └─ none         → n.onpage_recs
  → n.approval_gate_site_change [approval_gate: seo.publish_site_change, required only if change applies to live site]
        ├─ approved → n.local_seo_brief (local_seo) → output
        └─ rejected → n.record_rejection (tool) → output (status partial)
  → output
```

## W3 — Meta Ads Pipeline

```
input { objective, monthly_budget }
  → n.audience_research (meta_ads, mode='audience')      artifacts: meta.audiences
  → n.campaign_plan   (meta_ads, mode='plan')            artifacts: meta.plan   [invariant: ≤ monthly cap]
  → n.ad_copy         (meta_ads, mode='copy')            artifacts: meta.copy
  → n.creative_briefs (meta_ads, mode='creative')        artifacts: meta.creative_briefs
  → n.brand_check     (tool: banned words + claim check) → warnings on hit
  → n.build_draft     (tool meta.draft, writes ad_campaigns + ad_variants, status='draft')
  → n.approval_gate_launch [approval_gate: meta_ads.launch_campaign, payload: draft + budget_delta]
        ├─ approved → n.execute_launch (connector call; mock or real per integration status) → status 'pending_review'/'active'
        ├─ revision → n.revise_draft (meta_ads) → n.approval_gate_launch (visit_cap 2)
        └─ rejected → n.archive_draft → output
  → output
```
**Budget guard inside the gate:** `GuardService.assertWithinCaps(client, platform, budget_delta)` runs
*before* the approval row is created, so a cap-exceeding proposal can never even be approved.

## W4 — Google Ads Pipeline

```
n.keyword_research (google_ads, keywords) → n.negative_keywords → n.campaign_plan
  → n.rsa_copy → n.conversion_check (must report pass/fail/unknown; launch blocked on 'fail')
  → router.conversion_ok
        ├─ fail   → n.fix_conversion_tracking (task to human, status needs_input) → output(partial)
        └─ ok/unknown → n.build_draft → n.approval_gate_launch [google_ads.launch_campaign]
              ├─ approved → n.execute_launch → output
              └─ rejected/revision → n.revise_draft → gate (visit_cap 2) / n.archive_draft
  → output
```

## W5 — Content → Approval → Publish

```
n.brief_context (kb.search) → n.content_batch (content) → n.brand_voice_check (mechanical)
  → n.creative_review (creative_director)
  → router.verdict
        ├─ revise → n.rewrite (content) → n.creative_review (visit_cap 2)
        └─ approve → n.calendar_slot (social_media_manager, mode='calendar')
  → n.approval_gate_publish [approval_gate: content.publish / social.publish_post]
        ├─ approved → n.publish (wp.publish / social.publish) → n.record_permalink → output
        └─ rejected → n.back_to_draft → output(partial)
  → output
```

## W6 — Social Engagement Loop

```
n.pull_interactions (connector/social, provenance-aware) → n.triage (social_media_manager, mode='engagement')
  → router.requires_response
        ├─ yes → n.draft_replies → n.approval_gate_reply (only if client comms require approval) → n.post_reply
        └─ no  → n.log_only
  → output
```

## W7 — CRO Audit → Experiment Backlog

```
n.page_inspect (cro.inspect) → n.funnel_map (analytics, gated on data availability)
  → n.findings (cro) → n.recommendations (cro) → n.experiments (cro)
  → n.approval_gate_site_change (only for significant changes) → n.create_backlog_items → output
```

## W8 — Analytics Verification & KPI Build (scheduled daily)

```
n.sync_platforms (connector.sync × platforms, fan-out/join) → n.collection_checks (analytics)
  → router.collection_ok
        ├─ fail/unknown → n.notify_owner (notify.user) + continue with warnings
        └─ pass → n.compute_kpis (analytics) → n.write_snapshots (tool) → n.lead_attribution (analytics) → output
```

## W9 — Optimization Loop (scheduled weekly)

```
n.load_kpis → n.compare_to_targets (optimization) → n.generate_proposals (optimization)
  → n.guard_preflight (GuardService: caps + policies, drops/flags infeasible proposals)
  → n.approval_gate_budget [approval_gate: *_increase_budget / *_change_targeting / *_change_bidding]
        ├─ approved → n.execute_change (connector) → n.record_learning (memory)
        └─ rejected → n.record_learning(rejected)
  → output
```

## W10 — Weekly / Monthly Reporting

```
n.verify_data (analytics, mode='collection') → n.build_kpis (analytics) → n.assemble_report (reporting)
  → n.mark_provenance (mechanical: contains_simulated_data if any mock input)
  → n.approval_gate_send [approval_gate: reporting.send_report, required when tenant flag `reports.require_approval`]
        ├─ approved → n.deliver (email/portal/n8n webhook) → n.log_delivery → output
        └─ rejected → n.save_draft → output
  → output
```

## W11 — Client Success Check-in (scheduled)

```
n.load_performance (analytics) → n.health_score (client_success, mode='health')
  → router.health_risk
        ├─ risk → n.draft_outreach (client_success, mode='comms') → n.approval_gate_comms → n.notify_account_manager
        └─ good → n.qbr_preparation → n.log_learning
  → output
```

## 1. Approval gates summary

| Gate | Capability | Default policy | Budget check |
|---|---|---|---|
| W1 | `strategy.approve_plan` | always_requires | – |
| W2/W7 | `seo.publish_site_change` | always_requires (live site) | – |
| W3 | `meta_ads.launch_campaign` | always_requires | required |
| W4 | `google_ads.launch_campaign` | always_requires | required |
| W3/W9 | `meta_ads.increase_budget` | requires_if_over_budget | required |
| W4/W9 | `google_ads.increase_budget` | requires_if_over_budget | required |
| W9 | `*.change_targeting`, `*.change_bidding` | always_requires | – |
| W5 | `content.publish`, `social.publish_post` | always_requires | – |
| W11 | `client.send_communication` | per client flag | – |
| W10 | `reporting.send_report` | per tenant flag | – |

## 2. Dependency & fallback rules

- `kind='all'` (default): every parent must succeed.
- `kind='any'`: at least one parent succeeded (used for multi-platform sync fan-in).
- `on_failure`: `retry` → per `retry_policy` (attempts, backoff base 2s, jitter, max 3);
  `skip` → downstream parents see `skipped`, downstream nodes must declare a fallback or fail;
  `fallback` → jump to `fallback_node_key`; `fail` → run `failed`.
- Missing data is a *soft* failure: prefer `skip` + warning + downstream provenance marking over a hard failure, so the client still gets value.

## 3. Human-in-the-loop resume semantics

1. Gate node stores `approvals` row + `current_node_key` and stops.
2. UI decision → `POST /api/approvals/:id/decision` → `approve | reject | revision`.
3. Executor enqueues `workflow.resume` with `{run_id, approval_id, decision}`.
4. Resume loads state from DB (never process memory), patches `approvals[approval_id] = decision`,
   increments `visit_cap` usage, and continues.
5. `revision` re-enters the producing agent with `decision_notes`; max 2 revision rounds, then run
   finishes `partial` with a task for a human.
6. `reject` finishes the branch (usually `partial`) and records the reason in `approval_audit`.

## 4. Test matrix for workflows (Phase 2+)

| Test | Type | Assertion |
|---|---|---|
| W1 happy path | workflow | 2 artefacts, `succeeded`, trace has `state.patched` per node |
| W1 approval interrupt | workflow | run `awaiting_approval`, resume after approve, final artefact updated |
| W1 reject path | workflow | run ends `partial`, audit row created |
| W1 revision path | workflow | producing agent re-runs once with notes; stops after 2 rounds |
| W3 budget cap | unit (GuardService) | cap-exceeding proposal rejected, audit `BUDGET_CAP_EXCEEDED` |
| W4 conversion fail | workflow | no launch proposal created; human task created |
| W8 data gap | workflow | warnings, KPIs with `provenance`, no fabricated numbers |
| W10 mock contamination | unit (Reporting) | `contains_simulated_data` forced true |
| Loop guard | workflow | planner cycle rejected; visit_cap stops re-entry |
| Timeout | workflow | `deadline_at` sweep sets `expired` |
| Idempotency | workflow | same `idempotency_key` → no duplicate run |
| Tenant isolation | integration | cross-tenant run read/write attempts blocked + audited |
