import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "M Automations · AI Marketing OS",
  description:
    "AI-powered digital marketing agency operating system — multi-tenant, agent-orchestrated, approval-gated.",
};

export const dynamic = "force-dynamic";

const nav = [
  { href: "/phase-0", label: "Phase 0 review" },
  { href: "/docs", label: "Documentation" },
  { href: "/docs/DECISIONS", label: "Decisions (ADR)" },
  { href: "/docs/IMPLEMENTATION_ROADMAP", label: "Roadmap" },
];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <header className="sticky top-0 z-20 border-b bg-white/90 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4 sm:px-6">
            <Link href="/phase-0" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--brand)] text-[13px] font-bold text-white">
                M
              </span>
              <span className="leading-tight">
                <span className="block text-[13px] font-bold tracking-tight">M AUTOMATIONS</span>
                <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-faint)]">
                  AI Marketing OS
                </span>
              </span>
            </Link>
            <nav className="ml-auto hidden items-center gap-1 md:flex">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <span className="badge badge-brand ml-auto md:ml-0">PHASE 0 · DESIGN APPROVED</span>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>

        <footer className="mt-12 border-t bg-white">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-[12px] text-[var(--text-faint)] sm:flex-row sm:items-center sm:px-6">
            <span>
              Phase 0 delivery · architecture review packet · 12 documents · 15 ADRs ·{" "}
              <Link href="/docs" className="md-link">
                read the docs
              </Link>
            </span>
            <span className="sm:ml-auto">
              Local-first · <code className="kbd">LLM_PROVIDER=mock</code> ·{" "}
              <code className="kbd">INTEGRATIONS_MODE=mock</code> · no paid services required
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
