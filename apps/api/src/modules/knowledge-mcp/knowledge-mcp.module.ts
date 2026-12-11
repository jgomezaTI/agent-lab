import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { VaultModule } from "../vault/index.js";
import { KnowledgeMcpController } from "./knowledge-mcp.controller.js";
import { KnowledgeMcpRepository } from "./knowledge-mcp.repository.js";
import { KnowledgeMcpService } from "./knowledge-mcp.service.js";
import { KnowledgeSecretBindings } from "./knowledge-secret-bindings.service.js";
import { HttpKnowledgeProbe } from "./knowledge-probe.service.js";
import { KNOWLEDGE_PROBE } from "./knowledge-probe.token.js";

/** Spec 017 control plane: registers per-client knowledge MCP servers and probes their Slide 10 contract over HTTP. */
@Module({
  imports: [PrismaModule, PlatformModule, AuditModule, AuthzModule, VaultModule],
  controllers: [KnowledgeMcpController],
  providers: [KnowledgeMcpRepository, KnowledgeMcpService, KnowledgeSecretBindings, { provide: KNOWLEDGE_PROBE, useClass: HttpKnowledgeProbe }],
})
export class KnowledgeMcpModule {
  readonly label = "knowledge-mcp";
}
