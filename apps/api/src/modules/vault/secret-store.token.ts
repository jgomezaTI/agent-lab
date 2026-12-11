import type { VaultBackend } from "@agentlab/contracts/integrations";
import type { SealedSecret } from "./vault.token.js";

/** Injection token for the configured secret store (selected by `VAULT_BACKEND`). */
export const SECRET_STORE_PORT = Symbol("SECRET_STORE_PORT");

/** One version of one tenant secret. `secretKeyPath` is the stored (reads) or derived (writes) location. */
export interface SecretLocation {
  readonly customerId: string;
  readonly customerSlug: string;
  readonly secretRefId: string;
  readonly name: string;
  readonly version: number;
  readonly secretKeyPath: string;
  /** User id or `system:*`, recorded on a prefix violation. */
  readonly actorId: string;
}

export type NewSecretLocation = Pick<SecretLocation, "customerId" | "customerSlug" | "secretRefId" | "name">;

/**
 * Where secret values live. `local_dev_encrypted` returns the AES-GCM ciphertext for `secret_versions`;
 * the AWS stores keep the value in SSM / Secrets Manager and return null (nothing at rest in PostgreSQL).
 */
export interface SecretStorePort {
  readonly backend: VaultBackend;
  locate(location: NewSecretLocation): string;
  write(location: SecretLocation, value: string): Promise<SealedSecret | null>;
  read(location: SecretLocation, sealed: SealedSecret | null): Promise<string>;
  ping(): Promise<boolean>;
}
