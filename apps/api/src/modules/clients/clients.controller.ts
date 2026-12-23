import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from "@nestjs/common";
import {
  customerCreateSchema,
  customerListQuery,
  customerMcpConfigUpdateSchema,
  customerUpdateSchema,
  idParamSchema,
} from "@agentlab/contracts/clients";
import type {
  CustomerCreate,
  CustomerListQuery,
  CustomerMcpConfigUpdate,
  CustomerUpdate,
  CustomerView,
} from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { CustomersService, type RestoredCustomerView } from "./customers.service.js";

@Controller("clients")
export class ClientsController {
  constructor(private readonly customers: CustomersService) {}

  @Can("clients:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(customerListQuery)) query: CustomerListQuery,
  ): Promise<Page<CustomerView>> {
    return this.customers.list(tenant, query);
  }

  @Can("clients:crear")
  @Audit("clients.customer_created", {
    entity: "Customer",
    fields: { slug: "slug", mcpGithubOwner: "mcpGithubOwner" },
    presentFields: { hasMcpDefaults: "mcpGithubOwner" },
  })
  @Post()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(zodPipe(customerCreateSchema)) body: CustomerCreate,
  ): Promise<CustomerView> {
    return this.customers.create(tenant, body);
  }

  @Can("clients:editar")
  @Audit("clients.customer_updated", { entity: "Customer", shouldRecordChangedFields: true })
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(customerUpdateSchema)) body: CustomerUpdate,
  ): Promise<CustomerView> {
    return this.customers.update(tenant, params.id, body);
  }

  @Can("clients:editar")
  @Audit("clients.customer_mcp_config_updated", {
    entity: "Customer",
    fields: {
      mcpGithubOwner: "mcpGithubOwner",
      mcpTemplateRepo: "mcpTemplateRepo",
      mcpProductionBranch: "mcpProductionBranch",
      mcpIntegrationBranch: "mcpIntegrationBranch",
      hasMcpCredential: "hasMcpSecretRef",
    },
  })
  @Patch(":id/mcp-config")
  updateMcpConfig(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(customerMcpConfigUpdateSchema)) body: CustomerMcpConfigUpdate,
  ): Promise<CustomerView> {
    return this.customers.updateMcpConfig(tenant, params.id, body);
  }

  @Can("clients:eliminar")
  @Audit("clients.customer_deleted", { entity: "Customer" })
  @Delete(":id")
  remove(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<CustomerView> {
    return this.customers.remove(tenant, params.id);
  }

  @Can("clients:restaurar")
  @Audit("clients.customer_restored", {
    entity: "Customer",
    fields: { slug: "slug", hasClearedRevokedMcpCredential: "hasClearedRevokedMcpCredential" },
    stripFields: ["hasClearedRevokedMcpCredential"],
  })
  @HttpCode(HttpStatus.OK)
  @Post(":id/restore")
  restore(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<RestoredCustomerView> {
    return this.customers.restore(tenant, params.id);
  }
}
