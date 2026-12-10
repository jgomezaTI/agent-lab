import { Injectable } from "@nestjs/common";
import type { ProductCreate, ProductListQuery, ProductView, StackType } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, scopeWhere, type TenantContext } from "../authz/index.js";
import { SystemIdGenerator } from "../platform/index.js";
import { CustomersService } from "./customers.service.js";
import { ProductsRepository, type ProductRow } from "./products.repository.js";

function toProductView(row: ProductRow): ProductView {
  return {
    id: row.id,
    customerId: row.customerId,
    slug: row.slug,
    displayName: row.displayName,
    stackType: row.stackType as StackType,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly products: ProductsRepository,
    private readonly customers: CustomersService,
    private readonly ids: SystemIdGenerator,
  ) {}

  async list(tenant: TenantContext, query: ProductListQuery): Promise<Page<ProductView>> {
    const filters: unknown[] = [scopeWhere(tenant, "productos:ver", "Product"), { deletedAt: null }];
    if (query.customerId !== undefined) {
      ensureCustomer(tenant, "productos:ver", query.customerId);
      filters.push({ customerId: query.customerId });
    }
    const { rows, total } = await this.products.page({ where: { AND: filters }, ...pageWindow(query) });
    return toPage(rows.map(toProductView), total, query);
  }

  async create(tenant: TenantContext, input: ProductCreate): Promise<ProductView> {
    ensureCustomer(tenant, "productos:crear", input.customerId);
    await this.customers.requireActive(input.customerId);
    const row = await this.products
      .create({ id: this.ids.uuid(), ...input })
      .catch((error: unknown) => rethrowConflict(error, "slug_taken"));
    return toProductView(row);
  }

  /** Active product of `customerId`; otherwise a 422 on `productId`. */
  async requireOwned(productId: string, customerId: string): Promise<ProductRow> {
    const row = await this.products.findById(productId);
    if (row === null || row.deletedAt !== null || row.customerId !== customerId) {
      throw new ValidationProblem([{ path: "productId", code: "custom", message: "repos.validation.productMismatch" }]);
    }
    return row;
  }
}
