import { createHash, timingSafeEqual } from "node:crypto";

/** Compared when the connection or its secret is unknown, so every failure path does the same work. */
const DUMMY_SECRET = "agentlab-webhook-secret-placeholder";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Constant-time check of the `X-AgentLab-Webhook-Secret` header against the connection's secret.
 * Both sides are hashed first (equal length for `timingSafeEqual`, no length leak); a missing header
 * or a missing expected secret still runs one comparison and then fails.
 */
export function webhookSecretMatches(provided: string | undefined, expected: string | null): boolean {
  const candidate = typeof provided === "string" ? provided : "";
  const reference = expected ?? DUMMY_SECRET;
  const isEqual = timingSafeEqual(digest(candidate), digest(reference));
  return isEqual && expected !== null && candidate.length > 0;
}

/** Truncated SHA-256 of the caller IP for the rejection audit (never the raw address). */
export function ipHash(ip: string | undefined): string {
  const HASH_HEX_LENGTH = 16;
  return createHash("sha256").update(ip ?? "unknown", "utf8").digest("hex").slice(0, HASH_HEX_LENGTH);
}
