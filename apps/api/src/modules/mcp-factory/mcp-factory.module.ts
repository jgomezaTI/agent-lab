import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { ClientsModule } from "../clients/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { VaultModule } from "../vault/index.js";
import { FactorySlots } from "./factory-slots.service.js";
import { DEFAULT_FACTORY_CONCURRENCY, DEFAULT_FACTORY_MAX_QUEUED, FACTORY_CONCURRENCY, FACTORY_MAX_QUEUED } from "./factory-slots.token.js";
import { ProposalGates } from "./gate-pipeline.service.js";
import { GenerationRunner } from "./generation.service.js";
import { SystemGitWorkspace } from "./git-workspace.service.js";
import { GIT_WORKSPACE_PORT } from "./git-workspace.token.js";
import { LiteLlmClient } from "./litellm.service.js";
import { LLM_PORT } from "./llm.token.js";
import { McpFactoryController } from "./mcp-factory.controller.js";
import { McpFactoryRepository } from "./mcp-factory.repository.js";
import { McpFactoryService } from "./mcp-factory.service.js";
import { TsVerifier } from "./ts-verifier.service.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuditModule, AuthzModule, ClientsModule, VaultModule],
  controllers: [McpFactoryController],
  providers: [
    McpFactoryRepository,
    McpFactoryService,
    GenerationRunner,
    ProposalGates,
    TsVerifier,
    FactorySlots,
    { provide: FACTORY_CONCURRENCY, useValue: DEFAULT_FACTORY_CONCURRENCY },
    { provide: FACTORY_MAX_QUEUED, useValue: DEFAULT_FACTORY_MAX_QUEUED },
    { provide: LLM_PORT, useClass: LiteLlmClient },
    { provide: GIT_WORKSPACE_PORT, useClass: SystemGitWorkspace },
  ],
  exports: [McpFactoryService, GenerationRunner, ProposalGates, GIT_WORKSPACE_PORT],
})
export class McpFactoryModule {
  readonly label = "mcp-factory";
}
