import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { ClientsModule } from "../clients/index.js";
import { McpCatalogModule } from "../mcp-catalog/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { VaultModule } from "../vault/index.js";
import { EndpointAnalyzer } from "./endpoint-analyzers.service.js";
import { SystemGitCheckout } from "./git-checkout.service.js";
import { RepoIndexer } from "./repo-index.service.js";
import { RepoScannerController } from "./repo-scanner.controller.js";
import { RepoScannerRepository } from "./repo-scanner.repository.js";
import { RepoScannerService } from "./repo-scanner.service.js";
import { DEFAULT_SCAN_CONCURRENCY, GIT_CHECKOUT_PORT, SCAN_CONCURRENCY } from "./repo-scanner.token.js";
import { ScanSlots } from "./scan-slots.service.js";
import { ToolContractAnalyzer } from "./tool-contract.service.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuditModule, AuthzModule, ClientsModule, VaultModule, McpCatalogModule],
  controllers: [RepoScannerController],
  providers: [
    RepoScannerRepository,
    RepoScannerService,
    RepoIndexer,
    EndpointAnalyzer,
    ToolContractAnalyzer,
    ScanSlots,
    { provide: GIT_CHECKOUT_PORT, useClass: SystemGitCheckout },
    { provide: SCAN_CONCURRENCY, useValue: DEFAULT_SCAN_CONCURRENCY },
  ],
})
export class RepoScannerModule {
  readonly label = "repo-scanner";
}
