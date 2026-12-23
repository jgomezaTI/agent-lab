import { Injectable, NotFoundException } from "@nestjs/common";
import { CLIENT_MESSAGES, branchesDiffer } from "@agentlab/contracts/clients";
import type {
  CustomerCreate,
  CustomerListQuery,
  CustomerMcpConfigUpdate,
  CustomerStatus,
  CustomerUpdate,
  CustomerView,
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
  TenantAccessService,
  type TenantContext,
} from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { INCLUDE_DELETED } from "../prisma/index.js";
import { VaultService } from "../vault/index.js";
import { CustomersRepository, type CustomerCreateData, type CustomerRow, type CustomerUpdateData } from "./customers.repository.js";

const CUSTOMER_RESTORE = "clients:restaurar";
const SECRETS_VIEW = "secretos:ver";

/** Restored view carries an internal audit flag stripped by AuditInterceptor before JSON serialization. */
export type RestoredCustomerView = CustomerView & { readonly hasClearedRevokedMcpCredential: boolean };

function toCustomerView(row: CustomerRow, canReadSecretRef: boolean): CustomerView {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    status: row.status as CustomerStatus,
    mcpGithubOwner: row.mcpGithubOwner,
    mcpTemplateRepo: row.mcpTemplateRepo,
    mcpProductionBranch: row.mcpProductionBranch,
    mcpIntegrationBranch: row.mcpIntegrationBranch,
    mcpSecretRefId: canReadSecretRef ? row.mcpSecretRefId : null,
    hasMcpSecretRef: row.mcpSecretRefId !== null,
    createdAt: row.createdAt.toISOString(),
    deletedAt: isoOrNull(row.deletedAt),
  };
}

function sameMcpBranchProblem(): ValidationProblem {
  return new ValidationProblem([{ path: "mcpIntegrationBranch", code: "custom", message: CLIENT_MESSAGES.mcpSameBranch.i18nKey }]);
}

function createPayload(id: string, input: CustomerCreate): CustomerCreateData {
  const data: CustomerCreateData = {
    id,
    slug: input.slug,
    displayName: input.displayName,
    mcpProductionBranch: input.mcpProductionBranch,
    mcpIntegrationBranch: input.mcpIntegrationBranch,
  };
  if (input.mcpGithubOwner !== undefined) data.mcpGithubOwner = input.mcpGithubOwner;
  if (input.mcpTemplateRepo !== undefined) data.mcpTemplateRepo = input.mcpTemplateRepo;
  return data;
}

function mcpUpdatePayload(input: CustomerMcpConfigUpdate): CustomerUpdateData {
  const data: CustomerUpdateData = {};
  if (input.mcpGithubOwner !== undefined) data.mcpGithubOwner = input.mcpGithubOwner;
  if (input.mcpTemplateRepo !== undefined) data.mcpTemplateRepo = input.mcpTemplateRepo;
  if (input.mcpProductionBranch !== undefined) data.mcpProductionBranch = input.mcpProductionBranch;
  if (input.mcpIntegrationBranch !== undefined) data.mcpIntegrationBranch = input.mcpIntegrationBranch;
  if (input.mcpSecretRefId !== undefined) data.mcpSecretRefId = input.mcpSecretRefId;
  return data;
}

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
    private readonly vault: VaultService,
  ) {}

  async list(tenant: TenantContext, query: CustomerListQuery): Promise<Page<CustomerView>> {
    const window = pageWindow(query);
    const { rows, total } = await this.customers.page({ where: listWhere(tenant, query), ...window });
    const items = rows.map((row) => toCustomerView(row, hasCustomerPermission(tenant, SECRETS_VIEW, row.id)));
    return toPage(items, total, query);
  }

  async create(tenant: TenantContext, input: CustomerCreate): Promise<CustomerView> {
    const row = await this.customers
      .create(createPayload(this.ids.uuid(), input))
      .catch((error: unknown) => rethrowConflict(error, "slug_taken"));
    if (!tenant.isGlobal) await this.tenants.grant(tenant.actorId, row.id);
    return toCustomerView(row, hasCustomerPermission(tenant, SECRETS_VIEW, row.id));
  }

  async update(tenant: TenantContext, id: string, input: CustomerUpdate): Promise<CustomerView> {
    await this.load(tenant, "clients:editar", id);
    const data: CustomerUpdateData = {};
    if (input.displayName !== undefined) data.displayName = input.displayName;
    if (input.status !== undefined) data.status = input.status;
    return toCustomerView(await this.customers.update(id, data), hasCustomerPermission(tenant, SECRETS_VIEW, id));
  }

  async updateMcpConfig(tenant: TenantContext, id: string, input: CustomerMcpConfigUpdate): Promise<CustomerView> {
    const current = await this.load(tenant, "clients:editar", id);
    if (current.deletedAt !== null) throw new NotFoundException({ reason: "not_found" });
    const production = input.mcpProductionBranch ?? current.mcpProductionBranch;
    const integration = input.mcpIntegrationBranch ?? current.mcpIntegrationBranch;
    if (!branchesDiffer(production, integration)) throw sameMcpBranchProblem();
    if (input.mcpSecretRefId !== undefined) {
      ensureCustomer(tenant, SECRETS_VIEW, id);
      if (input.mcpSecretRefId !== null) await this.vault.assertCustomerMcpSecret(input.mcpSecretRefId, id);
    }
    const updated = await this.customers.update(id, mcpUpdatePayload(input));
    return toCustomerView(updated, hasCustomerPermission(tenant, SECRETS_VIEW, id));
  }

  async remove(tenant: TenantContext, id: string): Promise<CustomerView> {
    await this.load(tenant, "clients:eliminar", id);
    const mark = { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId };
    return toCustomerView(await this.customers.setDeleted(id, mark), hasCustomerPermission(tenant, SECRETS_VIEW, id));
  }

  async restore(tenant: TenantContext, id: string): Promise<RestoredCustomerView> {
    const current = await this.load(tenant, CUSTOMER_RESTORE, id);
    let hasClearedRevokedMcpCredential = false;
    const mark: { deletedAt: Date | null; deletedBy: string | null; mcpSecretRefId?: string | null } = {
      deletedAt: null,
      deletedBy: null,
    };
    if (current.mcpSecretRefId !== null) {
      const isActive = await this.vault.isSecretActiveForBinding(current.mcpSecretRefId, id);
      if (!isActive) {
        mark.mcpSecretRefId = null;
        hasClearedRevokedMcpCredential = true;
      }
    }
    const row = await this.customers
      .setDeleted(id, mark)
      .catch((error: unknown) => rethrowConflict(error, "slug_taken"));
    return {
      ...toCustomerView(row, hasCustomerPermission(tenant, SECRETS_VIEW, id)),
      hasClearedRevokedMcpCredential,
    };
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
