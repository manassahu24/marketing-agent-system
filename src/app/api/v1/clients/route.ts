import { z } from "zod";
import { route, success, writeAudit } from "@/lib/api/http";
import { createClient, listClients } from "@/server/services/clients";
import { ensureBootstrap } from "@/server/bootstrap";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(2).max(160),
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
  displayCurrency: z.string().trim().length(3).toUpperCase().optional(),
});

/** GET /api/v1/clients — tenant-scoped, honours row-level client scopes. */
export const GET = route(
  { capability: "client.read", rateLimit: { key: "clients.list", limit: 600, windowMs: 60_000 } },
  async ({ actor, url }) => {
    await ensureBootstrap();
    const status = url.searchParams.get("status") ?? undefined;
    const q = url.searchParams.get("q") ?? undefined;
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize") ?? 25)));

    const result = await listClients(actor, { status, q, limit: pageSize, offset: (page - 1) * pageSize });
    return success(result.items, { page, pageSize, total: result.total });
  },
);

/** POST /api/v1/clients — creates a client plus brand guidelines v1 and the onboarding record. */
export const POST = route(
  {
    capability: "client.write",
    csrf: true,
    body: createSchema,
    rateLimit: { key: "clients.create", limit: 30, windowMs: 60_000 },
  },
  async ({ actor, body }) => {
    await ensureBootstrap();
    const client = await createClient(actor, body as z.infer<typeof createSchema>);
    await writeAudit(actor, "CLIENT_CREATED", "client", client.id, null, client);
    return success(client, {}, { status: 201 });
  },
);


