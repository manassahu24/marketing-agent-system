import Link from "next/link";
import { can } from "@/server/permissions";
import { requireActor } from "@/server/session-guard";
import { listClients } from "@/server/services/clients";
import { CreateClientForm } from "@/components/CreateClientForm";

export const dynamic = "force-dynamic";

const statusTone: Record<string, string> = {
  active: "badge-ok",
  onboarding: "badge-warn",
  prospect: "badge",
  paused: "badge",
  archived: "badge-danger",
};

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const actor = await requireActor("client.read");
  const params = await searchParams;
  const page = Math.max(1, Number(params.page ?? 1));
  const result = await listClients(actor, { status: params.status, q: params.q, limit: 25, offset: (page - 1) * 25 });

  const filters = ["all", "onboarding", "active", "prospect", "paused", "archived"];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Clients</h1>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">
            {result.total} client{result.total === 1 ? "" : "s"} visible to the <strong>{actor.role}</strong> role
            {actor.clientScope === "subset" ? " (row-level scope applied)" : ""}.
          </p>
        </div>
        {can(actor, "client.write") ? <div className="ml-auto w-full max-w-sm"><CreateClientForm /></div> : null}
      </header>

      <div className="card p-3">
        <div className="flex flex-wrap items-center gap-2">
          {filters.map((filter) => {
            const active = (params.status ?? "all") === filter;
            const query = new URLSearchParams();
            if (filter !== "all") query.set("status", filter);
            if (params.q) query.set("q", params.q);
            return (
              <Link
                key={filter}
                href={`/clients${query.toString() ? `?${query.toString()}` : ""}`}
                className={`badge ${active ? "badge-brand" : ""}`}
              >
                {filter}
              </Link>
            );
          })}
        </div>
        <form className="mt-3 flex gap-2" action="/clients">
          {params.status && params.status !== "all" ? <input type="hidden" name="status" value={params.status} /> : null}
          <input
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Search name, industry or website"
            className="flex-1 rounded-lg border px-3 py-2 text-[13.5px] outline-none focus:border-[var(--brand)]"
          />
          <button type="submit" className="rounded-lg border px-3 py-2 text-[13px] font-semibold hover:bg-[var(--surface-muted)]">
            Search
          </button>
        </form>
      </div>

      <section className="card overflow-hidden">
        {result.items.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13.5px] text-[var(--text-muted)]">
            No clients match this filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="md-table">
              <thead>
                <tr>
                  <th className="md-cell">Client</th>
                  <th className="md-cell">Status</th>
                  <th className="md-cell">Industry</th>
                  <th className="md-cell">Currency</th>
                  <th className="md-cell">Website</th>
                  <th className="md-cell">Created</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((client) => (
                  <tr key={client.id}>
                    <td className="md-cell">
                      <Link href={`/clients/${client.id}`} className="text-[13.5px] font-semibold text-[var(--brand)] hover:underline">
                        {client.name}
                      </Link>
                    </td>
                    <td className="md-cell">
                      <span className={`badge ${statusTone[client.status] ?? "badge"}`}>{client.status}</span>
                    </td>
                    <td className="md-cell text-[13px] text-[var(--text-muted)]">{client.industry ?? "—"}</td>
                    <td className="md-cell text-[13px] text-[var(--text-muted)]">{client.displayCurrency}</td>
                    <td className="md-cell text-[12.5px] text-[var(--text-muted)]">
                      {client.websiteUrl ? (
                        <a href={client.websiteUrl} target="_blank" rel="noopener noreferrer nofollow" className="md-link">
                          {new URL(client.websiteUrl).hostname}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="md-cell text-[12px] text-[var(--text-faint)]">
                      {client.createdAt.slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {result.total > 25 ? (
        <div className="flex items-center gap-2 text-[13px]">
          {page > 1 ? (
            <Link href={`/clients?page=${page - 1}`} className="badge">
              ← Previous
            </Link>
          ) : null}
          <span className="text-[var(--text-faint)]">
            Page {page} of {Math.ceil(result.total / 25)}
          </span>
          {page * 25 < result.total ? (
            <Link href={`/clients?page=${page + 1}`} className="badge">
              Next →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
