/**
 * Pure avatar model (spec 021 FR-014): deterministic initials and colour bucket for a name, and the
 * opaque-actor check that selects the neutral avatar. No DOM, no randomness.
 */

/** Number of avatar colour buckets (tokens --avatar-1 … --avatar-8). */
export const AVATAR_BUCKETS = 8;

const FNV_OFFSET_BASIS = 0x81_1c_9d_c5;
const FNV_PRIME = 0x01_00_01_93;
const INITIALS_LENGTH = 2;
const SEPARATORS = /[._\-\s]+/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ANONYMOUS = "anonymous";

function normalize(name: string): string {
  return name.trim().replace(/\s+/gu, " ").toLowerCase();
}

/** Two upper-case letters: the first letter of the first two parts, or the first two letters of a single part. */
export function initials(name: string): string {
  const parts = name.trim().split(SEPARATORS).filter((part) => part !== "");
  const [first = "", second] = parts;
  const letters = second === undefined ? first.slice(0, INITIALS_LENGTH) : (first[0] ?? "") + (second[0] ?? "");
  return letters.toLocaleUpperCase("es-CL");
}

/** FNV-1a (32 bit) over the lower-cased, whitespace-normalized name, modulo the bucket count: 0 … 7. */
export function avatarBucket(name: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (const char of normalize(name)) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash % AVATAR_BUCKETS;
}

/** Empty values, UUIDs and "anonymous" carry no readable name, so they get the neutral avatar. */
export function isOpaqueActor(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || UUID.test(trimmed) || trimmed.toLowerCase() === ANONYMOUS;
}

