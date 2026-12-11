import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { ClientsModule } from "../clients/index.js";
import { FactorySlots, McpFactoryModule } from "../mcp-factory/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { ThrottleModule } from "../throttle/index.js";
import { VaultModule } from "../vault/index.js";
import { IntegrationsStatusController } from "./integrations-status.controller.js";
import { JIRA_CLIENT } from "./jira-client.token.js";
import { JiraConfigService } from "./jira-config.service.js";
import { JIRA_DISPATCH_CONCURRENCY, JIRA_DISPATCH_MAX_QUEUED, JIRA_DISPATCH_SLOTS, JiraDispatchService } from "./jira-dispatch.service.js";
import { JiraIntakeRepository } from "./jira-intake.repository.js";
import { JiraConnectionsController } from "./jira-connections.controller.js";
import { JiraIntakeService } from "./jira-intake.service.js";
import { JiraRestClient } from "./jira-rest-client.service.js";
import { JiraSecretBindings } from "./jira-secret-bindings.service.js";
import { JiraRulesController } from "./jira-rules.controller.js";
import { JiraWebhookController } from "./jira-webhook.controller.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuditModule, AuthzModule, ClientsModule, VaultModule, McpFactoryModule, ThrottleModule],
  controllers: [JiraWebhookController, JiraConnectionsController, JiraRulesController, IntegrationsStatusController],
  providers: [
    JiraIntakeRepository,
    JiraIntakeService,
    JiraDispatchService,
    JiraConfigService,
    JiraSecretBindings,
    { provide: JIRA_CLIENT, useClass: JiraRestClient },
    { provide: JIRA_DISPATCH_SLOTS, useFactory: () => new FactorySlots(JIRA_DISPATCH_CONCURRENCY, JIRA_DISPATCH_MAX_QUEUED) },
  ],
})
export class JiraIntakeModule {
  readonly label = "jira-intake";
}
