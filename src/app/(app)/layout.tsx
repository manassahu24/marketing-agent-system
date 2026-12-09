import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { optionalActor } from "@/server/session-guard";
import { logoutAction } from "@/server/actions";
import { can } from "@/server/permissions";

const navigation = [
  { href: "/", label: "Agency dashboard", capability: "client.read" },
  { href: "/clients", label: "Clients", capability: "client.read" },
  { href: "/activity", label: "Activity log", capability: "audit.read" },
  { href: "/settings/users", label: "Users & permissions", capability: "user.manage" },
];

const upcoming = [
  { label: "Agent control centre", phase: "Phase 2", href: "/docs/IMPLEMENTATION_ROADMAP" },
  { label: "Approval centre", phase: "Phase 2", href: "/docs/AGENT_WORKFLOWS" },
  { label: "SEO management", phase: "Phase 3", href: "/docs/AGENT_WORKFLOWS" },
  { label: "Campaigns", phase: "Phase 3", href: "/docs/INTEGRATIONS" },
  { label: "Content calendar", phase: "Phase 4", href: "/docs/AGENT_WORKFLOWS" },
  { label: "Analytics & reports", phase: "Phase 5", href: "/docs/IMPLEMENTATION_ROADMAP" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const actor = await optionalActor();
  if (!actor) redirect("/login");

  return (
    <div className="mx-auto flex max-w-7xl gap-6 px-4 py-6 sm:px-6">
      <aside className="hidden w-56 shrink-0 lg:block">
        <div className="sticky top-20 space-y-5">
          <div className="card p-3">
            <p className="px-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-faint)]">
              Workspace
            </p>
            <nav className="mt-2 space-y-0.5">
              {navigation
                .filter((item) => can(actor, item.capability))
                .map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="block rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                  >
                    {item.label}
                  </Link>
                ))}
            </nav>
          </div>

          <div className="card p-3">
            <p className="px-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-faint)]">
              Coming in later phases
            </p>
            <ul className="mt-2 space-y-1 px-1">
              {upcoming.map((item) => (
                <li key={item.label}>
                  <Link href={item.href} className="md-link block text-[12.5px] text-[var(--text-faint)]">
                    {item.label}
                  </Link>
                  <span className="text-[10.5px] text-[var(--text-faint)]">{item.phase}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 px-1 text-[11px] text-[var(--text-faint)]">
              Deliberately not built yet — see the roadmap rather than a placeholder screen.
            </p>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="mb-4 flex items-center gap-3 lg:hidden">
          <nav className="flex flex-wrap gap-2">
            {navigation
              .filter((item) => can(actor, item.capability))
              .map((item) => (
                <Link key={item.href} href={item.href} className="badge">
                  {item.label}
                </Link>
              ))}
          </nav>
        </div>
        {children}
      </div>

      <div className="hidden w-52 shrink-0 xl:block">
        <div className="card sticky top-20 p-3">
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-faint)]">Signed in</p>
          <p className="mt-1 text-[13px] font-semibold">{actor.role}</p>
          <p className="text-[11.5px] text-[var(--text-faint)]">
            {actor.clientScope === "subset" ? "scoped to selected clients" : "all clients in tenant"}
          </p>
          <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
            {actor.capabilities.size} capabilities granted
          </p>
          <form action={logoutAction} className="mt-3">
            <button
              type="submit"
              className="w-full rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition hover:bg-[var(--surface-muted)]"
            >
              Sign out
            </button>
          </form>
          <Link href="/docs" className="md-link mt-3 block text-[12px]">
            Documentation
          </Link>
        </div>
      </div>
    </div>
  );
}
