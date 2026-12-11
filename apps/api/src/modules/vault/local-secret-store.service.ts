import { Inject, Injectable } from "@nestjs/common";
import type { VaultBackend } from "@agentlab/contracts/integrations";
import type { NewSecretLocation, SecretLocation, SecretStorePort } from "./secret-store.token.js";
import { SECRET_VAULT_PORT, secretAad, type SealedSecret, type SecretVaultPort } from "./vault.token.js";

/** 014 behaviour: ciphertext rows in PostgreSQL sealed with the local AES-256-GCM key (development only). */
@Injectable()
export class LocalSecretStore implements SecretStorePort {
  readonly backend: VaultBackend = "local_dev_encrypted";

  constructor(@Inject(SECRET_VAULT_PORT) private readonly cipher: SecretVaultPort) {}

  locate(location: NewSecretLocation): string {
    return `local://${location.customerId}/${location.name}`;
  }

  write(location: SecretLocation, value: string): Promise<SealedSecret | null> {
    return Promise.resolve(this.cipher.seal(value, secretAad(location.customerId, location.secretRefId, location.version)));
  }

  read(location: SecretLocation, sealed: SealedSecret | null): Promise<string> {
    if (sealed === null) return Promise.reject(new Error("vault_version_missing"));
    return Promise.resolve(this.cipher.open(sealed, secretAad(location.customerId, location.secretRefId, location.version)));
  }

  ping(): Promise<boolean> {
    return Promise.resolve(true);
  }
}
