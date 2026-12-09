import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { buildActor, type ActorContext } from "@/lib/api/http";
import { ensureBootstrap } from "@/server/bootstrap";
import { can } from "@/server/permissions";

/**
 * Actor resolution for React Server Components.
 *
 * Server components run in the same trust domain as route handlers, so they resolve the actor and
 * call services directly (same ActorContext, same tenant scoping, same capability rules) instead of
 * making an HTTP call to themselves. This is a deliberate, documented deviation — see
 * docs/DECISIONS.md ADR-016 — and it does not weaken isolation: every service call still receives
 * the actor and is still scoped to `actor.tenantId`.
 */
export async function requireActor(capability?: string): Promise<ActorContext> {
  await ensureBootstrap();
  const requestHeaders = await headers();
  const actor = await buildActor(
    new Request("http://local", { headers: requestHeaders as unknown as Record<string, string> }),
  );
  if (capability && !can(actor, capability)) redirect("/forbidden");
  return actor;
}

export async function optionalActor(): Promise<ActorContext | null> {
  await ensureBootstrap();
  try {
    const requestHeaders = await headers();
    return await buildActor(
      new Request("http://local", { headers: requestHeaders as unknown as Record<string, string> }),
    );
  } catch {
    return null;
  }
}
