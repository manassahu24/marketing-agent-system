import { success } from "@/lib/api/http";
import { ensureBootstrap } from "@/server/bootstrap";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/bootstrap — idempotent first-run provisioning.
 *
 * Creates the internal agency tenant, memberships, the capability matrix and demo clients when the
 * database is empty. Public by design: without a session there is no tenant context, and the only
 * sensitive value it can return is a generated owner password, which it does exactly once and never
 * when the environment is production (docs/SECURITY.md §2, §5).
 */
export async function GET(): Promise<NextResponse> {
  try {
    const result = await ensureBootstrap();
    return success({
      created: result.created,
      tenantCount: result.tenantCount,
      tenantSlug: result.tenantSlug,
      ownerEmail: result.ownerEmail,
      // Omitted entirely rather than sent as null, so a client cannot mistake "no credential".
      ...(result.generatedPassword ? { generatedPassword: result.generatedPassword } : {}),
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "INTERNAL",
          message: error instanceof Error ? error.message : "bootstrap failed",
          details: [],
        },
      },
      { status: 500 },
    );
  }
}
