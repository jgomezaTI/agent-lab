import { Body, Controller, Delete, Get, Param, Post, Query } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import { connectionCreateSchema, connectionListQuery } from "@agentlab/contracts/integrations";
import type { ConnectionCreate, ConnectionListQuery, JiraConnectionView } from "@agentlab/contracts/integrations";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { JiraConfigService } from "./jira-config.service.js";

const CONNECTION_FIELDS = { customerId: "customerId", connectionId: "id", siteUrl: "siteUrl" } as const;

@Controller("integrations/jira/connections")
export class JiraConnectionsController {
  constructor(private readonly integrations: JiraConfigService) {}

  @Can("integraciones:ver")
  @Get()
  list(@CurrentTenant() tenant: TenantContext, @Query(zodPipe(connectionListQuery)) query: ConnectionListQuery): Promise<Page<JiraConnectionView>> {
    return this.integrations.connections(tenant, query);
  }

  @Can("integraciones:configurar")
  @Audit("jira_intake.connection_created", { entity: "JiraConnection", fields: CONNECTION_FIELDS })
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body(zodPipe(connectionCreateSchema)) body: ConnectionCreate): Promise<JiraConnectionView> {
    return this.integrations.createConnection(tenant, body);
  }

  @Can("integraciones:configurar")
  @Audit("jira_intake.connection_deleted", { entity: "JiraConnection", fields: CONNECTION_FIELDS })
  @Delete(":id")
  remove(@CurrentTenant() tenant: TenantContext, @Param(zodPipe(idParamSchema)) params: { id: string }): Promise<JiraConnectionView> {
    return this.integrations.deleteConnection(tenant, params.id);
  }
}
