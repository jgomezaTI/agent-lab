import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { ClientsModule } from "../clients/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { VaultModule } from "../vault/index.js";
import { GitHubProvisioningHttpService } from "./github-provisioning-http.service.js";
import { GitHubProvisioningService } from "./github-provisioning.service.js";
import { McpProvisioningAuditService } from "./mcp-provisioning-audit.service.js";
import { McpProvisioningSecretBindings } from "./mcp-provisioning-bindings.service.js";
import { McpProvisioningController } from "./mcp-provisioning.controller.js";
import { McpProvisioningRepository } from "./mcp-provisioning.repository.js";
import { McpProvisioningService } from "./mcp-provisioning.service.js";
import { GITHUB_PROVISIONING_PORT } from "./mcp-provisioning.token.js";
import { StarterBlueprintService } from "./starter-blueprint.service.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuditModule, AuthzModule, ClientsModule, VaultModule],
  controllers: [McpProvisioningController],
  providers: [
    McpProvisioningRepository,
    McpProvisioningAuditService,
    McpProvisioningSecretBindings,
    StarterBlueprintService,
    GitHubProvisioningHttpService,
    GitHubProvisioningService,
    { provide: GITHUB_PROVISIONING_PORT, useExisting: GitHubProvisioningService },
    McpProvisioningService,
  ],
  exports: [McpProvisioningService, GITHUB_PROVISIONING_PORT],
})
export class McpProvisioningModule {
  readonly label = "mcp-provisioning";
}
