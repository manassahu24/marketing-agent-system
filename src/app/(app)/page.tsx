import Link from "next/link";
import { can } from "@/server/permissions";
import { requireActor } from "@/server/session-guard";
import { tenantOverview } from "@/server/services/clients";
import { db } from "@/db";
import { auditLog } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const statusTone: Record<string, string> = {
  active: "badge-ok",
  onboarding: "badge-warn",
  prospect: "badge",
  paused: "badge",
  archived: "badge-danger",
};

export default async function DashboardPage() {
  const actor = await requireActor("client.read");
  const overview = await tenantOverview(actor);

  const activity = can(actor, "audit.read")
    ? await db
        .select({
          id: auditLog.id,
          action: auditLog.action,
          actorRole: auditLog.actorRole,
          entityType: auditLog.entityType,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, actor.tenantId)))
        .orderBy(desc(auditLog.createdAt))
        .limit(6)
    : [];

  const cards = [
    { label: "Clients", value: overview.clients.total_clients, note: `${overview.clients.onboarding_clients} onboarding` },
    { label: "Active clients", value: overview.clients.active_clients, note: `${overview.clients.archived_clients} archived` },
    {
      label: "Monthly budget under management",
      value: new Intl.NumberFormat("en-US", { style: "currency", currency: overview.currency, maximumFractionDigits: 0 }).format(
        overview.monthlyBudget,
      ),
      note: "sum of client channel caps",
    },
    { label: "Granted capabilities", value: actor.capabilities.size, note: `role: ${actor.role}` },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Agency dashboard</h1>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">
            Tenant-scoped portfolio view. Every figure below is filtered by your role and client scope.
          </p>
        </div>
        <Link
          href="/clients"
          className="ml-auto rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white transition hover:opacity-90"
        >
          Manage clients
        </Link>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="card p-4">
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
              {card.label}
            </p>
            <p className="mt-2 text-2xl font-bold tracking-tight">{card.value}</p>
            <p className="mt-1 text-[12px] text-[var(--text-faint)]">{card.note}</p>
          </div>
        ))}
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        <section className="card overflow-hidden lg:col-span-2">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <h2 className="text-[15px] font-bold">Clients</h2>
            <span className="badge">{overview.clients.total_clients}</span>
          </div>
          {overview.recentClients.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13.5px] text-[var(--text-muted)]">
              No clients yet. Create your first client to start onboarding.
            </div>
          ) : (
            <ul className="divide-y">
              {overview.recentClients.map((client) => (
                <li key={client.id}>
                  <Link href={`/clients/${client.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-[var(--surface-muted)]">
                    <span className="text-[14px] font-semibold">{client.name}</span>
                    <span className={`badge ${statusTone[client.status] ?? "badge"}`}>{client.status}</span>
                    <span className="ml-auto text-[12px] text-[var(--text-faint)]">
                      {client.industry ?? "industry not set"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-4">
          <h2 className="text-[15px] font-bold">Budget caps by client</h2>
          {overview.topBudgets.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">
              No budget caps configured. Caps are enforced server-side by the approval engine (Phase 2).
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {overview.topBudgets.map((row) => (
                <li key={`${row.client}-${row.channel}`} className="card-muted px-3 py-2">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-semibold">{row.client}</span>
                    <span>
                      {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(
                        row.monthlyCap,
                      )}
                    </span>
                  </div>
                  <span className="text-[11.5px] text-[var(--text-faint)]">{row.channel}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {can(actor, "audit.read") ? (
        <section className="card overflow-hidden">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <h2 className="text-[15px] font-bold">Recent audit activity</h2>
            <span className="badge">append-only</span>
            <Link href="/activity" className="md-link ml-auto text-[12.5px]">
              View all
            </Link>
          </div>
          {activity.length === 0 ? (
            <p className="px-4 py-6 text-[13.5px] text-[var(--text-muted)]">No audit entries yet.</p>
          ) : (
            <ul className="divide-y">
              {activity.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                  <span className="badge badge-brand">{entry.action}</span>
                  <span className="text-[var(--text-muted)]">{entry.entityType ?? "system"}</span>
                  <span className="ml-auto text-[11.5px] text-[var(--text-faint)]">
                    {entry.actorRole ?? "system"} · {entry.createdAt.toISOString().slice(0, 19).replace("T", " ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="card-muted p-4 text-[13px] text-[var(--text-muted)]">
        <p className="font-semibold text-[var(--text)]">Phase 1 scope</p>
        <p className="mt-1">
          This dashboard is backed by the live multi-tenant schema: tenants, memberships, role permissions, clients,
          onboarding context, knowledge base and an append-only audit trail. The orchestrator, agents and approval
          engine are Phase 2 — they are listed in the sidebar as roadmap links rather than placeholder screens.
        </p>
      </section>
    </div>
  );
}
