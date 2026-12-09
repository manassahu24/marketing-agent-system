/**
 * Password hashing — Argon2id (docs/SECURITY.md §2).
 *
 * `@node-rs/argon2` ships prebuilt N-API binaries, so no compiler toolchain is needed in the
 * sandbox. Parameters follow OWASP's Argon2id guidance (m = 64 MiB, t = 3, p = 1).
 * The stored string is the full PHC format, which embeds the parameters and salt, so a future
 * parameter change can be detected on verify and the hash re-encrypted transparently.
 */
import { hash, verify } from "@node-rs/argon2";

// `Algorithm` is an ambient const enum and cannot be referenced with isolatedModules enabled;
// @node-rs/argon2 defaults to Argon2id, which is what we require (asserted by tests).
const ARGON2_OPTIONS = {
  // NOTE: @node-rs/argon2 v2 names this option `memoryCost` (not `memorySize`). Using the wrong
  // name is silently ignored and would fall back to the 19 MiB default, so the PHC output is
  // asserted in tests to confirm the requested parameters actually took effect.
  memoryCost: 65536, // KiB => 64 MiB
  timeCost: 3,
  parallelism: 1,
};

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(hashValue: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashValue, plain, ARGON2_OPTIONS);
  } catch {
    // Malformed hash, unknown algorithm or wrong parameters: treat as a failed credential check
    // without leaking the reason to the caller.
    return false;
  }
}

/** Constant-time comparison for non-password tokens (CSRF secret, service token). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    // Still perform a comparison so response time does not reveal length mismatch.
    let drift = a.length ^ b.length;
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      drift |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    }
    return drift === 0 && a.length === b.length;
  }
  let result = 0;
  for (let i = 0; i < a.length; i += 1) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
