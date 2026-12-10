import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { toolListQuery, toolRegisterSchema, toolStatusSchema } from "@agentlab/contracts/catalog";
import type { McpToolView, ToolListQuery, ToolRegister, ToolStatusChange } from "@agentlab/contracts/catalog";
import { idParamSchema } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { McpCatalogService } from "./mcp-catalog.service.js";
import type { ToolStatusView } from "./mcp-catalog.service.js";

@Controller("mcp-tools")
export class McpCatalogController {
  constructor(private readonly catalog: McpCatalogService) {}

  @Can("herramientas_mcp:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(toolListQuery)) query: ToolListQuery,
  ): Promise<Page<McpToolView>> {
    return this.catalog.list(tenant, query);
  }

  @Can("herramientas_mcp:crear")
  @Audit("mcp.tool_registered", {
    entity: "McpToolRecord",
    fields: { toolName: "toolName", category: "category", riskTier: "riskTier" },
    flags: { source: "manual" },
  })
  @Post()
  register(
    @CurrentTenant() tenant: TenantContext,
    @Body(zodPipe(toolRegisterSchema)) body: ToolRegister,
  ): Promise<McpToolView> {
    return this.catalog.register(tenant, body);
  }

  @Can("herramientas_mcp:cambiar_estado")
  @Audit("mcp.tool_status_changed", {
    entity: "McpToolRecord",
    fields: { fromStatus: "fromStatus", toStatus: "lifecycleStatus", toolName: "toolName" },
  })
  @Patch(":id/status")
  changeStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(toolStatusSchema)) body: ToolStatusChange,
  ): Promise<ToolStatusView> {
    return this.catalog.changeStatus(tenant, params.id, body);
  }
}
