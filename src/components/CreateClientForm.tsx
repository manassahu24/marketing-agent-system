"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client/api";

type Created = { id: string; slug: string };

/** Client creation form — posts to the guarded BFF endpoint and redirects into the workspace. */
export function CreateClientForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [industry, setIndustry] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [businessDescription, setBusinessDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const response = await apiFetch<Created>("/api/v1/clients", {
        method: "POST",
        body: {
          name: name.trim(),
          ...(industry.trim() ? { industry: industry.trim() } : {}),
          ...(websiteUrl.trim() ? { websiteUrl: websiteUrl.trim() } : {}),
          ...(businessDescription.trim() ? { businessDescription: businessDescription.trim() } : {}),
        },
      });
      setOpen(false);
      setName("");
      setIndustry("");
      setWebsiteUrl("");
      setBusinessDescription("");
      router.push(`/clients/${response.data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create client");
    } finally {
      setPending(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-semibold text-white transition hover:opacity-90"
      >
        + New client
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="card space-y-3 p-4">
      <p className="text-[13px] font-semibold">New client</p>
      <input
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Client name"
        className="w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none focus:border-[var(--brand)]"
      />
      <input
        value={industry}
        onChange={(event) => setIndustry(event.target.value)}
        placeholder="Industry (optional)"
        className="w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none focus:border-[var(--brand)]"
      />
      <input
        value={websiteUrl}
        onChange={(event) => setWebsiteUrl(event.target.value)}
        placeholder="https://website (optional)"
        className="w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none focus:border-[var(--brand)]"
      />
      <textarea
        value={businessDescription}
        onChange={(event) => setBusinessDescription(event.target.value)}
        placeholder="What the business does (optional)"
        rows={2}
        className="w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none focus:border-[var(--brand)]"
      />
      {error ? <p className="text-[12.5px] text-[var(--danger)]">{error}</p> : null}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-60"
        >
          {pending ? "Creating…" : "Create client"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold hover:bg-[var(--surface-muted)]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
