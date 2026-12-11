import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from "@nestjs/common";
import { idParamSchema, productCreateSchema, productListQuery, productUpdateSchema } from "@agentlab/contracts/clients";
import type { ProductCreate, ProductListQuery, ProductUpdate, ProductView } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { ProductsService } from "./products.service.js";

const PRODUCT = "Product";

@Controller("products")
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Can("productos:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(productListQuery)) query: ProductListQuery,
  ): Promise<Page<ProductView>> {
    return this.products.list(tenant, query);
  }

  @Can("productos:crear")
  @Audit("clients.product_created", { entity: PRODUCT, fields: { stackType: "stackType", slug: "slug" } })
  @Post()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(zodPipe(productCreateSchema)) body: ProductCreate,
  ): Promise<ProductView> {
    return this.products.create(tenant, body);
  }

  @Can("productos:editar")
  @Audit("clients.product_updated", { entity: PRODUCT, shouldRecordChangedFields: true })
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(productUpdateSchema)) body: ProductUpdate,
  ): Promise<ProductView> {
    return this.products.update(tenant, params.id, body);
  }

  @Can("productos:eliminar")
  @Audit("clients.product_deleted", { entity: PRODUCT })
  @Delete(":id")
  remove(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<ProductView> {
    return this.products.remove(tenant, params.id);
  }

  @Can("productos:restaurar")
  @Audit("clients.product_restored", { entity: PRODUCT })
  @HttpCode(HttpStatus.OK)
  @Post(":id/restore")
  restore(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<ProductView> {
    return this.products.restore(tenant, params.id);
  }
}
