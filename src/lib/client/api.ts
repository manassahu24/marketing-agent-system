"use client";

/**
 * Browser API client (docs/API_CONTRACTS.md §0).
 * Sends the CSRF token from the readable cookie on every mutation; never handles credentials itself.
 */

export type ApiEnvelope<T> = { ok: true; data: T; meta: Record<string, unknown> };
export type ApiErrorEnvelope = { ok: false; error: { code: string; message: string; details: unknown[] } };

function readCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)ma_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

export async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<ApiEnvelope<T>> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) headers["X-CSRF-Token"] = readCsrfToken();

  const response = await fetch(path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    credentials: "same-origin",
  });

  const payload = (await response.json().catch(() => null)) as ApiEnvelope<T> | ApiErrorEnvelope | null;
  if (!payload) {
    throw new Error(`Request failed with status ${response.status}`);
  }
  if (!payload.ok) {
    const error = payload as ApiErrorEnvelope;
    throw new Error(error.error?.message ?? `Request failed (${error.error?.code ?? response.status})`);
  }
  return payload as ApiEnvelope<T>;
}

export async function login(email: string, password: string) {
  const response = await fetch("/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email, password }),
    credentials: "same-origin",
  });
  const payload = await response.json().catch(() => null);
  if (!payload?.ok) {
    throw new Error(payload?.error?.message ?? "Login failed");
  }
  return payload.data as { csrfToken: string; capabilities: string[]; membership: { role: string } };
}
