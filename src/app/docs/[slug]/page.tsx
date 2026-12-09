import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getDoc, listDocs } from "@/lib/docs";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const doc = await getDoc(slug);
  if (!doc) return { title: "Document not found" };
  return { title: `${doc.title} · M Automations AI Marketing OS`, description: doc.summary };
}

export default async function DocPage({ params }: Props) {
  const { slug } = await params;
  const [doc, all] = await Promise.all([getDoc(slug), listDocs()]);
  if (!doc) notFound();

  const index = all.findIndex((d) => d.slug === doc.slug);
  const prev = index > 0 ? all[index - 1] : null;
  const next = index >= 0 && index < all.length - 1 ? all[index + 1] : null;
  const approved = doc.status.toLowerCase().includes("approved");

  return (
    <div className="flex gap-8">
      <article className="min-w-0 flex-1">
        <nav className="mb-4 flex items-center gap-2 text-[12.5px] text-[var(--text-faint)]">
          <Link href="/docs" className="md-link">
            Documentation
          </Link>
          <span>/</span>
          <span className="font-medium text-[var(--text-muted)]">{doc.slug}.md</span>
        </nav>

        <div className="mb-5 flex flex-wrap items-center gap-2">
          <span className={`badge ${approved ? "badge-ok" : "badge-warn"}`}>{doc.status}</span>
          <span className="badge">{doc.group}</span>
          <span className="badge">Owner: {doc.owner}</span>
          <span className="badge">{doc.wordCount.toLocaleString()} words</span>
        </div>

        {doc.summary ? (
          <p className="mb-6 border-l-2 border-[var(--brand)] pl-4 text-[15px] leading-relaxed text-[var(--text-muted)]">
            {doc.summary}
          </p>
        ) : null}

        {/*
          The HTML below is produced exclusively by src/lib/markdown.ts, which HTML-escapes every
          input byte before applying inline formatting and restricts link protocols. There is no
          code path that renders unescaped user or provider content.
        */}
        <div className="md-body" dangerouslySetInnerHTML={{ __html: doc.html }} />

        <div className="mt-10 flex flex-col gap-2 border-t pt-5 sm:flex-row">
          {prev ? (
            <Link href={`/docs/${prev.slug}`} className="card-muted px-3 py-2 text-[13px] sm:w-1/2">
              ← {prev.slug}.md
            </Link>
          ) : (
            <span className="sm:w-1/2" />
          )}
          {next ? (
            <Link href={`/docs/${next.slug}`} className="card-muted px-3 py-2 text-right text-[13px] sm:ml-auto sm:w-1/2">
              {next.slug}.md →
            </Link>
          ) : null}
        </div>
      </article>

      <aside className="hidden w-60 shrink-0 xl:block">
        <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-xl border bg-white p-4">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-faint)]">
            On this page
          </h2>
          <ul className="mt-2 space-y-1">
            {doc.headings
              .filter((h) => h.level <= 3)
              .map((h) => (
                <li key={h.id} className={h.level === 3 ? "pl-3" : ""}>
                  <a
                    href={`#${h.id}`}
                    className={`block text-[12.5px] leading-snug ${
                      h.level === 2
                        ? "font-semibold text-[var(--text)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    {h.text}
                  </a>
                </li>
              ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
