import Link from "next/link";
import { listDocs } from "@/lib/docs";

export const dynamic = "force-dynamic";

export default async function DocsIndexPage() {
  const docs = await listDocs();
  const groups = Array.from(new Set(docs.map((d) => d.group)));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Documentation</h1>
        <p className="mt-1 text-[14px] text-[var(--text-muted)]">
          {docs.length} documents, {docs.reduce((sum, d) => sum + d.wordCount, 0).toLocaleString()} words.
          Maintained as implementation evolves; every doc carries a status banner.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        {groups.map((group) => (
          <section key={group} className="card overflow-hidden">
            <div className="border-b px-4 py-3">
              <h2 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--text-faint)]">
                {group}
              </h2>
            </div>
            <ul className="divide-y">
              {docs
                .filter((d) => d.group === group)
                .map((doc) => (
                  <li key={doc.slug}>
                    <Link
                      href={`/docs/${doc.slug}`}
                      className="flex flex-col gap-1 px-4 py-3 transition hover:bg-[var(--surface-muted)]"
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold">{doc.title}</span>
                        <span
                          className={`badge ${
                            doc.status.toLowerCase().includes("approved") ? "badge-ok" : "badge-warn"
                          }`}
                        >
                          {doc.status}
                        </span>
                      </span>
                      <span className="line-clamp-2 text-[13px] text-[var(--text-muted)]">
                        {doc.summary || "No summary line."}
                      </span>
                      <span className="text-[11.5px] text-[var(--text-faint)]">
                        {doc.slug}.md · {doc.wordCount.toLocaleString()} words · {doc.group}
                      </span>
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
