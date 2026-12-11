import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import { knowledgeServerListQuery, knowledgeServerRegisterSchema } from "@agentlab/contracts/knowledge-mcp";
import type { KnowledgeServerListQuery, KnowledgeServerRegister, KnowledgeServerView } from "@agentlab/contracts/knowledge-mcp";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { KnowledgeMcpService } from "./knowledge-mcp.service.js";

@Controller("knowledge-mcp-servers")
export class KnowledgeMcpController {
  constructor(private readonly servers: KnowledgeMcpService) {}

  @Can("servidores_mcp:ver")
  @Get()
  list(@CurrentTenant() tenant: TenantContext, @Query(zodPipe(knowledgeServerListQuery)) query: KnowledgeServerListQuery): Promise<Page<KnowledgeServerView>> {
    return this.servers.list(tenant, query);
  }

  @Can("servidores_mcp:registrar")
  @Audit("knowledge_mcp.server_registered", {
    entity: "KnowledgeMcpServer",
    fields: { customerId: "customerId", serverId: "id", clientId: "clientId", corpusVersion: "corpusVersionHash" },
    isTransactional: false,
  })
  @Post()
  register(@CurrentTenant() tenant: TenantContext, @Body(zodPipe(knowledgeServerRegisterSchema)) body: KnowledgeServerRegister): Promise<KnowledgeServerView> {
    return this.servers.register(tenant, body);
  }

  @Can("servidores_mcp:sincronizar")
  @Audit("knowledge_mcp.corpus_reindexed", {
    entity: "KnowledgeMcpServer",
    fields: { customerId: "customerId", serverId: "id", documentCount: "documentCount", quarantinedCount: "quarantinedCount", lastErrorCode: "lastErrorCode" },
    resultField: "lastSyncStatus",
    isTransactional: false,
  })
  @HttpCode(HttpStatus.OK)
  @Post(":id/sync")
  sync(@CurrentTenant() tenant: TenantContext, @Param(zodPipe(idParamSchema)) params: { id: string }): Promise<KnowledgeServerView> {
    return this.servers.sync(tenant, params.id);
  }
}
