import { clearSessionCookie, readSession, revokeSession } from "@/lib/auth/session";
import { success, writeSystemAudit } from "@/lib/api/http";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/logout — revokes the server-side session and clears the cookie. */
export async function POST(): Promise<NextResponse> {
  const session = await readSession();
  if (session) {
    await revokeSession(session.id);
    await writeSystemAudit(session.tenantId, "AUTH_LOGOUT", "user", session.userId, "explicit-logout");
  }
  await clearSessionCookie();
  return success({ loggedOut: true });
}
