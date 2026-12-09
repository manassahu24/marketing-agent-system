/**
 * Tenant-scoped execution helper (ADR-002, ADR-014).
 *
 * Every tenant-scoped database operation runs inside a transaction whose first statement pins
 * `app.current_tenant_id`. This is what makes the Postgres RLS policies effective when the
 * application connects with the least-privilege `app_user` role, and it is a no-op safety net
 * when running locally as the table owner.
 *
 * Repositories receive the tenant id explicitly — see docs/DECISIONS.md ADR-014.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";

export async function withTenant<T>(
  tenantId: string,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.current_tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

/**
 * Runs a statement that must observe tenant RLS without a wrapping transaction (e.g. a single
 * insert). Prefer `withTenant` for multi-statement work.
 */
export function tenantGuc(tenantId: string) {
  return sql`select set_config('app.current_tenant_id', ${tenantId}, true)`;
}
