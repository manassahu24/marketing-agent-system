/**
 * DB-backed opaque sessions (docs/SECURITY.md §2, ADR-011).
 *
 * The cookie carries a 256-bit random token; only its SHA-256 hash is persisted, so a database
 * dump cannot be replayed as a session. Idle + absolute expiry are both enforced, and sessions are
 * revoked whenever the membership's role or active state changes.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, gt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { sessions, tenantMemberships, users } from "@/db/schema";

export const SESSION_COOKIE = process.env.SESSION_COOKIE_NAME ?? "ma_session";
/**
 * Readable CSRF cookie implementing the double-submit pattern: the client JS reads it and echoes it
 * in the `X-CSRF-Token` header, which must match the session's server-side secret. It carries no
 * credential — knowing it alone is useless without the HttpOnly session cookie.
 */
export const CSRF_COOKIE = "ma_csrf";

const IDLE_MINUTES = Number(process.env.SESSION_IDLE_MINUTES ?? 480);
const ABSOLUTE_MINUTES = Number(process.env.SESSION_ABSOLUTE_MINUTES ?? 720);

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type SessionRecord = {
  id: string;
  tenantId: string;
  userId: string;
  membershipId: string;
  csrfSecret: string;
};

export async function createSession(input: {
  tenantId: string;
  userId: string;
  membershipId: string;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<{ token: string; csrfSecret: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const csrfSecret = randomBytes(24).toString("base64url");
  const now = Date.now();
  const idleExpiresAt = new Date(now + IDLE_MINUTES * 60_000);
  const absoluteExpiresAt = new Date(now + ABSOLUTE_MINUTES * 60_000);

  await db.insert(sessions).values({
    tenantId: input.tenantId,
    userId: input.userId,
    membershipId: input.membershipId,
    tokenHash: hashToken(token),
    csrfSecret,
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
    idleExpiresAt,
    absoluteExpiresAt,
  });

  return { token, csrfSecret, expiresAt: idleExpiresAt };
}

export async function setSessionCookie(token: string, expiresAt: Date, csrfSecret?: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" || process.env.APP_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  if (csrfSecret) {
    store.set(CSRF_COOKIE, csrfSecret, {
      httpOnly: false,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production" || process.env.APP_ENV === "production",
      path: "/",
      expires: expiresAt,
    });
  }
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  store.set(CSRF_COOKIE, "", { httpOnly: false, path: "/", maxAge: 0 });
}

/** Reads the current session, sliding the idle window forward when still valid. */
export async function readSession(): Promise<SessionRecord | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await db
    .select({
      id: sessions.id,
      tenantId: sessions.tenantId,
      userId: sessions.userId,
      membershipId: sessions.membershipId,
      csrfSecret: sessions.csrfSecret,
      idleExpiresAt: sessions.idleExpiresAt,
      absoluteExpiresAt: sessions.absoluteExpiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const now = new Date();
  if (row.absoluteExpiresAt < now || row.idleExpiresAt < now) {
    await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, row.id));
    return null;
  }

  await db
    .update(sessions)
    .set({ idleExpiresAt: new Date(Date.now() + IDLE_MINUTES * 60_000) })
    .where(eq(sessions.id, row.id));

  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    membershipId: row.membershipId,
    csrfSecret: row.csrfSecret,
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
}

export async function revokeSessionsForMembership(membershipId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.membershipId, membershipId), isNull(sessions.revokedAt)));
}

export type SessionUser = {
  userId: string;
  email: string;
  fullName: string;
  role: string;
  membershipId: string;
  clientScope: string;
  isActive: boolean;
};

/** Resolves the human behind a session; throws when the membership was deactivated mid-session. */
export async function resolveSessionUser(session: SessionRecord): Promise<SessionUser> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      fullName: users.fullName,
      role: tenantMemberships.role,
      clientScope: tenantMemberships.clientScope,
      isActive: tenantMemberships.isActive,
      membershipId: tenantMemberships.id,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(and(eq(tenantMemberships.id, session.membershipId), eq(users.status, "active")))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) {
    await revokeSession(session.id);
    throw new Error("SESSION_MEMBERSHIP_INACTIVE");
  }
  return {
    userId: row.userId,
    email: row.email,
    fullName: row.fullName,
    role: row.role,
    membershipId: row.membershipId,
    clientScope: row.clientScope,
    isActive: row.isActive,
  };
}

export async function purgeExpiredSessions(): Promise<number> {
  const result = await db.execute<{ count: string }>(sql`
    with removed as (
      delete from sessions
      where absolute_expires_at < now() or revoked_at < now() - interval '30 days'
      returning 1
    ) select count(*)::text as count from removed
  `);
  return Number(result.rows[0]?.count ?? 0);
}

// Re-exported so callers building queries can express "session still live" without duplicating logic.
export const liveSessionCondition = and(isNull(sessions.revokedAt), gt(sessions.absoluteExpiresAt, new Date()));
