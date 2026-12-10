import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import { productCreateSchema, productListQuery } from "@agentlab/contracts/clients";
import type { ProductCreate, ProductListQuery, ProductView } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { ProductsService } from "./products.service.js";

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
  @Audit("clients.product_created", { entity: "Product", fields: { stackType: "stackType", slug: "slug" } })
  @Post()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(zodPipe(productCreateSchema)) body: ProductCreate,
  ): Promise<ProductView> {
    return this.products.create(tenant, body);
  }
}
