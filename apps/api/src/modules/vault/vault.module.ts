import { Module } from "@nestjs/common";
import { AuthzModule } from "../authz/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { LocalEncryptedVault } from "./vault-cipher.service.js";
import { VaultController } from "./vault.controller.js";
import { VaultRepository } from "./vault.repository.js";
import { VaultService } from "./vault.service.js";
import { SECRET_VAULT_PORT } from "./vault.token.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuthzModule],
  controllers: [VaultController],
  providers: [VaultRepository, VaultService, { provide: SECRET_VAULT_PORT, useClass: LocalEncryptedVault }],
  exports: [VaultService],
})
export class VaultModule {
  readonly label = "vault";
}
