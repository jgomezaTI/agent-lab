import { Injectable, NotFoundException } from "@nestjs/common";
import type {
  ProductCreate,
  ProductListQuery,
  ProductRepoSlotView,
  ProductUpdate,
  ProductView,
  RepoRole,
  StackType,
} from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import {
  ensureCustomer,
  ensurePermission,
  ensureRecord,
  hasCustomerPermission,
  scopeWhere,
  type TenantContext,
} from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { INCLUDE_DELETED } from "../prisma/index.js";
import { CustomersService } from "./customers.service.js";
import { ProductsRepository, type ProductRepositoryProjection, type ProductRow } from "./products.repository.js";

const PRODUCT_RESTORE = "productos:restaurar";
const REPOS_VIEW = "repositorios:ver";
const SLUG_TAKEN = "slug_taken";

function toRepoSlot(
  repositories: readonly ProductRepositoryProjection[],
  role: RepoRole,
  canViewRepoDetails: boolean,
): ProductRepoSlotView {
  const found = repositories.find((repo) => repo.repoRole === role);
  if (found === undefined) return { isConnected: false, repository: null };
  return {
    isConnected: true,
    repository: canViewRepoDetails
      ? {
          id: found.id,
          gitUrl: found.gitUrl,
          productionBranch: found.productionBranch,
          integrationBranch: found.integrationBranch,
        }
      : null,
  };
}

function toProductView(row: ProductRow, canViewRepoDetails: boolean): ProductView {
  return {
    id: row.id,
    customerId: row.customerId,
    customerSlug: row.customer.slug,
    customerDisplayName: row.customer.displayName,
    slug: row.slug,
    displayName: row.displayName,
    stackType: row.stackType as StackType,
    productRepo: toRepoSlot(row.repositories, "product_app", canViewRepoDetails),
    mcpRepo: toRepoSlot(row.repositories, "mcp_server", canViewRepoDetails),
    createdAt: row.createdAt.toISOString(),
    deletedAt: isoOrNull(row.deletedAt),
  };
}

function listFilters(tenant: TenantContext, query: ProductListQuery): unknown[] {
  const filters: unknown[] = [scopeWhere(tenant, "productos:ver", "Product")];
  if (query.includeDeleted === true) {
    ensurePermission(tenant, PRODUCT_RESTORE, "Product");
    filters.push(scopeWhere(tenant, PRODUCT_RESTORE, "Product"), INCLUDE_DELETED);
  } else {
    filters.push({ customer: { deletedAt: null } });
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
    const items = rows.map((row) => toProductView(row, hasCustomerPermission(tenant, REPOS_VIEW, row.customerId)));
    return toPage(items, total, query);
  }

  async create(tenant: TenantContext, input: ProductCreate): Promise<ProductView> {
    ensureCustomer(tenant, "productos:crear", input.customerId);
    await this.customers.requireActive(input.customerId);
    const row = await this.products
      .create({ id: this.ids.uuid(), ...input })
      .catch((error: unknown) => rethrowConflict(error, SLUG_TAKEN));
    return toProductView(row, hasCustomerPermission(tenant, REPOS_VIEW, row.customerId));
  }

  async update(tenant: TenantContext, id: string, input: ProductUpdate): Promise<ProductView> {
    const current = await this.load(tenant, "productos:editar", id);
    if (current.deletedAt !== null) throw new NotFoundException({ reason: "not_found" });
    const data: { displayName?: string; stackType?: string } = {};
    if (input.displayName !== undefined) data.displayName = input.displayName;
    if (input.stackType !== undefined) data.stackType = input.stackType;
    const updated = await this.products.update(id, data);
    return toProductView(updated, hasCustomerPermission(tenant, REPOS_VIEW, updated.customerId));
  }

  async remove(tenant: TenantContext, id: string): Promise<ProductView> {
    await this.load(tenant, "productos:eliminar", id);
    const mark = { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId };
    const removed = await this.products.setDeleted(id, mark);
    return toProductView(removed, hasCustomerPermission(tenant, REPOS_VIEW, removed.customerId));
  }

  async restore(tenant: TenantContext, id: string): Promise<ProductView> {
    const current = await this.load(tenant, PRODUCT_RESTORE, id);
    await this.customers.requireActive(current.customerId);
    const row = await this.products
      .setDeleted(id, { deletedAt: null, deletedBy: null })
      .catch((error: unknown) => rethrowConflict(error, SLUG_TAKEN));
    return toProductView(row, hasCustomerPermission(tenant, REPOS_VIEW, row.customerId));
  }

  /** Live product (and live parent customer) within tenant scope for `permission`; otherwise 404. */
  async requireLive(tenant: TenantContext, permission: string, id: string): Promise<ProductView> {
    const row = await this.load(tenant, permission, id);
    if (row.deletedAt !== null) throw new NotFoundException({ reason: "not_found" });
    await this.customers.requireActive(row.customerId);
    return toProductView(row, hasCustomerPermission(tenant, REPOS_VIEW, row.customerId));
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
