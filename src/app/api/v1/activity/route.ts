import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLog } from "@/db/schema";
import { route, success } from "@/lib/api/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/activity — append-only audit trail (docs/SECURITY.md §9).
 * Requires `audit.read`. Returns actions recorded for the actor's tenant only; system rows with a
 * null tenant are excluded so one tenant can never read another tenant's audit history.
 */
export const GET = route({ capability: "audit.read" }, async ({ actor, url }) => {
  const action = url.searchParams.get("action");
  const q = url.searchParams.get("q");
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));

  const conditions = [eq(auditLog.tenantId, actor.tenantId)];
  if (action) conditions.push(eq(auditLog.action, action));
  if (q) {
    const term = `%${q}%`;
    const search = or(ilike(auditLog.action, term), ilike(auditLog.reason, term), ilike(auditLog.entityType, term));
    if (search) conditions.push(search);
  }

  const rows = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      actorType: auditLog.actorType,
      actorRole: auditLog.actorRole,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      reason: auditLog.reason,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(...conditions))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);

  const counts = await db
    .select({ action: auditLog.action, count: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(eq(auditLog.tenantId, actor.tenantId))
    .groupBy(auditLog.action)
    .orderBy(desc(sql`count(*)`))
    .limit(10);

  return success(rows, { total: rows.length, actionCounts: counts });
});
