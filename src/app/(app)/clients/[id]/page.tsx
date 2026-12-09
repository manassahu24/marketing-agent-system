import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiError } from "@/lib/api/http";
import { can } from "@/server/permissions";
import { requireActor } from "@/server/session-guard";
import { getOnboardingProgress } from "@/server/services/clients";
import { OnboardingEditor } from "@/components/OnboardingEditor";

export const dynamic = "force-dynamic";

export default async function ClientWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("client.read");
  const { id } = await params;

  let progress;
  try {
    progress = await getOnboardingProgress(actor, id);
  } catch (error) {
    // Out-of-scope and absent clients are indistinguishable by design (docs/SECURITY.md §4).
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const editable = can(actor, "client.write");

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end gap-3">
        <div>
          <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-faint)]">
            Client workspace
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{progress.client.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-muted)]">
            <span className={`badge ${progress.client.status === "active" ? "badge-ok" : "badge-warn"}`}>
              {progress.client.status}
            </span>
            <span>{progress.client.industry ?? "industry not set"}</span>
            {progress.client.websiteUrl ? (
              <a href={progress.client.websiteUrl} target="_blank" rel="noopener noreferrer nofollow" className="md-link">
                {progress.client.websiteUrl}
              </a>
            ) : null}
          </p>
        </div>
        <Link href="/clients" className="md-link ml-auto text-[13px]">
          ← All clients
        </Link>
      </header>

      <section className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-bold">Onboarding checklist</h2>
          <span className={`badge ${progress.ready ? "badge-ok" : "badge-warn"}`}>
            {progress.completeCount}/{progress.total} sections complete
          </span>
          {progress.ready ? <span className="badge badge-ok">ready for agent workflows</span> : null}
          {editable ? null : <span className="badge">read-only for your role</span>}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {progress.sections.map((section) => (
            <div key={section.key} className="card-muted flex items-center gap-2 px-3 py-2">
              <span className={`badge ${section.complete ? "badge-ok" : "badge-warn"}`}>
                {section.complete ? "✓" : "○"}
              </span>
              <span className="text-[13px] font-medium">{section.label}</span>
              <span className="ml-auto text-[11.5px] text-[var(--text-faint)]">{section.count}</span>
            </div>
          ))}
        </div>
      </section>

      {editable ? (
        <OnboardingEditor clientId={id} />
      ) : (
        <section className="card p-4 text-[13.5px] text-[var(--text-muted)]">
          Your role ({actor.role}) has read access to this workspace. Editing requires the{" "}
          <code className="kbd">client.write</code> capability, which is checked server-side on every request.
        </section>
      )}
    </div>
  );
}
