import { Injectable, NotFoundException } from "@nestjs/common";
import type { ProductCreate, ProductListQuery, ProductUpdate, ProductView, StackType } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensurePermission, ensureRecord, scopeWhere, type TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { INCLUDE_DELETED } from "../prisma/index.js";
import { CustomersService } from "./customers.service.js";
import { ProductsRepository, type ProductRow } from "./products.repository.js";

const PRODUCT_RESTORE = "productos:restaurar";
const SLUG_TAKEN = "slug_taken";

function toProductView(row: ProductRow): ProductView {
  return {
    id: row.id,
    customerId: row.customerId,
    slug: row.slug,
    displayName: row.displayName,
    stackType: row.stackType as StackType,
    createdAt: row.createdAt.toISOString(),
    deletedAt: isoOrNull(row.deletedAt),
  };
}

function listFilters(tenant: TenantContext, query: ProductListQuery): unknown[] {
  const filters: unknown[] = [scopeWhere(tenant, "productos:ver", "Product")];
  if (query.includeDeleted === true) {
    ensurePermission(tenant, PRODUCT_RESTORE, "Product");
    filters.push(scopeWhere(tenant, PRODUCT_RESTORE, "Product"), INCLUDE_DELETED);
  }
  if (query.customerId !== undefined) {
    ensureCustomer(tenant, "productos:ver", query.customerId);
    filters.push({ customerId: query.customerId });
  }
  return filters;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly products: ProductsRepository,
    private readonly customers: CustomersService,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
  ) {}

  async list(tenant: TenantContext, query: ProductListQuery): Promise<Page<ProductView>> {
    const { rows, total } = await this.products.page({ where: { AND: listFilters(tenant, query) }, ...pageWindow(query) });
    return toPage(rows.map(toProductView), total, query);
  }

  async create(tenant: TenantContext, input: ProductCreate): Promise<ProductView> {
    ensureCustomer(tenant, "productos:crear", input.customerId);
    await this.customers.requireActive(input.customerId);
    const row = await this.products
      .create({ id: this.ids.uuid(), ...input })
      .catch((error: unknown) => rethrowConflict(error, SLUG_TAKEN));
    return toProductView(row);
  }

  async update(tenant: TenantContext, id: string, input: ProductUpdate): Promise<ProductView> {
    const current = await this.load(tenant, "productos:editar", id);
    if (current.deletedAt !== null) throw new NotFoundException({ reason: "not_found" });
    const data: { displayName?: string; stackType?: string } = {};
    if (input.displayName !== undefined) data.displayName = input.displayName;
    if (input.stackType !== undefined) data.stackType = input.stackType;
    return toProductView(await this.products.update(id, data));
  }

  async remove(tenant: TenantContext, id: string): Promise<ProductView> {
    await this.load(tenant, "productos:eliminar", id);
    const mark = { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId };
    return toProductView(await this.products.setDeleted(id, mark));
  }

  async restore(tenant: TenantContext, id: string): Promise<ProductView> {
    const current = await this.load(tenant, PRODUCT_RESTORE, id);
    await this.customers.requireActive(current.customerId);
    const row = await this.products
      .setDeleted(id, { deletedAt: null, deletedBy: null })
      .catch((error: unknown) => rethrowConflict(error, SLUG_TAKEN));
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

  private async load(tenant: TenantContext, permission: string, id: string): Promise<ProductRow> {
    const row = await this.products.findById(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, permission, row.customerId);
    return row;
  }
}
