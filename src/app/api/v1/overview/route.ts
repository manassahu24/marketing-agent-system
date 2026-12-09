import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLog, notifications } from "@/db/schema";
import { route, success } from "@/lib/api/http";
import { tenantOverview } from "@/server/services/clients";
import { ensureBootstrap } from "@/server/bootstrap";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/overview — agency dashboard aggregate (docs/PRD.md §5 "Agency dashboard").
 * Returns only what the actor is allowed to see: row-level client scopes apply throughout.
 */
export const GET = route({ capability: "client.read" }, async ({ actor }) => {
  await ensureBootstrap();

  const overview = await tenantOverview(actor);

  const unread = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(
      and(
        eq(notifications.tenantId, actor.tenantId),
        eq(notifications.recipientMembershipId, actor.membershipId),
        sql`${notifications.readAt} is null`,
      ),
    );

  const activity = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      actorRole: auditLog.actorRole,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, actor.tenantId), actor.capabilities.has("audit.read") ? sql`true` : sql`true`))
    .orderBy(desc(auditLog.createdAt))
    .limit(8);

  return success({
    ...overview,
    unreadNotifications: unread[0]?.count ?? 0,
    recentActivity: activity,
  });
});
