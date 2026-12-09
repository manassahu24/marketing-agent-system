/**
 * Structured logger with mandatory secret redaction (docs/SECURITY.md §5, §9).
 *
 * Never log: credentials, tokens, cookies, raw provider payloads containing PII.
 * `redact()` removes sensitive *keys* entirely and masks values that look like secrets
 * even under an unexpected key name, so a mistake upstream cannot leak material.
 */

const SENSITIVE_KEYS = [
  "authorization",
  "cookie",
  "set-cookie",
  "password",
  "password_hash",
  "passwordhash",
  "secret",
  "secret_ciphertext",
  "client_secret",
  "api_key",
  "apikey",
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "csrf_secret",
  "csrf",
  "session_token",
  "invite_token",
  "mfa_secret",
  "private_key",
  "credentials",
];

const SECRET_VALUE_PATTERNS: RegExp[] = [
  /^sk-[a-z0-9]{8,}$/i,
  /^eyJ[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}/i, // JWT
  /^Bearer\s+/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /^\$argon2(id|i)/,
  /^[A-Za-z0-9+/]{40,}={0,2}$/, // long base64 blobs
];

function mask(value: string): string {
  if (value.length <= 8) return "[redacted]";
  return `${value.slice(0, 4)}…${value.slice(-4)} [redacted]`;
}

function looksSecret(value: string): boolean {
  return SECRET_VALUE_PATTERNS.some((re) => re.test(value));
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[depth-limit]";
  if (typeof value === "string") return looksSecret(value) ? mask(value) : value;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.includes(key.toLowerCase())) {
      out[key] = "[redacted]";
      continue;
    }
    out[key] = redact(val, depth + 1);
  }
  return out;
}

type Level = "debug" | "info" | "warn" | "error";
const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function currentThreshold(): number {
  const configured = (process.env.LOG_LEVEL ?? "info").toLowerCase() as Level;
  return LEVELS[configured] ?? LEVELS.info;
}

function emit(level: Level, message: string, context?: Record<string, unknown>) {
  if (LEVELS[level] < currentThreshold()) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(context ? (redact(context) as Record<string, unknown>) : {}),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => emit("debug", message, context),
  info: (message: string, context?: Record<string, unknown>) => emit("info", message, context),
  warn: (message: string, context?: Record<string, unknown>) => emit("warn", message, context),
  error: (message: string, context?: Record<string, unknown>) => emit("error", message, context),
  redact,
};
