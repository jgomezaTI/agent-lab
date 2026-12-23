import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { secretCreateSchema, secretListQuery, secretRotateSchema } from "@agentlab/contracts/vault";
import type { SecretCreate, SecretListQuery, SecretRotate, SecretTestResult, SecretView } from "@agentlab/contracts/vault";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { VaultService } from "./vault.service.js";
import type { RotatedSecretView } from "./vault.service.js";

@Controller("secrets")
export class VaultController {
  constructor(private readonly secrets: VaultService) {}

  @Can("secretos:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(secretListQuery)) query: SecretListQuery,
  ): Promise<Page<SecretView>> {
    return this.secrets.list(tenant, query);
  }

  @Can("secretos:crear")
  @Audit("vault.secret_created", { entity: "SecretReference", fields: { providerType: "providerType", version: "version" } })
  @Post()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(zodPipe(secretCreateSchema)) body: SecretCreate,
  ): Promise<SecretView> {
    return this.secrets.create(tenant, body);
  }

  @Can("secretos:rotar")
  @Audit("vault.secret_rotated", {
    entity: "SecretReference",
    fields: { previousVersion: "previousVersion", newVersion: "version" },
  })
  @HttpCode(HttpStatus.OK)
  @Post(":id/rotate")
  rotate(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(secretRotateSchema)) body: SecretRotate,
  ): Promise<RotatedSecretView> {
    return this.secrets.rotate(tenant, params.id, body.value);
  }

  @Can("secretos:probar")
  @Audit("vault.secret_tested", { entity: "SecretReference", fields: { isOk: "isOk", providerType: "providerType", latencyMs: "latencyMs" }, resultField: "isOk" })
  @HttpCode(HttpStatus.OK)
  @Post(":id/test")
  test(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<SecretTestResult> {
    return this.secrets.test(tenant, params.id);
  }

  @Can("secretos:revocar")
  @Audit("vault.secret_revoked", { entity: "SecretReference", onFailure: "vault.secret_revoked" })
  @Delete(":id")
  revoke(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<SecretView> {
    return this.secrets.revoke(tenant, params.id);
  }
}
