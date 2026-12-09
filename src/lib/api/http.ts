/**
 * API envelope + route guard (docs/API_CONTRACTS.md §0).
 *
 * Every BFF route handler is wrapped by `route()`, which performs, in order:
 *   1. session resolution and ActorContext construction (tenant id comes from the session only)
 *   2. capability check (deny by default)
 *   3. CSRF check on mutations
 *   4. rate limiting
 *   5. zod validation of the request body
 *   6. handler execution inside the error envelope
 *
 * Services never read cookies or headers; they receive the ActorContext, which keeps them testable
 * and makes it impossible for a service to act outside the caller's tenant.
 */
import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { auditLog, clientScopes, rolePermissions } from "@/db/schema";
import { type Capability, isCapability, type Role } from "@/lib/capabilities";
import { logger } from "@/lib/logger";
import { clientIp, consumeRateLimit } from "@/lib/rate-limit";
import { readSession, resolveSessionUser, revokeSession } from "@/lib/auth/session";

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "TENANT_VIOLATION"
  | "BUDGET_CAP_EXCEEDED"
  | "APPROVAL_REQUIRED"
  | "INTEGRATION_NOT_CONFIGURED"
  | "INTERNAL";

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  TENANT_VIOLATION: 403,
  BUDGET_CAP_EXCEEDED: 409,
  APPROVAL_REQUIRED: 202,
  INTEGRATION_NOT_CONFIGURED: 409,
  INTERNAL: 500,
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown[];

  constructor(code: ErrorCode, message: string, details?: unknown[]) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export type ActorContext = {
  tenantId: string;
  userId: string;
  membershipId: string;
  role: Role;
  clientScope: "all" | "subset";
  /** null => every client in the tenant; otherwise the explicit allow-list. */
  allowedClientIds: string[] | null;
  capabilities: Set<Capability>;
  sessionId: string;
  requestId: string;
  ip: string;
};

export type RouteContext<P> = {
  request: NextRequest;
  actor: ActorContext;
  params: P;
  url: URL;
  body: unknown;
};

type RouteOptions = {
  capability?: Capability | Capability[];
  /** Mutations require the session CSRF secret unless a route opts out (login). */
  csrf?: boolean;
  rateLimit?: { key: string; limit: number; windowMs: number };
  body?: z.ZodTypeAny;
};

function newRequestId(): string {
  return `req_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

export function success<T>(
  data: T,
  meta?: Record<string, unknown>,
  init?: ResponseInit,
): NextResponse {
  return NextResponse.json({ ok: true, data, meta: meta ?? {} }, init);
}

export function failure(code: ErrorCode, message: string, details?: unknown[]): NextResponse {
  return NextResponse.json(
    { ok: false, error: { code, message, details: details ?? [], requestId: newRequestId() } },
    { status: STATUS_BY_CODE[code] },
  );
}

function parseRole(value: string): Role {
  const roles: Role[] = ["owner", "admin", "account_manager", "strategist", "creative", "analyst", "client", "auditor"];
  return roles.includes(value as Role) ? (value as Role) : "client";
}

/** Resolves the actor for the current session, including row-level client scopes and capabilities. */
export async function buildActor(request: Request): Promise<ActorContext> {
  const session = await readSession();
  if (!session) throw new ApiError("UNAUTHENTICATED", "No active session");

  const user = await resolveSessionUser(session);

  const scopeRows = await db
    .select({ clientId: clientScopes.clientId })
    .from(clientScopes)
    .where(eq(clientScopes.membershipId, session.membershipId));

  const grantRows = await db
    .select({ capability: rolePermissions.capability, allowed: rolePermissions.allowed })
    .from(rolePermissions)
    .where(and(eq(rolePermissions.tenantId, session.tenantId), eq(rolePermissions.role, user.role)));

  const capabilities = new Set<Capability>();
  for (const grant of grantRows) {
    if (grant.allowed && isCapability(grant.capability)) capabilities.add(grant.capability);
  }

  return {
    tenantId: session.tenantId,
    userId: user.userId,
    membershipId: user.membershipId,
    role: parseRole(user.role),
    clientScope: user.clientScope === "subset" ? "subset" : "all",
    allowedClientIds: user.clientScope === "subset" ? scopeRows.map((r) => r.clientId) : null,
    capabilities,
    sessionId: session.id,
    requestId: newRequestId(),
    ip: clientIp(request),
  };
}

/**
 * Minimal authorization subject: any caller that can present a role and its capability set.
 * Accepting a narrow type (rather than the full ActorContext) lets services, guards and tests share
 * the same checks without fabricating a request context.
 */
export type AuthorizationSubject = { role: Role; capabilities: Set<Capability> };

export function assertCapability(actor: AuthorizationSubject, capability: Capability): void {
  if (!actor.capabilities.has(capability)) {
    throw new ApiError("FORBIDDEN", `Missing capability: ${capability}`);
  }
}

export function assertCapabilityAny(actor: AuthorizationSubject, required: Capability[]): void {
  if (!required.some((capability) => actor.capabilities.has(capability))) {
    throw new ApiError("FORBIDDEN", `Missing one of: ${required.join(", ")}`);
  }
}

export async function writeAudit(
  actor: ActorContext | null,
  action: string,
  entityType: string | null,
  entityId: string | null,
  before: unknown,
  after: unknown,
  reason?: string,
): Promise<void> {
  await db.insert(auditLog).values({
    tenantId: actor?.tenantId ?? null,
    actorType: actor ? "user" : "system",
    actorId: actor?.userId ?? null,
    actorRole: actor?.role ?? null,
    action,
    entityType,
    entityId: entityId ?? null,
    before: (before ?? null) as never,
    after: (after ?? null) as never,
    reason: reason ?? null,
    ip: actor?.ip ?? null,
  });
}

export async function writeSystemAudit(
  tenantId: string | null,
  action: string,
  entityType: string | null,
  entityId: string | null,
  reason?: string,
): Promise<void> {
  await db.insert(auditLog).values({
    tenantId,
    actorType: "system",
    action,
    entityType,
    entityId: entityId ?? null,
    reason: reason ?? null,
  });
}

type Handler<P> = (ctx: RouteContext<P>) => Promise<NextResponse>;

export function route<P extends Record<string, string> = Record<string, never>>(
  options: RouteOptions,
  handler: Handler<P>,
) {
  return async function handle(
    request: NextRequest,
    context?: { params?: Promise<P> },
  ): Promise<NextResponse> {
    const url = new URL(request.url);
    const logBase = { method: request.method, path: url.pathname };

    try {
      const actor = await buildActor(request);

      if (options.capability) {
        const required = Array.isArray(options.capability) ? options.capability : [options.capability];
        assertCapabilityAny(actor, required);
      }

      if (options.csrf !== false && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
        const header = request.headers.get("x-csrf-token");
        const session = await readSession();
        if (!session || !header || header !== session.csrfSecret) {
          throw new ApiError("FORBIDDEN", "Invalid or missing CSRF token");
        }
      }

      if (options.rateLimit) {
        const result = await consumeRateLimit(
          `${options.rateLimit.key}:${actor.tenantId}:${actor.membershipId}`,
          options.rateLimit.limit,
          options.rateLimit.windowMs,
        );
        if (!result.allowed) {
          return NextResponse.json(
            {
              ok: false,
              error: { code: "RATE_LIMITED", message: "Too many requests", details: [], requestId: actor.requestId },
            },
            { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
          );
        }
      }

      let body: unknown = undefined;
      if (options.body) {
        const raw = await request.json().catch(() => undefined);
        const parsed = options.body.safeParse(raw);
        if (!parsed.success) {
          throw new ApiError("VALIDATION_ERROR", "Request body failed validation", parsed.error.issues);
        }
        body = parsed.data;
      }

      const params = context?.params ? await context.params : ({} as P);
      const response = await handler({ request, actor, params, url, body });
      logger.info("api.request", { ...logBase, requestId: actor.requestId, role: actor.role });
      return response;
    } catch (error) {
      if (error instanceof ApiError) {
        logger.warn("api.rejected", { ...logBase, code: error.code, message: error.message });
        return failure(error.code, error.message, error.details);
      }
      if (error instanceof Error && error.message === "SESSION_MEMBERSHIP_INACTIVE") {
        return failure("UNAUTHENTICATED", "Membership is no longer active");
      }
      logger.error("api.error", { ...logBase, err: error instanceof Error ? error.message : "unknown" });
      return failure("INTERNAL", "Unexpected server error");
    }
  };
}

/** Shared logout helper. */
export async function endSession(): Promise<void> {
  const session = await readSession();
  if (session) await revokeSession(session.id);
}
