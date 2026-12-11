import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { VaultBackend } from "@agentlab/contracts/integrations";
import { AuthzModule } from "../authz/index.js";
import { AwsSecretsModule } from "../aws-secrets/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { AwsVaultStore } from "./aws-vault-store.service.js";
import { LocalSecretStore } from "./local-secret-store.service.js";
import { SecretBindingRegistry } from "./secret-bindings.service.js";
import { SECRET_STORE_PORT, type SecretStorePort } from "./secret-store.token.js";
import { LocalEncryptedVault } from "./vault-cipher.service.js";
import { VaultController } from "./vault.controller.js";
import { VaultRepository } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";
import { SECRET_VAULT_PORT } from "./vault.token.js";

/** `VAULT_BACKEND` picks the store once at boot; production cannot reach `local_dev_encrypted` (env fails closed). */
export function storeFor(config: ConfigService, local: LocalSecretStore, aws: AwsVaultStore): SecretStorePort {
  const backend = config.get<VaultBackend>("VAULT_BACKEND") ?? "local_dev_encrypted";
  return backend === "local_dev_encrypted" ? local : aws;
}

@Module({
  imports: [PrismaModule, PlatformModule, AuthzModule, AwsSecretsModule],
  controllers: [VaultController],
  providers: [
    VaultRepository,
    VaultService,
    SecretBindingRegistry,
    LocalSecretStore,
    AwsVaultStore,
    { provide: SECRET_VAULT_PORT, useClass: LocalEncryptedVault },
    { provide: SECRET_STORE_PORT, inject: [ConfigService, LocalSecretStore, AwsVaultStore], useFactory: storeFor },
  ],
  exports: [VaultService, SecretBindingRegistry],
})
export class VaultModule {
  readonly label = "vault";
}
