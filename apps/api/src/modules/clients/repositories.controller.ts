import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from "@nestjs/common";
import { idParamSchema, repositoryCreateSchema, repositoryListQuery, repositoryUpdateSchema } from "@agentlab/contracts/clients";
import type { RepositoryCreate, RepositoryListQuery, RepositoryUpdate, RepositoryView } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { RepositoriesService } from "./repositories.service.js";

@Controller("repositories")
export class RepositoriesController {
  constructor(private readonly repositories: RepositoriesService) {}

  @Can("repositorios:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(repositoryListQuery)) query: RepositoryListQuery,
  ): Promise<Page<RepositoryView>> {
    return this.repositories.list(tenant, query);
  }

  @Can("repositorios:crear")
  @Audit("clients.repository_registered", {
    entity: "Repository",
    fields: { repoRole: "repoRole", productId: "productId" },
    presentFields: { hasGitCredential: "secretRefId" },
  })
  @Post()
  register(
    @CurrentTenant() tenant: TenantContext,
    @Body(zodPipe(repositoryCreateSchema)) body: RepositoryCreate,
  ): Promise<RepositoryView> {
    return this.repositories.register(tenant, body);
  }

  @Can("repositorios:editar")
  @Audit("clients.repository_updated", { entity: "Repository", shouldRecordChangedFields: true })
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(repositoryUpdateSchema)) body: RepositoryUpdate,
  ): Promise<RepositoryView> {
    return this.repositories.update(tenant, params.id, body);
  }

  @Can("repositorios:eliminar")
  @Audit("clients.repository_deleted", { entity: "Repository" })
  @Delete(":id")
  remove(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<RepositoryView> {
    return this.repositories.remove(tenant, params.id);
  }

  @Can("repositorios:restaurar")
  @Audit("clients.repository_restored", { entity: "Repository" })
  @HttpCode(HttpStatus.OK)
  @Post(":id/restore")
  restore(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<RepositoryView> {
    return this.repositories.restore(tenant, params.id);
  }
}
