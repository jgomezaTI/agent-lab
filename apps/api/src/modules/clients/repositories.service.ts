import { Injectable, NotFoundException } from "@nestjs/common";
import { CLIENT_MESSAGES, branchesDiffer } from "@agentlab/contracts/clients";
import type { RepoRole, RepositoryCreate, RepositoryListQuery, RepositoryUpdate, RepositoryView } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { isoOrNull, pageWindow, rethrowPrismaConflict, toPage, type ConflictMatch } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensurePermission, ensureRecord, scopeWhere } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { INCLUDE_DELETED, type AppTransaction } from "../prisma/index.js";
import { VaultService } from "../vault/index.js";
import { CustomersService } from "./customers.service.js";
import { ProductsService } from "./products.service.js";
import { LIVE_PARENTS, RepositoriesRepository } from "./repositories.repository.js";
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

const RESTORE = "repositorios:restaurar";
/** Binding a credential to a new git host needs a secrets permission on the customer. */
const REBIND_SECRET = "secretos:rotar";
const SECRETS_VIEW = "secretos:ver";
const REPO_CONFLICTS: readonly ConflictMatch[] = [
  {
    constraint: "repositories_active_product_role_key",
    conflict: { reason: "repo_role_taken", path: "repoRole", message: CLIENT_MESSAGES.duplicateRole.i18nKey },
  },
];
const REPO_URL_CONFLICT = {
  reason: "repo_git_url_taken",
  path: "gitUrl",
  message: CLIENT_MESSAGES.duplicateGitUrl.i18nKey,
} as const;

function listFilters(tenant: TenantContext, query: RepositoryListQuery): unknown[] {
  const filters: unknown[] = [scopeWhere(tenant, "repositorios:ver", "Repository")];
  if (query.includeDeleted === true) {
    ensurePermission(tenant, RESTORE, "Repository");
    filters.push(scopeWhere(tenant, RESTORE, "Repository"), INCLUDE_DELETED);
  } else {
    filters.push(LIVE_PARENTS);
  }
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

/**
 * A credential is bound to one git host. Moving the URL drops the binding unless the caller
 * explicitly re-binds a secret, which needs secrets permissions and a matching allowed host.
 */
function withSecretPolicy(tenant: TenantContext, current: RepositoryRow, input: RepositoryUpdate): RepositoryUpdate {
  const isMoved = input.gitUrl !== undefined && input.gitUrl !== current.gitUrl;
  if (isMoved) {
    if (input.secretRefId === undefined || input.secretRefId === null) return { ...input, secretRefId: null };
    ensureCustomer(tenant, REBIND_SECRET, current.customerId);
    return input;
  }
  if (typeof input.secretRefId === "string" && input.secretRefId !== current.secretRefId) {
    ensureCustomer(tenant, SECRETS_VIEW, current.customerId);
  }
  return input;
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

  private async persistRegistration(input: RepositoryCreate, tx?: AppTransaction): Promise<RepositoryView> {
    await this.customers.requireActive(input.customerId);
    await this.products.requireOwned(input.productId, input.customerId);
    if (input.secretRefId !== null) {
      await this.vault.assertBindable(input.secretRefId, input.customerId, input.gitUrl);
    }
    const row = await this.repositories
      .create({ ...input, id: this.ids.uuid() }, tx)
      .catch((error: unknown) => rethrowPrismaConflict(error, REPO_CONFLICTS, REPO_URL_CONFLICT));
    return toRepositoryView(row);
  }

  async register(tenant: TenantContext, input: RepositoryCreate): Promise<RepositoryView> {
    ensureCustomer(tenant, "repositorios:crear", input.customerId);
    if (input.secretRefId !== null) ensureCustomer(tenant, SECRETS_VIEW, input.customerId);
    return this.persistRegistration(input);
  }

  /**
   * N-5: same registration as registerProvisioned, but the repository row is inserted through tx, the
   * transaction that locks and closes the provisioning job, so both commit or roll back together.
   */
  registerProvisionedIn(tx: AppTransaction, tenant: TenantContext, input: RepositoryCreate): Promise<RepositoryView> {
    ensureCustomer(tenant, "repositorios:provisionar", input.customerId);
    return this.persistRegistration(input, tx);
  }

  /** Internal registration for provisioned MCP repos authorized under `repositorios:provisionar` (spec 025 FR-002/FR-007). */
  async registerProvisioned(tenant: TenantContext, input: RepositoryCreate): Promise<RepositoryView> {
    ensureCustomer(tenant, "repositorios:provisionar", input.customerId);
    return this.persistRegistration(input);
  }

  async update(tenant: TenantContext, id: string, requested: RepositoryUpdate): Promise<RepositoryView> {
    const current = await this.requireLive(tenant, "repositorios:editar", id);
    const production = requested.productionBranch ?? current.productionBranch;
    if (!branchesDiffer(production, requested.integrationBranch ?? current.integrationBranch)) throw sameBranchProblem();
    const input = withSecretPolicy(tenant, current, requested);
    const gitUrl = input.gitUrl ?? current.gitUrl;
    if (typeof input.secretRefId === "string") await this.vault.assertBindable(input.secretRefId, current.customerId, gitUrl);
    const row = await this.repositories
      .update(id, updateData(input))
      .catch((error: unknown) => rethrowPrismaConflict(error, REPO_CONFLICTS, REPO_URL_CONFLICT));
    return toRepositoryView(row);
  }

  async remove(tenant: TenantContext, id: string): Promise<RepositoryView> {
    await this.load(tenant, "repositorios:eliminar", id);
    const mark = { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId };
    return toRepositoryView(await this.repositories.setDeleted(id, mark));
  }

  async restore(tenant: TenantContext, id: string): Promise<RepositoryView> {
    const current = await this.load(tenant, RESTORE, id);
    await this.customers.requireActive(current.customerId);
    await this.products.requireOwned(current.productId, current.customerId);
    const row = await this.repositories
      .setDeleted(id, { deletedAt: null, deletedBy: null })
      .catch((error: unknown) => rethrowPrismaConflict(error, REPO_CONFLICTS, REPO_URL_CONFLICT));
    return toRepositoryView(row);
  }

  /**
   * Active repository in the tenant scope for `permission` (404 when missing, foreign, deleted,
   * or when its customer or product is soft-deleted: scans, secrets and tools stop with them).
   */
  async requireActive(tenant: TenantContext, permission: string, id: string): Promise<RepositoryView> {
    return toRepositoryView(await this.requireLive(tenant, permission, id));
  }

  /**
   * Background jobs (generation, publish) re-read the repository without a tenant: the job was
   * authorized when it was accepted. Null when the repository, its product or customer is gone.
   */
  async findActiveForJob(id: string): Promise<RepositoryView | null> {
    const row = await this.repositories.findLive(id);
    return row === null ? null : toRepositoryView(row);
  }

  async markScanned(id: string, scan: { commitSha: string; fileCount: number }): Promise<void> {
    await this.repositories.markScanned(id, scan);
  }

  private async requireLive(tenant: TenantContext, permission: string, id: string): Promise<RepositoryRow> {
    await this.load(tenant, permission, id);
    const row = await this.repositories.findLive(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    return row;
  }

  private async load(tenant: TenantContext, permission: string, id: string): Promise<RepositoryRow> {
    const row = await this.repositories.findById(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, permission, row.customerId);
    return row;
  }
}
