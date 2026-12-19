import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const DECIMAL_BASE = 10;
const TOTP_MODULO = DECIMAL_BASE ** TOTP_DIGITS;
const TOTP_SECRET_BYTES = 20;
const MILLISECONDS_PER_SECOND = 1000;
const COUNTER_BYTES = 8;
const BITS_PER_BYTE = 8;
const BITS_PER_BASE32_CHAR = 5;
const BASE32_MASK = 0x1f;
const BYTE_MASK = 0xff;
const HIGH_BIT_MASK = 0x7f;
const LOW_NIBBLE_MASK = 0x0f;
const SHIFT_BYTE_1 = 8;
const SHIFT_BYTE_2 = 16;
const SHIFT_BYTE_3 = 24;
const OFFSET_1 = 1;
const OFFSET_2 = 2;
const OFFSET_3 = 3;
const DEFAULT_WINDOW_STEPS = 1;
const CODE_PATTERN = /^\d{6}$/;

/** Encodes raw bytes into RFC 4648 Base32 (without padding). */
export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << BITS_PER_BYTE) | byte;
    bits += BITS_PER_BYTE;
    while (bits >= BITS_PER_BASE32_CHAR) {
      bits -= BITS_PER_BASE32_CHAR;
      output += BASE32_ALPHABET[(value >>> bits) & BASE32_MASK] ?? "";
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (BITS_PER_BASE32_CHAR - bits)) & BASE32_MASK] ?? "";
  }
  return output;
}

/** Decodes RFC 4648 Base32 text (case-insensitive, ignoring whitespace and '=' padding). */
export function decodeBase32(secret: string): Buffer | null {
  const cleaned = secret.toUpperCase().replace(/[\s=]+/g, "");
  if (cleaned.length === 0) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << BITS_PER_BASE32_CHAR) | index;
    bits += BITS_PER_BASE32_CHAR;
    if (bits >= BITS_PER_BYTE) {
      bits -= BITS_PER_BYTE;
      out.push((value >>> bits) & BYTE_MASK);
    }
  }
  return Buffer.from(out);
}

/** Generates a 160-bit Base32 TOTP secret using Node's CSPRNG. */
export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(TOTP_SECRET_BYTES));
}

function hotp(key: Buffer, counter: number): string {
  const buffer = Buffer.alloc(COUNTER_BYTES);
  buffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buffer).digest();
  const offset = (hmac[hmac.length - OFFSET_1] ?? 0) & LOW_NIBBLE_MASK;
  const binary =
    (((hmac[offset] ?? 0) & HIGH_BIT_MASK) << SHIFT_BYTE_3) |
    (((hmac[offset + OFFSET_1] ?? 0) & BYTE_MASK) << SHIFT_BYTE_2) |
    (((hmac[offset + OFFSET_2] ?? 0) & BYTE_MASK) << SHIFT_BYTE_1) |
    ((hmac[offset + OFFSET_3] ?? 0) & BYTE_MASK);
  return String(binary % TOTP_MODULO).padStart(TOTP_DIGITS, "0");
}

/** Computes the 6-digit RFC 6238 TOTP code for a given Base32 secret and timestamp (ms). */
export function generateTotpCode(secretBase32: string, timestampMs: number): string | null {
  const key = decodeBase32(secretBase32);
  if (key === null || key.length === 0) return null;
  const counter = Math.floor(timestampMs / MILLISECONDS_PER_SECOND / TOTP_STEP_SECONDS);
  return hotp(key, counter);
}

/** Verifies a 6-digit TOTP code against the current ±1 step window in constant time. */
export function verifyTotpCode(secretBase32: string, code: string, timestampMs: number): boolean {
  if (!CODE_PATTERN.test(code)) return false;
  const key = decodeBase32(secretBase32);
  if (key === null || key.length === 0) return false;
  const baseCounter = Math.floor(timestampMs / MILLISECONDS_PER_SECOND / TOTP_STEP_SECONDS);
  const presented = Buffer.from(code, "utf8");
  for (let delta = -DEFAULT_WINDOW_STEPS; delta <= DEFAULT_WINDOW_STEPS; delta += OFFSET_1) {
    const candidate = Buffer.from(hotp(key, baseCounter + delta), "utf8");
    if (candidate.length === presented.length && timingSafeEqual(candidate, presented)) {
      return true;
    }
  }
  return false;
}

/** Builds an otpauth://totp/ URI suitable for authenticator apps. */
export function totpOtpAuthUri(input: { readonly issuer: string; readonly accountName: string; readonly secret: string }): string {
  const label = encodeURIComponent(`${input.issuer}:${input.accountName}`);
  const issuer = encodeURIComponent(input.issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(input.secret)}&issuer=${issuer}&algorithm=SHA1&digits=${String(TOTP_DIGITS)}&period=${String(TOTP_STEP_SECONDS)}`;
}
