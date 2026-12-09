import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { tenantMemberships, users } from "@/db/schema";
import { failure, success, writeSystemAudit } from "@/lib/api/http";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { ensureBootstrap } from "@/server/bootstrap";
import { defaultGrants, type Role } from "@/lib/capabilities";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z.string().trim().min(3).max(200).email(),
  password: z.string().min(1).max(200),
});

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;

/**
 * POST /api/v1/auth/login
 * Rate limited per IP+email, lockout after 5 failures, uniform failure response so account
 * existence is never disclosed (docs/SECURITY.md §2).
 */
export async function POST(request: Request): Promise<NextResponse> {
  await ensureBootstrap();

  const ip = clientIp(request);
  const raw = await request.json().catch(() => undefined);
  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) {
    return failure("VALIDATION_ERROR", "Email and password are required", parsed.error.issues);
  }

  const email = parsed.data.email.toLowerCase();
  const limit = await consumeRateLimit(`login:${ip}:${email}`, 5, 60_000);
  if (!limit.allowed) {
    await writeSystemAudit(null, "AUTH_RATE_LIMITED", "user", null, `ip=${ip}`);
    return NextResponse.json(
      { ok: false, error: { code: "RATE_LIMITED", message: "Too many login attempts", details: [] } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const userRows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = userRows[0];
  const invalidCredentials = () => failure("UNAUTHENTICATED", "Invalid email or password");

  if (!user || !user.passwordHash || user.status !== "active") {
    await writeSystemAudit(null, "AUTH_FAILED", "user", user?.id ?? null, "unknown-credentials");
    return invalidCredentials();
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return failure("RATE_LIMITED", "Account temporarily locked after failed attempts");
  }

  const valid = await verifyPassword(user.passwordHash, parsed.data.password);
  if (!valid) {
    const failedCount = user.failedLoginCount + 1;
    const locked = failedCount >= MAX_FAILED_LOGINS;
    await db
      .update(users)
      .set({
        failedLoginCount: failedCount,
        lockedUntil: locked ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));
    await writeSystemAudit(null, "AUTH_FAILED", "user", user.id, locked ? "account-locked" : "bad-password");
    logger.warn("auth.failed", { email });
    return invalidCredentials();
  }

  const membershipRows = await db
    .select()
    .from(tenantMemberships)
    .where(and(eq(tenantMemberships.userId, user.id), eq(tenantMemberships.isActive, true)))
    .limit(1);

  const membership = membershipRows[0];
  if (!membership) {
    logger.warn("auth.login_without_membership", { userId: user.id });
    return failure("FORBIDDEN", "No active membership for this account");
  }

  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, user.id));

  const session = await createSession({
    tenantId: membership.tenantId,
    userId: user.id,
    membershipId: membership.id,
    ip,
    userAgent: request.headers.get("user-agent"),
  });
  await setSessionCookie(session.token, session.expiresAt, session.csrfSecret);
  await writeSystemAudit(membership.tenantId, "AUTH_LOGIN", "user", user.id, "password");

  const role = membership.role as Role;
  return success({
    user: { id: user.id, email: user.email, fullName: user.fullName },
    membership: {
      id: membership.id,
      role,
      clientScope: membership.clientScope,
    },
    capabilities: defaultGrants(role),
    csrfToken: session.csrfSecret,
  });
}
