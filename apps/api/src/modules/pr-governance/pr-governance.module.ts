import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { McpCatalogModule } from "../mcp-catalog/index.js";
import { McpFactoryModule } from "../mcp-factory/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { GitHubHosting } from "./github-hosting.service.js";
import { PrGovernanceController } from "./pr-governance.controller.js";
import { PrGovernanceRepository } from "./pr-governance.repository.js";
import { PrGovernanceService } from "./pr-governance.service.js";
import { BRANCH_NAMER, DefaultBranchNamer, GIT_HOSTING_PORT } from "./pr-governance.token.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuditModule, AuthzModule, McpCatalogModule, McpFactoryModule],
  controllers: [PrGovernanceController],
  providers: [
    PrGovernanceRepository,
    PrGovernanceService,
    { provide: GIT_HOSTING_PORT, useClass: GitHubHosting },
    { provide: BRANCH_NAMER, useClass: DefaultBranchNamer },
  ],
})
export class PrGovernanceModule {
  readonly label = "pr-governance";
}
