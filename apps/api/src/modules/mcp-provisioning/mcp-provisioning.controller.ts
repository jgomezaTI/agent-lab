import { mcpProvisionRequestSchema, productIdParamSchema, type McpProvisioningJobListResponse, type McpProvisionRequest, type McpProvisionResponse } from "@agentlab/contracts/mcp-provisioning";
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import { zodPipe } from "../../http/zod.pipe.js";
import { NoAudit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { McpProvisioningService } from "./mcp-provisioning.service.js";

@Controller("products/:productId")
export class McpProvisioningController {
  constructor(private readonly provisioning: McpProvisioningService) {}

  @Post("mcp-repository/provision")
  @HttpCode(HttpStatus.CREATED)
  @Can("repositorios:provisionar")
  @NoAudit("emits per-phase mcp_provisioning.* AuditService lifecycle events outside a request transaction")
  provision(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(productIdParamSchema)) params: { readonly productId: string },
    @Body(zodPipe(mcpProvisionRequestSchema)) body: McpProvisionRequest,
  ): Promise<McpProvisionResponse> {
    const correlationId = tenant.correlationId ?? "unavailable";
    return this.provisioning.provision(tenant, { productId: params.productId, correlationId }, body);
  }

  @Get("mcp-provisioning-jobs")
  @Can("repositorios:ver")
  listJobs(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(productIdParamSchema)) params: { readonly productId: string },
  ): Promise<McpProvisioningJobListResponse> {
    return this.provisioning.listJobs(tenant, params.productId);
  }
}
