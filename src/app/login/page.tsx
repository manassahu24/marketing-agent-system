"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { login } from "@/lib/client/api";

type BootstrapInfo = { ownerEmail: string; tenantCount: number; created: boolean; generatedPassword?: string };

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("admin@m-automations.local");
  const [password, setPassword] = useState("");
  const [bootstrap, setBootstrap] = useState<BootstrapInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Provisions the workspace on first load and, in local mode only, surfaces the one-time owner
  // credential so the reviewer does not have to read server logs.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/bootstrap", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!cancelled && payload?.ok) {
          setBootstrap(payload.data as BootstrapInfo);
          if (payload.data?.generatedPassword) setPassword(payload.data.generatedPassword);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await login(email.trim(), password);
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setPending(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-9rem)] max-w-md flex-col justify-center px-4">
      <div className="card p-6 sm:p-8">
        <h1 className="text-xl font-bold tracking-tight">Sign in</h1>
        <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">
          M Automations AI Marketing OS · internal agency workspace
        </p>

        <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
          <label className="block">
            <span className="text-[12px] font-semibold text-[var(--text-muted)]">Work email</span>
            <input
              type="email"
              name="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-[14px] outline-none focus:border-[var(--brand)]"
            />
          </label>

          <label className="block">
            <span className="text-[12px] font-semibold text-[var(--text-muted)]">Password</span>
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-[14px] outline-none focus:border-[var(--brand)]"
            />
          </label>

          {error ? (
            <p role="alert" className="rounded-lg border border-[#fecdca] bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-[var(--brand)] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
          >
            {pending ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <div className="mt-6 border-t pt-4 text-[12px] leading-relaxed text-[var(--text-faint)]">
          <p className="font-semibold text-[var(--text-muted)]">Local development</p>
          {bootstrap?.generatedPassword ? (
            <p className="mt-1 rounded-lg border border-[#abefc6] bg-[var(--success-soft)] px-3 py-2 text-[var(--success)]">
              First run: workspace provisioned ({bootstrap.tenantCount} tenant). Owner credential{" "}
              <code className="kbd">{bootstrap.ownerEmail}</code> filled in from the one-time generated password.
              Set <code className="kbd">SEED_ADMIN_PASSWORD</code> to control it yourself.
            </p>
          ) : (
            <p className="mt-1">
              Bootstrap creates the internal agency tenant on first load. The owner password comes from{" "}
              <code className="kbd">SEED_ADMIN_PASSWORD</code>; when unset, a one-time password is generated and
              shown only on this screen. Demo role accounts are invited-only until accepted.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
