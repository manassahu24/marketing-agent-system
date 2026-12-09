import { z } from "zod";
import { route, success, writeAudit } from "@/lib/api/http";
import { applyOnboarding, getOnboardingProgress } from "@/server/services/clients";

export const dynamic = "force-dynamic";

type Params = { id: string };

const payloadSchema = z.object({
  profile: z
    .object({
      industry: z.string().trim().max(120).optional(),
      websiteUrl: z.string().trim().url().max(300).optional(),
      businessDescription: z.string().trim().max(4000).optional(),
      contact: z
        .object({
          name: z.string().trim().max(120).optional(),
          email: z.string().trim().email().optional(),
          phone: z.string().trim().max(40).optional(),
        })
        .optional(),
      address: z.record(z.string(), z.string().max(200)).optional(),
      displayCurrency: z.string().trim().length(3).toUpperCase().optional(),
    })
    .optional(),
  brand: z
    .object({
      voice: z.string().trim().min(1).max(500),
      tone: z.array(z.string().trim().max(60)).max(20).optional(),
      bannedWords: z.array(z.string().trim().max(60)).max(100).optional(),
      styleNotes: z.string().trim().max(2000).optional(),
      palette: z.record(z.string(), z.string().max(40)).optional(),
      doDont: z
        .object({ dos: z.array(z.string().max(200)).max(30).optional(), donts: z.array(z.string().max(200)).max(30).optional() })
        .optional(),
    })
    .optional(),
  audience: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        description: z.string().trim().max(1000).optional(),
        demographics: z.record(z.string(), z.unknown()).optional(),
        psychographics: z.record(z.string(), z.unknown()).optional(),
        painPoints: z.array(z.string().trim().max(200)).max(30).optional(),
        triggers: z.array(z.string().trim().max(200)).max(30).optional(),
        preferredChannels: z.array(z.string().trim().max(40)).max(20).optional(),
      }),
    )
    .max(20)
    .optional(),
  competitors: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        websiteUrl: z.string().trim().url().max(300).optional(),
        notes: z.string().trim().max(2000).optional(),
        strengths: z.array(z.string().trim().max(200)).max(30).optional(),
        weaknesses: z.array(z.string().trim().max(200)).max(30).optional(),
      }),
    )
    .max(30)
    .optional(),
  locations: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(160),
        country: z.string().trim().max(60).optional(),
        region: z.string().trim().max(80).optional(),
        city: z.string().trim().max(120).optional(),
        postalCode: z.string().trim().max(20).optional(),
        isPrimary: z.boolean().optional(),
      }),
    )
    .max(50)
    .optional(),
  objectives: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        description: z.string().trim().max(1000).optional(),
        priority: z.number().int().min(1).max(5).optional(),
        horizon: z.enum(["now", "quarter", "year"]).optional(),
        targetMetric: z.string().trim().max(60).optional(),
        targetValue: z.string().trim().max(40).optional(),
      }),
    )
    .max(20)
    .optional(),
  budgets: z
    .array(
      z.object({
        channel: z.enum(["all", "meta_ads", "google_ads", "seo", "content", "social", "cro"]),
        monthlyCap: z.string().regex(/^\d+(\.\d{1,2})?$/, "monthlyCap must be a decimal string"),
        dailyCap: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        perCampaignCap: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        currency: z.string().trim().length(3).toUpperCase().optional(),
        autoRaiseAllowed: z.boolean().optional(),
      }),
    )
    .max(10)
    .optional(),
  kpis: z
    .array(
      z.object({
        metric: z.enum([
          "leads",
          "cpl",
          "cpa",
          "roas",
          "ctr",
          "cvr",
          "organic_sessions",
          "conversions",
          "aov",
          "impressions",
        ]),
        period: z.enum(["monthly", "quarterly"]),
        targetValue: z.string().regex(/^\d+(\.\d{1,4})?$/).optional(),
        floorValue: z.string().regex(/^\d+(\.\d{1,4})?$/).optional(),
      }),
    )
    .max(20)
    .optional(),
});

/** GET /api/v1/clients/{id}/onboarding — section completion for the checklist UI. */
export const GET = route<Params>({ capability: "client.read" }, async ({ actor, params }) => {
  const progress = await getOnboardingProgress(actor, params.id);
  return success({
    clientId: progress.client.id,
    sections: progress.sections,
    completeCount: progress.completeCount,
    total: progress.total,
    ready: progress.ready,
    status: progress.client.status,
  });
});

/**
 * POST /api/v1/clients/{id}/onboarding — applies one or more onboarding sections.
 * Idempotent per section; archives the raw submission for audit (docs/PRD.md FR-C1).
 */
export const POST = route<Params>(
  { capability: "client.write", csrf: true, body: payloadSchema },
  async ({ actor, params, body }) => {
    const result = await applyOnboarding(actor, params.id, body as never);
    await writeAudit(actor, "CLIENT_ONBOARDED", "client", params.id, null, {
      ready: result.ready,
      sections: result.sections,
    });
    return success(result, {}, { status: 201 });
  },
);
