import { Injectable } from "@nestjs/common";
import type { VaultBackend } from "@agentlab/contracts/integrations";
import { AwsSecretStore } from "../aws-secrets/index.js";
import type { NewSecretLocation, SecretLocation, SecretStorePort } from "./secret-store.token.js";
import type { SealedSecret } from "./vault.token.js";

/** Vault port over the AWS store: no ciphertext row, the value lives only in SSM / Secrets Manager. */
@Injectable()
export class AwsVaultStore implements SecretStorePort {
  constructor(private readonly aws: AwsSecretStore) {}

  get backend(): VaultBackend {
    return this.aws.backend;
  }

  locate(location: NewSecretLocation): string {
    return this.aws.locate(location);
  }

  async write(location: SecretLocation, value: string): Promise<SealedSecret | null> {
    await this.aws.write(location, value);
    return null;
  }

  read(location: SecretLocation): Promise<string> {
    return this.aws.read(location);
  }

  ping(): Promise<boolean> {
    return this.aws.ping();
  }
}
