import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLog } from "@/db/schema";
import { requireActor } from "@/server/session-guard";

export const dynamic = "force-dynamic";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; page?: string }>;
}) {
  const actor = await requireActor("audit.read");
  const params = await searchParams;
  const page = Math.max(1, Number(params.page ?? 1));
  const pageSize = 50;

  const conditions = [eq(auditLog.tenantId, actor.tenantId)];
  if (params.action) conditions.push(eq(auditLog.action, params.action));

  const rows = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      actorType: auditLog.actorType,
      actorRole: auditLog.actorRole,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      reason: auditLog.reason,
      before: auditLog.before,
      after: auditLog.after,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(...conditions))
    .orderBy(desc(auditLog.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const total = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(and(...conditions));

  const actions = await db
    .select({ action: auditLog.action, count: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(eq(auditLog.tenantId, actor.tenantId))
    .groupBy(auditLog.action)
    .orderBy(desc(sql`count(*)`))
    .limit(12);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Activity log</h1>
        <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">
          Append-only audit trail ({total[0]?.count ?? 0} entries). Updates and deletes are blocked at the database
          level, so this history cannot be rewritten.
        </p>
      </header>

      <div className="card p-3">
        <div className="flex flex-wrap gap-2">
          <Link href="/activity" className={`badge ${params.action ? "" : "badge-brand"}`}>
            all
          </Link>
          {actions.map((entry) => (
            <Link
              key={entry.action}
              href={`/activity?action=${encodeURIComponent(entry.action)}`}
              className={`badge ${params.action === entry.action ? "badge-brand" : ""}`}
            >
              {entry.action} · {entry.count}
            </Link>
          ))}
        </div>
      </div>

      <section className="card overflow-hidden">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13.5px] text-[var(--text-muted)]">No audit entries.</p>
        ) : (
          <ul className="divide-y">
            {rows.map((entry) => (
              <li key={entry.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge badge-brand">{entry.action}</span>
                  <span className="text-[13px] text-[var(--text-muted)]">{entry.entityType ?? "system"}</span>
                  <span className="badge">{entry.actorType}</span>
                  <span className="ml-auto text-[11.5px] text-[var(--text-faint)]">
                    {entry.actorRole ?? "system"} · {entry.createdAt.toISOString().slice(0, 19).replace("T", " ")}
                  </span>
                </div>
                {entry.reason ? <p className="mt-1 text-[12.5px] text-[var(--text-faint)]">{entry.reason}</p> : null}
                {entry.after ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[12.5px] text-[var(--brand)]">View payload</summary>
                    <pre className="md-pre mt-2 max-h-56 overflow-auto">
                      <code>{JSON.stringify({ after: entry.after }, null, 2)}</code>
                    </pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {total[0] && total[0].count > pageSize ? (
        <div className="flex items-center gap-2 text-[13px]">
          {page > 1 ? (
            <Link href={`/activity?page=${page - 1}`} className="badge">
              ← Previous
            </Link>
          ) : null}
          <span className="text-[var(--text-faint)]">
            Page {page} of {Math.ceil(total[0].count / pageSize)}
          </span>
          {page * pageSize < total[0].count ? (
            <Link href={`/activity?page=${page + 1}`} className="badge">
              Next →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
