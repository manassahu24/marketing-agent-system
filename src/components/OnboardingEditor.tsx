"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client/api";

/**
 * Onboarding editor (docs/PRD.md FR-C1).
 *
 * Each section posts only its own slice of the payload to
 * `POST /api/v1/clients/{id}/onboarding`; the server validates it with zod, writes inside a
 * tenant-scoped transaction, archives the raw submission and returns the recomputed checklist.
 */

type SectionKey = "profile" | "brand" | "audience" | "competitors" | "locations" | "objectives" | "budgets" | "kpis" | "knowledge";

const sections: { key: SectionKey; label: string; hint: string }[] = [
  { key: "profile", label: "Business profile", hint: "Industry, website and what the business does." },
  { key: "brand", label: "Brand guidelines", hint: "Voice, tone, banned words and style rules used by content agents." },
  { key: "audience", label: "Target audience", hint: "Segments, pain points and preferred channels." },
  { key: "competitors", label: "Competitors", hint: "Who else is bidding for the same demand." },
  { key: "locations", label: "Service locations", hint: "Used by local SEO and geo-targeted campaigns." },
  { key: "objectives", label: "Objectives", hint: "What this engagement must achieve." },
  { key: "budgets", label: "Budget caps", hint: "Enforced server-side before any spend-changing action." },
  { key: "kpis", label: "KPI targets", hint: "Metric, period and target/floor values." },
  { key: "knowledge", label: "Knowledge base", hint: "Documents and notes available to agents as client memory." },
];

const inputClass =
  "w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none focus:border-[var(--brand)]";
const labelClass = "block text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-faint)]";

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function OnboardingEditor({ clientId }: { clientId: string }) {
  const router = useRouter();
  const [active, setActive] = useState<SectionKey>("profile");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  const [profile, setProfile] = useState({ industry: "", websiteUrl: "", businessDescription: "" });
  const [brand, setBrand] = useState({ voice: "", tone: "", bannedWords: "", styleNotes: "" });
  const [audience, setAudience] = useState({ name: "", description: "", painPoints: "", channels: "" });
  const [competitor, setCompetitor] = useState({ name: "", websiteUrl: "", notes: "" });
  const [location, setLocation] = useState({ label: "", city: "", region: "", country: "", primary: true });
  const [objective, setObjective] = useState({
    title: "",
    description: "",
    priority: 1,
    horizon: "quarter",
    targetMetric: "leads",
    targetValue: "",
  });
  const [budget, setBudget] = useState({
    channel: "all",
    monthlyCap: "",
    dailyCap: "",
    perCampaignCap: "",
    autoRaiseAllowed: false,
  });
  const [kpi, setKpi] = useState({ metric: "cpl", period: "monthly", targetValue: "", floorValue: "" });
  const [knowledge, setKnowledge] = useState({ title: "", content: "" });

  async function save(section: SectionKey, body: Record<string, unknown>, successText: string) {
    setPending(true);
    setMessage(null);
    try {
      await apiFetch(`/api/v1/clients/${clientId}/onboarding`, { method: "POST", body });
      setMessage({ tone: "ok", text: successText });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Save failed" });
    } finally {
      setPending(false);
    }
  }

  async function addKnowledge() {
    setPending(true);
    setMessage(null);
    try {
      await apiFetch(`/api/v1/clients/${clientId}/knowledge`, {
        method: "POST",
        body: { title: knowledge.title.trim(), content: knowledge.content, source: "note" },
      });
      setKnowledge({ title: "", content: "" });
      setMessage({ tone: "ok", text: "Document ingested into the client knowledge base." });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Ingest failed" });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card p-3">
        <div className="flex flex-wrap gap-2">
          {sections.map((section) => (
            <button
              key={section.key}
              type="button"
              onClick={() => setActive(section.key)}
              className={`badge ${active === section.key ? "badge-brand" : ""}`}
            >
              {section.label}
            </button>
          ))}
        </div>
      </div>

      {message ? (
        <p
          role="status"
          className={`rounded-lg border px-3 py-2 text-[13px] ${
            message.tone === "ok"
              ? "border-[#abefc6] bg-[var(--success-soft)] text-[var(--success)]"
              : "border-[#fecdca] bg-[var(--danger-soft)] text-[var(--danger)]"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      <div className="card space-y-3 p-4">
        <p className="text-[12px] text-[var(--text-faint)]">
          {sections.find((section) => section.key === active)?.hint}
        </p>

        {active === "profile" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={labelClass}>Industry</span>
              <input className={inputClass} value={profile.industry} onChange={(e) => setProfile({ ...profile, industry: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Website</span>
              <input
                className={inputClass}
                placeholder="https://example.com"
                value={profile.websiteUrl}
                onChange={(e) => setProfile({ ...profile, websiteUrl: e.target.value })}
              />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Business description</span>
              <textarea
                rows={3}
                className={inputClass}
                value={profile.businessDescription}
                onChange={(e) => setProfile({ ...profile, businessDescription: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  save(
                    "profile",
                    {
                      profile: {
                        ...(profile.industry ? { industry: profile.industry } : {}),
                        ...(profile.websiteUrl ? { websiteUrl: profile.websiteUrl } : {}),
                        ...(profile.businessDescription ? { businessDescription: profile.businessDescription } : {}),
                      },
                    },
                    "Business profile saved.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save profile
              </button>
            </div>
          </div>
        ) : null}

        {active === "brand" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={labelClass}>Voice (required)</span>
              <input className={inputClass} value={brand.voice} onChange={(e) => setBrand({ ...brand, voice: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Tone (comma separated)</span>
              <input className={inputClass} value={brand.tone} onChange={(e) => setBrand({ ...brand, tone: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Banned words (comma separated)</span>
              <input
                className={inputClass}
                value={brand.bannedWords}
                onChange={(e) => setBrand({ ...brand, bannedWords: e.target.value })}
              />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Style notes</span>
              <textarea
                rows={3}
                className={inputClass}
                value={brand.styleNotes}
                onChange={(e) => setBrand({ ...brand, styleNotes: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending || !brand.voice.trim()}
                onClick={() =>
                  save(
                    "brand",
                    {
                      brand: {
                        voice: brand.voice.trim(),
                        tone: splitCsv(brand.tone),
                        bannedWords: splitCsv(brand.bannedWords),
                        ...(brand.styleNotes ? { styleNotes: brand.styleNotes.trim() } : {}),
                      },
                    },
                    "Brand guidelines saved as a new version.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save brand guidelines
              </button>
            </div>
          </div>
        ) : null}

        {active === "audience" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={labelClass}>Segment name</span>
              <input className={inputClass} value={audience.name} onChange={(e) => setAudience({ ...audience, name: e.target.value })} />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Description</span>
              <textarea
                rows={2}
                className={inputClass}
                value={audience.description}
                onChange={(e) => setAudience({ ...audience, description: e.target.value })}
              />
            </label>
            <label>
              <span className={labelClass}>Pain points (comma separated)</span>
              <input
                className={inputClass}
                value={audience.painPoints}
                onChange={(e) => setAudience({ ...audience, painPoints: e.target.value })}
              />
            </label>
            <label>
              <span className={labelClass}>Preferred channels (comma separated)</span>
              <input
                className={inputClass}
                value={audience.channels}
                onChange={(e) => setAudience({ ...audience, channels: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending || !audience.name.trim()}
                onClick={() =>
                  save(
                    "audience",
                    {
                      audience: [
                        {
                          name: audience.name.trim(),
                          ...(audience.description ? { description: audience.description.trim() } : {}),
                          painPoints: splitCsv(audience.painPoints),
                          preferredChannels: splitCsv(audience.channels),
                        },
                      ],
                    },
                    "Audience saved. Submitting replaces the stored segment list for this section.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save audience
              </button>
            </div>
          </div>
        ) : null}

        {active === "competitors" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={labelClass}>Competitor name</span>
              <input className={inputClass} value={competitor.name} onChange={(e) => setCompetitor({ ...competitor, name: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Website</span>
              <input
                className={inputClass}
                placeholder="https://competitor.com"
                value={competitor.websiteUrl}
                onChange={(e) => setCompetitor({ ...competitor, websiteUrl: e.target.value })}
              />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Notes</span>
              <textarea
                rows={2}
                className={inputClass}
                value={competitor.notes}
                onChange={(e) => setCompetitor({ ...competitor, notes: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending || !competitor.name.trim()}
                onClick={() =>
                  save(
                    "competitors",
                    {
                      competitors: [
                        {
                          name: competitor.name.trim(),
                          ...(competitor.websiteUrl ? { websiteUrl: competitor.websiteUrl.trim() } : {}),
                          ...(competitor.notes ? { notes: competitor.notes.trim() } : {}),
                        },
                      ],
                    },
                    "Competitors saved.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save competitors
              </button>
            </div>
          </div>
        ) : null}

        {active === "locations" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={labelClass}>Location label</span>
              <input className={inputClass} value={location.label} onChange={(e) => setLocation({ ...location, label: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>City</span>
              <input className={inputClass} value={location.city} onChange={(e) => setLocation({ ...location, city: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Region / state</span>
              <input className={inputClass} value={location.region} onChange={(e) => setLocation({ ...location, region: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Country</span>
              <input className={inputClass} value={location.country} onChange={(e) => setLocation({ ...location, country: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input
                type="checkbox"
                checked={location.primary}
                onChange={(e) => setLocation({ ...location, primary: e.target.checked })}
              />
              <span className="text-[13px]">Primary location</span>
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending || !location.label.trim()}
                onClick={() =>
                  save(
                    "locations",
                    {
                      locations: [
                        {
                          label: location.label.trim(),
                          ...(location.city ? { city: location.city.trim() } : {}),
                          ...(location.region ? { region: location.region.trim() } : {}),
                          ...(location.country ? { country: location.country.trim() } : {}),
                          isPrimary: location.primary,
                        },
                      ],
                    },
                    "Service locations saved.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save locations
              </button>
            </div>
          </div>
        ) : null}

        {active === "objectives" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={labelClass}>Objective title</span>
              <input className={inputClass} value={objective.title} onChange={(e) => setObjective({ ...objective, title: e.target.value })} />
            </label>
            <label className="sm:col-span-2">
              <span className={labelClass}>Description</span>
              <textarea
                rows={2}
                className={inputClass}
                value={objective.description}
                onChange={(e) => setObjective({ ...objective, description: e.target.value })}
              />
            </label>
            <label>
              <span className={labelClass}>Priority (1 = highest)</span>
              <select
                className={inputClass}
                value={objective.priority}
                onChange={(e) => setObjective({ ...objective, priority: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Horizon</span>
              <select
                className={inputClass}
                value={objective.horizon}
                onChange={(e) => setObjective({ ...objective, horizon: e.target.value })}
              >
                <option value="now">now</option>
                <option value="quarter">quarter</option>
                <option value="year">year</option>
              </select>
            </label>
            <label>
              <span className={labelClass}>Target metric</span>
              <select
                className={inputClass}
                value={objective.targetMetric}
                onChange={(e) => setObjective({ ...objective, targetMetric: e.target.value })}
              >
                {["leads", "cpl", "cpa", "roas", "ctr", "cvr", "organic_sessions", "conversions", "aov", "impressions"].map(
                  (metric) => (
                    <option key={metric} value={metric}>
                      {metric}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label>
              <span className={labelClass}>Target value</span>
              <input
                className={inputClass}
                inputMode="decimal"
                value={objective.targetValue}
                onChange={(e) => setObjective({ ...objective, targetValue: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending || !objective.title.trim()}
                onClick={() =>
                  save(
                    "objectives",
                    {
                      objectives: [
                        {
                          title: objective.title.trim(),
                          ...(objective.description ? { description: objective.description.trim() } : {}),
                          priority: objective.priority,
                          horizon: objective.horizon,
                          targetMetric: objective.targetMetric,
                          ...(objective.targetValue ? { targetValue: objective.targetValue } : {}),
                        },
                      ],
                    },
                    "Objectives saved.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save objectives
              </button>
            </div>
          </div>
        ) : null}

        {active === "budgets" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={labelClass}>Channel</span>
              <select className={inputClass} value={budget.channel} onChange={(e) => setBudget({ ...budget, channel: e.target.value })}>
                {["all", "meta_ads", "google_ads", "seo", "content", "social", "cro"].map((channel) => (
                  <option key={channel} value={channel}>
                    {channel}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Monthly cap (required)</span>
              <input
                className={inputClass}
                inputMode="decimal"
                placeholder="8500.00"
                value={budget.monthlyCap}
                onChange={(e) => setBudget({ ...budget, monthlyCap: e.target.value })}
              />
            </label>
            <label>
              <span className={labelClass}>Daily cap</span>
              <input
                className={inputClass}
                inputMode="decimal"
                value={budget.dailyCap}
                onChange={(e) => setBudget({ ...budget, dailyCap: e.target.value })}
              />
            </label>
            <label>
              <span className={labelClass}>Per-campaign cap</span>
              <input
                className={inputClass}
                inputMode="decimal"
                value={budget.perCampaignCap}
                onChange={(e) => setBudget({ ...budget, perCampaignCap: e.target.value })}
              />
            </label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input
                type="checkbox"
                checked={budget.autoRaiseAllowed}
                onChange={(e) => setBudget({ ...budget, autoRaiseAllowed: e.target.checked })}
              />
              <span className="text-[13px]">
                Allow the Optimization Agent to raise spend automatically (still subject to caps and approval policy)
              </span>
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending || !/^\d+(\.\d{1,2})?$/.test(budget.monthlyCap)}
                onClick={() =>
                  save(
                    "budgets",
                    {
                      budgets: [
                        {
                          channel: budget.channel,
                          monthlyCap: budget.monthlyCap,
                          ...(budget.dailyCap ? { dailyCap: budget.dailyCap } : {}),
                          ...(budget.perCampaignCap ? { perCampaignCap: budget.perCampaignCap } : {}),
                          autoRaiseAllowed: budget.autoRaiseAllowed,
                        },
                      ],
                    },
                    "Budget caps saved. These are enforced by the server-side guard, not by prompts.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save budget caps
              </button>
            </div>
          </div>
        ) : null}

        {active === "kpis" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={labelClass}>Metric</span>
              <select className={inputClass} value={kpi.metric} onChange={(e) => setKpi({ ...kpi, metric: e.target.value })}>
                {["leads", "cpl", "cpa", "roas", "ctr", "cvr", "organic_sessions", "conversions", "aov", "impressions"].map(
                  (metric) => (
                    <option key={metric} value={metric}>
                      {metric}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label>
              <span className={labelClass}>Period</span>
              <select className={inputClass} value={kpi.period} onChange={(e) => setKpi({ ...kpi, period: e.target.value })}>
                <option value="monthly">monthly</option>
                <option value="quarterly">quarterly</option>
              </select>
            </label>
            <label>
              <span className={labelClass}>Target value</span>
              <input
                className={inputClass}
                inputMode="decimal"
                value={kpi.targetValue}
                onChange={(e) => setKpi({ ...kpi, targetValue: e.target.value })}
              />
            </label>
            <label>
              <span className={labelClass}>Floor value</span>
              <input
                className={inputClass}
                inputMode="decimal"
                value={kpi.floorValue}
                onChange={(e) => setKpi({ ...kpi, floorValue: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  save(
                    "kpis",
                    {
                      kpis: [
                        {
                          metric: kpi.metric,
                          period: kpi.period,
                          ...(kpi.targetValue ? { targetValue: kpi.targetValue } : {}),
                          ...(kpi.floorValue ? { floorValue: kpi.floorValue } : {}),
                        },
                      ],
                    },
                    "KPI target upserted.",
                  )
                }
                className="rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Save KPI target
              </button>
            </div>
          </div>
        ) : null}

        {active === "knowledge" ? (
          <div className="grid gap-3">
            <label>
              <span className={labelClass}>Document title</span>
              <input className={inputClass} value={knowledge.title} onChange={(e) => setKnowledge({ ...knowledge, title: e.target.value })} />
            </label>
            <label>
              <span className={labelClass}>Content</span>
              <textarea
                rows={8}
                className={inputClass}
                placeholder="Paste service lists, FAQs, offers, proof points or brand facts."
                value={knowledge.content}
                onChange={(e) => setKnowledge({ ...knowledge, content: e.target.value })}
              />
            </label>
            <button
              type="button"
              disabled={pending || !knowledge.title.trim() || knowledge.content.length === 0}
              onClick={addKnowledge}
              className="justify-self-start rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
            >
              Ingest document
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
