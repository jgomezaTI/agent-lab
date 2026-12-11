import { Injectable, NotFoundException } from "@nestjs/common";
import type { CustomerCreate, CustomerListQuery, CustomerUpdate, CustomerView, CustomerStatus } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ensurePermission, ensureRecord, scopeWhere, TenantAccessService, type TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { INCLUDE_DELETED } from "../prisma/index.js";
import { CustomersRepository, type CustomerRow } from "./customers.repository.js";

function toCustomerView(row: CustomerRow): CustomerView {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    status: row.status as CustomerStatus,
    createdAt: row.createdAt.toISOString(),
    deletedAt: isoOrNull(row.deletedAt),
  };
}

const CUSTOMER_RESTORE = "clients:restaurar";

function listWhere(tenant: TenantContext, query: CustomerListQuery): Record<string, unknown> {
  const filters: Record<string, unknown>[] = [scopeWhere(tenant, "clients:ver", "Customer") as Record<string, unknown>];
  if (query.includeDeleted === true) {
    ensurePermission(tenant, CUSTOMER_RESTORE, "Customer");
    filters.push(scopeWhere(tenant, CUSTOMER_RESTORE, "Customer") as Record<string, unknown>, INCLUDE_DELETED);
  }
  if (query.status !== undefined) filters.push({ status: query.status });
  if (query.q !== undefined && query.q.length > 0) {
    filters.push({
      OR: [
        { displayName: { contains: query.q, mode: "insensitive" } },
        { slug: { contains: query.q, mode: "insensitive" } },
      ],
    });
  }
  return { AND: filters };
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly customers: CustomersRepository,
    private readonly tenants: TenantAccessService,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
  ) {}

  async list(tenant: TenantContext, query: CustomerListQuery): Promise<Page<CustomerView>> {
    const window = pageWindow(query);
    const { rows, total } = await this.customers.page({ where: listWhere(tenant, query), ...window });
    return toPage(rows.map(toCustomerView), total, query);
  }

  async create(tenant: TenantContext, input: CustomerCreate): Promise<CustomerView> {
    const row = await this.customers
      .create({ id: this.ids.uuid(), ...input })
      .catch((error: unknown) => rethrowConflict(error, "slug_taken"));
    if (!tenant.isGlobal) await this.tenants.grant(tenant.actorId, row.id);
    return toCustomerView(row);
  }

  async update(tenant: TenantContext, id: string, input: CustomerUpdate): Promise<CustomerView> {
    await this.load(tenant, "clients:editar", id);
    const data: { displayName?: string; status?: string } = {};
    if (input.displayName !== undefined) data.displayName = input.displayName;
    if (input.status !== undefined) data.status = input.status;
    return toCustomerView(await this.customers.update(id, data));
  }

  async remove(tenant: TenantContext, id: string): Promise<CustomerView> {
    await this.load(tenant, "clients:eliminar", id);
    const mark = { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId };
    return toCustomerView(await this.customers.setDeleted(id, mark));
  }

  async restore(tenant: TenantContext, id: string): Promise<CustomerView> {
    await this.load(tenant, CUSTOMER_RESTORE, id);
    const row = await this.customers
      .setDeleted(id, { deletedAt: null, deletedBy: null })
      .catch((error: unknown) => rethrowConflict(error, "slug_taken"));
    return toCustomerView(row);
  }

  /** Active customer; callers have already checked the tenant scope with their own permission. */
  async requireActive(customerId: string): Promise<CustomerRow> {
    const row = await this.customers.findById(customerId);
    if (row === null || row.deletedAt !== null) throw new NotFoundException({ reason: "customer_not_found" });
    return row;
  }

  private async load(tenant: TenantContext, permission: string, id: string): Promise<CustomerRow> {
    const row = await this.customers.findById(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, permission, id);
    return row;
  }
}
