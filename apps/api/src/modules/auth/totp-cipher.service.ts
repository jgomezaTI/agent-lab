import { createCipheriv, createDecipheriv, hkdfSync } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import { SystemIdGenerator } from "../platform/index.js";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const VAULT_KEY_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const ENVELOPE_VERSION = "v1";
const ENVELOPE_PARTS = 4;

interface ParsedEnvelope {
  readonly iv: Buffer;
  readonly tag: Buffer;
  readonly ciphertext: Buffer;
}

function parseEnvelope(envelope: string): ParsedEnvelope | null {
  const parts = envelope.split(":");
  if (parts.length !== ENVELOPE_PARTS || parts[0] !== ENVELOPE_VERSION) return null;
  const iv = Buffer.from(parts[1] ?? "", "base64url");
  const tag = Buffer.from(parts[2] ?? "", "base64url");
  const ciphertext = Buffer.from(parts[3] ?? "", "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length === 0) return null;
  return { iv, tag, ciphertext };
}

/**
 * Encrypts and decrypts TOTP secrets at rest with AES-256-GCM, a random 12-byte IV and per-user AAD.
 * Uses VAULT_MASTER_KEY when configured (same cipher and key as LocalEncryptedVault), or derives a
 * dedicated 256-bit key via HKDF-SHA256 from JWT_ACCESS_SECRET on AWS vault backends.
 */
@Injectable()
export class TotpCipherService {
  constructor(
    private readonly config: ConfigService,
    private readonly ids: SystemIdGenerator,
  ) {}

  seal(secretBase32: string, userId: string): string {
    const iv = this.ids.bytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key(), iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(this.aadFor(userId), "utf8"));
    const ciphertext = Buffer.concat([cipher.update(secretBase32, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [ENVELOPE_VERSION, iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(":");
  }

  open(envelope: string, userId: string): string | null {
    const parsed = parseEnvelope(envelope);
    if (parsed === null) return null;
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key(), parsed.iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(this.aadFor(userId), "utf8"));
      decipher.setAuthTag(parsed.tag);
      return Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]).toString("utf8");
    } catch (error) {
      Logger.warn({ event: "auth.totp_decrypt_failed", error: error instanceof Error ? error.name : "unknown" }, "TotpCipherService");
      return null;
    }
  }

  private aadFor(userId: string): string {
    return `totp-secret:${ENVELOPE_VERSION}:${userId}`;
  }

  private key(): Buffer {
    const masterHex = (this.config.get<string>("VAULT_MASTER_KEY") ?? "").trim();
    if (VAULT_KEY_HEX_PATTERN.test(masterHex)) {
      return Buffer.from(masterHex, "hex");
    }
    const derived = hkdfSync("sha256", configString(this.config, "JWT_ACCESS_SECRET"), "agentlab", "agentlab/totp-secret/v1", KEY_BYTES);
    return Buffer.from(derived);
  }
}
