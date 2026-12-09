import { z } from "zod";
import { route, success, writeAudit } from "@/lib/api/http";
import { archiveClient, requireClient, updateClient } from "@/server/services/clients";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  industry: z.string().trim().max(120).optional(),
  websiteUrl: z.string().trim().url().max(300).optional(),
  businessDescription: z.string().trim().max(4000).optional(),
  displayCurrency: z.string().trim().length(3).toUpperCase().optional(),
  status: z.enum(["prospect", "onboarding", "active", "paused", "archived"]).optional(),
});

type Params = { id: string };

/** GET /api/v1/clients/{id} */
export const GET = route<Params>({ capability: "client.read" }, async ({ actor, params }) => {
  const client = await requireClient(actor, params.id);
  return success(client);
});

/** PATCH /api/v1/clients/{id} — audited field-level update. */
export const PATCH = route<Params>(
  { capability: "client.write", csrf: true, body: patchSchema },
  async ({ actor, params, body }) => {
    const before = await requireClient(actor, params.id);
    const updated = await updateClient(actor, params.id, body as z.infer<typeof patchSchema>);
    await writeAudit(actor, "CLIENT_UPDATED", "client", params.id, before, updated);
    return success(updated);
  },
);

/**
 * DELETE /api/v1/clients/{id} — soft delete (archive). Requires the higher-privilege capability.
 * Hard deletion is a Phase 6 retention job, never a user-initiated action.
 */
export const DELETE = route<Params>({ capability: "client.archive", csrf: true }, async ({ actor, params }) => {
  const before = await requireClient(actor, params.id);
  const archived = await archiveClient(actor, params.id);
  await writeAudit(actor, "CLIENT_ARCHIVED", "client", params.id, before, archived);
  return success(archived);
});
