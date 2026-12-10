import { Injectable, NotFoundException } from "@nestjs/common";
import { CLIENT_MESSAGES, branchesDiffer } from "@agentlab/contracts/clients";
import type { RepoRole, RepositoryCreate, RepositoryListQuery, RepositoryUpdate, RepositoryView } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensureRecord, scopeWhere } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { VaultService } from "../vault/index.js";
import { CustomersService } from "./customers.service.js";
import { ProductsService } from "./products.service.js";
import { RepositoriesRepository } from "./repositories.repository.js";
import type { RepositoryRow, RepositoryWrite } from "./repositories.repository.js";

function toRepositoryView(row: RepositoryRow): RepositoryView {
  return {
    id: row.id,
    customerId: row.customerId,
    productId: row.productId,
    repoRole: row.repoRole as RepoRole,
    gitUrl: row.gitUrl,
    productionBranch: row.productionBranch,
    integrationBranch: row.integrationBranch,
    allowedPaths: row.allowedPaths,
    forbiddenPaths: row.forbiddenPaths,
    secretRefId: row.secretRefId,
    lastScannedCommitSha: row.lastScannedCommitSha,
    lastScannedFileCount: row.lastScannedFileCount,
    createdAt: row.createdAt.toISOString(),
    deletedAt: isoOrNull(row.deletedAt),
  };
}

function listFilters(tenant: TenantContext, query: RepositoryListQuery): unknown[] {
  const filters: unknown[] = [scopeWhere(tenant, "repositorios:ver", "Repository")];
  if (query.includeDeleted !== true) filters.push({ deletedAt: null });
  if (query.customerId !== undefined) {
    ensureCustomer(tenant, "repositorios:ver", query.customerId);
    filters.push({ customerId: query.customerId });
  }
  if (query.productId !== undefined) filters.push({ productId: query.productId });
  if (query.repoRole !== undefined) filters.push({ repoRole: query.repoRole });
  return filters;
}

function sameBranchProblem(): ValidationProblem {
  return new ValidationProblem([{ path: "integrationBranch", code: "custom", message: CLIENT_MESSAGES.sameBranch.i18nKey }]);
}

function updateData(input: RepositoryUpdate): RepositoryWrite {
  const data: RepositoryWrite = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) Object.assign(data, { [key]: value });
  }
  return data;
}

@Injectable()
export class RepositoriesService {
  constructor(
    private readonly repositories: RepositoriesRepository,
    private readonly customers: CustomersService,
    private readonly products: ProductsService,
    private readonly vault: VaultService,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
  ) {}

  async list(tenant: TenantContext, query: RepositoryListQuery): Promise<Page<RepositoryView>> {
    const where = { AND: listFilters(tenant, query) };
    const { rows, total } = await this.repositories.page({ where, ...pageWindow(query) });
    return toPage(rows.map(toRepositoryView), total, query);
  }

  async register(tenant: TenantContext, input: RepositoryCreate): Promise<RepositoryView> {
    ensureCustomer(tenant, "repositorios:crear", input.customerId);
    await this.customers.requireActive(input.customerId);
    await this.products.requireOwned(input.productId, input.customerId);
    if (input.secretRefId !== null) await this.vault.assertBindable(input.secretRefId, input.customerId);
    const row = await this.repositories
      .create({ ...input, id: this.ids.uuid() })
      .catch((error: unknown) => rethrowConflict(error, "git_url_taken"));
    return toRepositoryView(row);
  }

  async update(tenant: TenantContext, id: string, input: RepositoryUpdate): Promise<RepositoryView> {
    const current = await this.load(tenant, "repositorios:editar", id);
    const production = input.productionBranch ?? current.productionBranch;
    if (!branchesDiffer(production, input.integrationBranch ?? current.integrationBranch)) throw sameBranchProblem();
    if (typeof input.secretRefId === "string") await this.vault.assertBindable(input.secretRefId, current.customerId);
    const row = await this.repositories
      .update(id, updateData(input))
      .catch((error: unknown) => rethrowConflict(error, "git_url_taken"));
    return toRepositoryView(row);
  }

  async remove(tenant: TenantContext, id: string): Promise<RepositoryView> {
    await this.load(tenant, "repositorios:eliminar", id);
    const mark = { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId };
    return toRepositoryView(await this.repositories.setDeleted(id, mark));
  }

  async restore(tenant: TenantContext, id: string): Promise<RepositoryView> {
    await this.load(tenant, "repositorios:restaurar", id);
    const row = await this.repositories
      .setDeleted(id, { deletedAt: null, deletedBy: null })
      .catch((error: unknown) => rethrowConflict(error, "git_url_taken"));
    return toRepositoryView(row);
  }

  /** Active repository in the tenant scope for `permission` (404 when missing or foreign). */
  async requireActive(tenant: TenantContext, permission: string, id: string): Promise<RepositoryView> {
    const row = await this.load(tenant, permission, id);
    if (row.deletedAt !== null) throw new NotFoundException({ reason: "not_found" });
    return toRepositoryView(row);
  }

  async markScanned(id: string, scan: { commitSha: string; fileCount: number }): Promise<void> {
    await this.repositories.markScanned(id, scan);
  }

  private async load(tenant: TenantContext, permission: string, id: string): Promise<RepositoryRow> {
    const row = await this.repositories.findById(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, permission, row.customerId);
    return row;
  }
}
