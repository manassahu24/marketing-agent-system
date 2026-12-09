import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { auditLog, notifications } from "@/db/schema";
import { route, success } from "@/lib/api/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/notifications — the actor's own notifications only. */
export const GET = route({ capability: "notification.read" }, async ({ actor, url }) => {
  const unreadOnly = url.searchParams.get("unread") === "true";
  const rows = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.tenantId, actor.tenantId),
        eq(notifications.recipientMembershipId, actor.membershipId),
        unreadOnly ? sql`${notifications.readAt} is null` : sql`true`,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(50);

  const unread = rows.filter((row) => row.readAt === null).length;
  return success(rows, { unread, total: rows.length });
});

const markSchema = z.object({ id: z.string().uuid() });

/** POST /api/v1/notifications — marks one notification read (ownership enforced by tenant + membership). */
export const POST = route(
  { capability: "notification.read", csrf: true, body: markSchema },
  async ({ actor, body }) => {
    const payload = body as z.infer<typeof markSchema>;
    const updated = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, payload.id),
          eq(notifications.tenantId, actor.tenantId),
          eq(notifications.recipientMembershipId, actor.membershipId),
        ),
      )
      .returning({ id: notifications.id });

    return success({ updated: updated.length });
  },
);
