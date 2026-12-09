"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { CSRF_COOKIE, clearSessionCookie, readSession, revokeSession } from "@/lib/auth/session";
import { writeSystemAudit } from "@/lib/api/http";

/** Server Action: sign out. Revokes the server-side session and clears both cookies. */
export async function logoutAction(): Promise<void> {
  const session = await readSession();
  if (session) {
    await revokeSession(session.id);
    await writeSystemAudit(session.tenantId, "AUTH_LOGOUT", "user", session.userId, "shell-sign-out");
  }
  const store = await cookies();
  store.get(CSRF_COOKIE); // touch the jar so the clear below applies to the active request
  await clearSessionCookie();
  redirect("/login");
}
