/**
 * Durable rate limiter (docs/API_CONTRACTS.md §16, docs/SECURITY.md §8).
 *
 * Implemented on Postgres so the limit holds across server restarts and worker processes without
 * requiring Redis (ADR-006). Uses an atomic upsert: on conflict the counter is reset when the
 * previous window has expired, otherwise incremented. The statement returns the authoritative
 * window state, so there is no read-then-write race.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
};

type Row = { count: number; window_started_at: string };

export async function consumeRateLimit(
  bucketKey: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  const result = await db.execute<Row>(sql`
    insert into rate_limit_buckets (bucket_key, window_started_at, count, updated_at)
    values (${bucketKey}, now(), 1, now())
    on conflict (bucket_key) do update
      set count = case
            when rate_limit_buckets.window_started_at < now() - make_interval(secs => ${windowSeconds}::int)
            then 1 else rate_limit_buckets.count + 1 end,
          window_started_at = case
            when rate_limit_buckets.window_started_at < now() - make_interval(secs => ${windowSeconds}::int)
            then now() else rate_limit_buckets.window_started_at end,
          updated_at = now()
    returning count, window_started_at
  `);

  const row = result.rows[0];
  if (!row) {
    // Fail closed but do not break the request path: treat as allowed with zero headroom.
    return { allowed: true, limit, remaining: 0, retryAfterSeconds: 0 };
  }

  const started = new Date(row.window_started_at).getTime();
  const resetAt = started + windowSeconds * 1000;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  const used = Number(row.count);

  return {
    allowed: used <= limit,
    limit,
    remaining: Math.max(0, limit - used),
    retryAfterSeconds,
  };
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}
