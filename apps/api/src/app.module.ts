import { Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { AuthBridgeModule } from "./config/auth-bridge.module.js";
import { AppConfigModule } from "./config/config.module.js";
import { LoggingModule } from "./logging/logging.module.js";
import { mcpEnabled } from "./config/env.js";
import { AuditLogModule } from "./modules/audit-log/index.js";
import { AuditModule } from "./modules/audit/index.js";
import { AuthModule } from "./modules/auth/index.js";
import { AuthzModule } from "./modules/authz/index.js";
import { ClientsModule } from "./modules/clients/index.js";
import { HealthModule } from "./modules/health/index.js";
import { JiraIntakeModule } from "./modules/jira-intake/index.js";
import { KnowledgeMcpModule } from "./modules/knowledge-mcp/index.js";
import { McpCatalogModule } from "./modules/mcp-catalog/index.js";
import { McpFactoryModule } from "./modules/mcp-factory/index.js";
import { McpProvisioningModule } from "./modules/mcp-provisioning/index.js";
import { ApiMcpModule } from "./modules/mcp/index.js";
import { PrGovernanceModule } from "./modules/pr-governance/index.js";
import { RepoScannerModule } from "./modules/repo-scanner/index.js";
import { ThrottleModule } from "./modules/throttle/index.js";
import { VaultModule } from "./modules/vault/index.js";

const mcpModules = mcpEnabled() ? [ApiMcpModule] : [];

@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    EventEmitterModule.forRoot(),
    AuthBridgeModule,
    ThrottleModule,
    AuditModule,
    AuthModule,
    AuthzModule,
    HealthModule,
    ClientsModule,
    VaultModule,
    McpCatalogModule,
    RepoScannerModule,
    McpFactoryModule,
    McpProvisioningModule,
    PrGovernanceModule,
    JiraIntakeModule,
    KnowledgeMcpModule,
    AuditLogModule,
    ...mcpModules,
  ],
})
export class AppModule {
  readonly label = "api";
}
