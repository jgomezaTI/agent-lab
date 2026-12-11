import { createHash, timingSafeEqual } from "node:crypto";

const BEARER = /^Bearer ([\x21-\x7E]{1,512})$/;
const ACTOR = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/;
export const DEFAULT_ACTOR = "service:bearer";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export type BearerCheck = "ok" | "missing_token" | "invalid_token";

/**
 * Static bearer check: SHA-256 digests of equal length compared with `crypto.timingSafeEqual`, so neither the
 * length nor the content of the expected token leaks through timing. A malformed header still runs a compare.
 */
export function createBearerVerifier(expectedToken: string): (header: string | undefined) => BearerCheck {
  const expected = digest(expectedToken);
  return (header) => {
    if (header === undefined || header === "") return "missing_token";
    const candidate = BEARER.exec(header)?.[1] ?? "";
    const isMatch = timingSafeEqual(digest(candidate), expected);
    return isMatch && candidate !== "" ? "ok" : "invalid_token";
  };
}

/** Optional `X-Actor-Id` (who the agent acts for); masked in the audit line, defaulted when absent or malformed. */
export function actorFrom(header: string | string[] | undefined): string {
  return typeof header === "string" && ACTOR.test(header) ? header : DEFAULT_ACTOR;
}

/** Fixed-window counter held in a closure (bounded memory: one number per limiter, no per-IP map). */
export function createWindowLimiter(options: { limit: number; windowMs: number; now: () => number }): () => boolean {
  let windowStart = options.now();
  let used = 0;
  return () => {
    const current = options.now();
    if (current - windowStart >= options.windowMs) {
      windowStart = current;
      used = 0;
    }
    used += 1;
    return used <= options.limit;
  };
}
