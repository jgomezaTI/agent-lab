import { createCipheriv, createDecipheriv } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import { SystemIdGenerator } from "../platform/index.js";
import type { SealedSecret, SecretVaultPort } from "./vault.token.js";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** AES-256-GCM with a random 12-byte IV per version. Plaintext only exists in memory. */
@Injectable()
export class LocalEncryptedVault implements SecretVaultPort {
  constructor(
    private readonly config: ConfigService,
    private readonly ids: SystemIdGenerator,
  ) {}

  seal(plaintext: string, aad: string): SealedSecret {
    const iv = this.ids.bytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key(), iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return { ciphertext, iv, authTag: cipher.getAuthTag() };
  }

  /** Rejects truncated tags and non-12-byte IVs before decrypting. */
  open(sealed: SealedSecret, aad: string): string {
    if (sealed.iv.length !== IV_BYTES || sealed.authTag.length !== TAG_BYTES) throw new Error("vault_sealed_shape");
    const decipher = createDecipheriv(ALGORITHM, this.key(), sealed.iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(sealed.authTag);
    return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString("utf8");
  }

  private key(): Buffer {
    return Buffer.from(configString(this.config, "VAULT_MASTER_KEY"), "hex");
  }
}
