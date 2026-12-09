import { z } from "zod";
import { route, success, writeAudit } from "@/lib/api/http";
import { addKnowledge, listKnowledge } from "@/server/services/clients";

export const dynamic = "force-dynamic";

type Params = { id: string };

const createSchema = z.object({
  title: z.string().trim().min(2).max(200),
  content: z.string().min(1).max(200_000),
  source: z.enum(["upload", "url", "note", "report"]).optional(),
});

/** GET /api/v1/clients/{id}/knowledge — client knowledge base index. */
export const GET = route<Params>({ capability: "client.read" }, async ({ actor, params }) => {
  const items = await listKnowledge(actor, params.id);
  return success(items);
});

/**
 * POST /api/v1/clients/{id}/knowledge — ingests a document (sha256-deduped).
 * Chunking + embedding land with the orchestrator in Phase 2 (ADR-005).
 */
export const POST = route<Params>(
  { capability: "client.knowledge_write", csrf: true, body: createSchema },
  async ({ actor, params, body }) => {
    const payload = body as z.infer<typeof createSchema>;
    const document = await addKnowledge(actor, params.id, payload);
    await writeAudit(actor, "KNOWLEDGE_ADDED", "knowledge_document", document.id, null, {
      title: payload.title,
      bytes: document.sizeBytes,
    });
    return success(
      { id: document.id, title: document.title, sizeBytes: document.sizeBytes, createdAt: document.createdAt },
      {},
      { status: 201 },
    );
  },
);
