import { DEFAULT_MCP_FORBIDDEN_PATHS, MCP_PROVISIONING_MESSAGES, type McpProvisioningJobListResponse, type McpProvisioningJobView, type McpProvisionRequest, type McpProvisionResponse, type ProvisioningErrorCode, type ProvisioningStatus, type TemplateMode } from "@agentlab/contracts/mcp-provisioning";
import { Logger, HttpStatus, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { isoOrNull, rethrowPrismaConflict } from "../../http/page.js";
import { ConflictProblem, RemoteProblem, ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, hasCustomerPermission, type TenantContext } from "../authz/index.js";
import { CustomersService, ProductsService, RepositoriesService } from "../clients/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { VaultService } from "../vault/index.js";
import { McpProvisioningAuditService } from "./mcp-provisioning-audit.service.js";
import { McpProvisioningRepository, type ProvisioningJobRow } from "./mcp-provisioning.repository.js";
import { GITHUB_PROVISIONING_PORT, ProvisioningRemoteError, STALE_PROVISIONING_MS, type GitHubProvisioningPort } from "./mcp-provisioning.token.js";
import { StarterBlueprintService } from "./starter-blueprint.service.js";

const SECRET_VIEW_PERM = "secretos:ver";

const ACTIVE_LOCK_CONFLICT = {
  reason: "provisioning_in_progress",
  path: "productId",
  message: MCP_PROVISIONING_MESSAGES.inProgress.i18nKey,
} as const;

const LOCK_MATCHES = [
  { constraint: "mcp_repo_provisioning_jobs_active_product_key", conflict: ACTIVE_LOCK_CONFLICT },
] as const;

const ERROR_MESSAGES: Readonly<Record<ProvisioningErrorCode, string>> = {
  github_repo_already_exists: MCP_PROVISIONING_MESSAGES.repoExists.i18nKey,
  mcp_repo_already_assigned: MCP_PROVISIONING_MESSAGES.alreadyAssigned.i18nKey,
  provisioning_in_progress: MCP_PROVISIONING_MESSAGES.inProgress.i18nKey,
  template_non_compliant: MCP_PROVISIONING_MESSAGES.templateNonCompliant.i18nKey,
  github_unauthorized: MCP_PROVISIONING_MESSAGES.unauthorized.i18nKey,
  github_rate_limited: MCP_PROVISIONING_MESSAGES.timeout.i18nKey,
  github_timeout: MCP_PROVISIONING_MESSAGES.timeout.i18nKey,
  provisioning_timeout: MCP_PROVISIONING_MESSAGES.timeout.i18nKey,
  github_remote_failed: MCP_PROVISIONING_MESSAGES.remoteFailed.i18nKey,
  remote_init_failed: MCP_PROVISIONING_MESSAGES.partialFailure.i18nKey,
  missing_org_credential: MCP_PROVISIONING_MESSAGES.secretPermissionRequired.i18nKey,
  audit_log_failed: MCP_PROVISIONING_MESSAGES.auditFailed.i18nKey,
};

function toJobView(row: ProvisioningJobRow, canViewSecrets: boolean): McpProvisioningJobView {
  return {
    id: row.id,
    customerId: row.customerId,
    productId: row.productId,
    requestedBy: row.requestedBy,
    githubOwner: row.githubOwner,
    repoName: row.repoName,
    templateMode: row.templateMode as TemplateMode,
    templateRepo: row.templateRepo,
    productionBranch: row.productionBranch,
    integrationBranch: row.integrationBranch,
    secretRefId: canViewSecrets ? row.secretRefId : null,
    hasGitCredential: row.secretRefId !== null,
    status: row.status as ProvisioningStatus,
    repositoryId: row.repositoryId,
    remoteRepoUrl: row.remoteRepoUrl,
    errorCode: row.errorCode as ProvisioningErrorCode | null,
    correlationId: row.correlationId,
    createdAt: row.createdAt.toISOString(),
    completedAt: isoOrNull(row.completedAt),
  };
}

function buildHttpError(error: ProvisioningRemoteError, jobId: string): Error {
  const message = ERROR_MESSAGES[error.code];
  const remoteMeta = error.remoteRepoUrl === undefined ? {} : { remoteRepoUrl: error.remoteRepoUrl };
  if (error.httpStatus === HttpStatus.CONFLICT) {
    return new ConflictProblem({
      reason: error.code,
      path: "repoName",
      message,
      meta: { jobId, ...(error.remoteRepoUrl === undefined ? {} : { existingGitUrl: error.remoteRepoUrl }) },
    });
  }
  if (error.httpStatus === HttpStatus.UNPROCESSABLE_ENTITY) {
    return new ValidationProblem([{ path: "templateRepo", code: error.code, message }], { jobId, ...remoteMeta });
  }
  return new RemoteProblem({ status: error.httpStatus, code: error.code, message, meta: { jobId, ...remoteMeta } });
}

@Injectable()
export class McpProvisioningService implements OnModuleInit {
  constructor(
    private readonly jobs: McpProvisioningRepository,
    private readonly products: ProductsService,
    private readonly customers: CustomersService,
    private readonly repositories: RepositoriesService,
    private readonly vault: VaultService,
    private readonly auditLog: McpProvisioningAuditService,
    private readonly blueprint: StarterBlueprintService,
    @Inject(GITHUB_PROVISIONING_PORT) private readonly github: GitHubProvisioningPort,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.sweepStaleJobs();
  }

  async listJobs(tenant: TenantContext, productId: string): Promise<McpProvisioningJobListResponse> {
    const product = await this.products.requireLive(tenant, "repositorios:ver", productId);
    const canViewSecrets = hasCustomerPermission(tenant, SECRET_VIEW_PERM, product.customerId);
    const rows = await this.jobs.listByProduct(productId);
    return { items: rows.map((row) => toJobView(row, canViewSecrets)) };
  }

  async provision(
    tenant: TenantContext,
    target: { readonly productId: string; readonly correlationId: string },
    input: McpProvisionRequest,
  ): Promise<McpProvisionResponse> {
    const product = await this.products.requireLive(tenant, "repositorios:provisionar", target.productId);
    if (product.mcpRepo.isConnected) {
      throw new ConflictProblem({
        reason: "mcp_repo_already_assigned",
        path: "productId",
        message: MCP_PROVISIONING_MESSAGES.alreadyAssigned.i18nKey,
        customerId: product.customerId,
      });
    }
    await this.assertConfiguredOwner(product.customerId, input.githubOwner);
    const secretRefId = await this.resolveSecretRefId(tenant, product.customerId, input.secretRefId);
    await this.sweepStaleJobs();
    const job = await this.acquireLock(
      tenant,
      { productId: product.id, customerId: product.customerId, correlationId: target.correlationId, secretRefId },
      input,
    );
    const token = await this.revealLockedToken(job.id, secretRefId, product.customerId);
    await this.recordStartOrFail(tenant, job);

    let createdRemoteUrl: string | undefined;
    try {
      const starterFiles = input.templateMode === "builtin" ? this.blueprint.loadStarterFiles() : [];
      const remote = await this.github.provisionRepository({
        token,
        githubOwner: input.githubOwner,
        repoName: input.repoName,
        templateMode: input.templateMode,
        templateRepo: input.templateMode === "github_template" ? (input.templateRepo ?? null) : null,
        productionBranch: input.productionBranch,
        integrationBranch: input.integrationBranch,
        starterFiles,
        onRepositoryCreated: async (remoteRepoUrl) => {
          createdRemoteUrl = remoteRepoUrl;
          await this.jobs.setRemoteRepoUrl(job.id, remoteRepoUrl);
        },
      });
      return await this.finalizeSuccess(tenant, { job, remoteUrl: remote.gitUrl, secretRefId }, input);
    } catch (error) {
      // Late completion refused because the sweep already closed the job: keep that response as is.
      if (error instanceof RemoteProblem) throw error;
      const httpError = await this.handleFailure(tenant, { job, createdRemoteUrl }, error);
      throw httpError;
    }
  }

  /** O-1: when the organization has a configured GitHub owner, the request must target it (case-insensitive). */
  private async assertConfiguredOwner(customerId: string, githubOwner: string): Promise<void> {
    const org = await this.customers.requireActive(customerId);
    const configured: unknown = org.mcpGithubOwner;
    if (typeof configured === "string" && configured.trim() !== "" && configured.toLowerCase() !== githubOwner.toLowerCase()) {
      throw new ValidationProblem([
        { path: "githubOwner", code: "github_owner_mismatch", message: MCP_PROVISIONING_MESSAGES.ownerMismatch.i18nKey },
      ]);
    }
  }

  private async resolveSecretRefId(
    tenant: TenantContext,
    customerId: string,
    requestedSecretId: string | null | undefined,
  ): Promise<string> {
    let secretRefId: string | null;
    if (typeof requestedSecretId === "string") {
      ensureCustomer(tenant, SECRET_VIEW_PERM, customerId);
      secretRefId = requestedSecretId;
    } else {
      const org = await this.customers.requireActive(customerId);
      secretRefId = org.mcpSecretRefId;
    }
    if (secretRefId === null) {
      throw new ValidationProblem([
        { path: "secretRefId", code: "missing_org_credential", message: MCP_PROVISIONING_MESSAGES.secretPermissionRequired.i18nKey },
      ]);
    }
    await this.vault.assertCustomerMcpSecret(secretRefId, customerId);
    return secretRefId;
  }

  private async acquireLock(
    tenant: TenantContext,
    ctx: { readonly productId: string; readonly customerId: string; readonly correlationId: string; readonly secretRefId: string },
    input: McpProvisionRequest,
  ): Promise<ProvisioningJobRow> {
    const job = await this.jobs
      .createActive({
        id: this.ids.uuid(),
        customerId: ctx.customerId,
        productId: ctx.productId,
        requestedBy: tenant.actorId,
        githubOwner: input.githubOwner,
        repoName: input.repoName,
        templateMode: input.templateMode,
        templateRepo: input.templateMode === "github_template" ? (input.templateRepo ?? null) : null,
        productionBranch: input.productionBranch,
        integrationBranch: input.integrationBranch,
        secretRefId: ctx.secretRefId,
        correlationId: ctx.correlationId,
      })
      .catch((error: unknown) => rethrowPrismaConflict(error, LOCK_MATCHES, ACTIVE_LOCK_CONFLICT));
    if (job === null) {
      throw new ValidationProblem([
        { path: "secretRefId", code: "missing_org_credential", message: MCP_PROVISIONING_MESSAGES.secretPermissionRequired.i18nKey },
      ]);
    }
    return job;
  }

  private async revealLockedToken(jobId: string, secretRefId: string, customerId: string): Promise<string> {
    const token = await this.vault.revealBound({ secretRefId, customerId, providerType: "github_pat", url: "https://github.com" });
    if (token === null) {
      await this.jobs.finish(jobId, {
        status: "failed",
        errorCode: "missing_org_credential",
        completedAt: new Date(this.clock.now()),
      });
      throw new ValidationProblem([
        { path: "secretRefId", code: "missing_org_credential", message: MCP_PROVISIONING_MESSAGES.secretPermissionRequired.i18nKey },
      ]);
    }
    return token;
  }

  private async recordStartOrFail(tenant: TenantContext, job: ProvisioningJobRow): Promise<void> {
    try {
      await this.auditLog.started(tenant, job);
    } catch {
      try {
        await this.jobs.finish(job.id, { status: "failed", errorCode: "audit_log_failed", completedAt: new Date(this.clock.now()) });
      } catch (closeError) {
        // N-6 / R6-1: a failed close must not replace the audit_log_failed response; the stale sweep closes the job later.
        Logger.warn(`mcp_provisioning audit_log_failed close failed: ${closeError instanceof Error ? closeError.name : "unknown"}`);
      }
      const message = MCP_PROVISIONING_MESSAGES.auditFailed.i18nKey;
      throw new RemoteProblem({ status: HttpStatus.INTERNAL_SERVER_ERROR, code: "audit_log_failed", message, meta: { jobId: job.id } });
    }
  }

  private async finalizeSuccess(
    tenant: TenantContext,
    ctx: { readonly job: ProvisioningJobRow; readonly remoteUrl: string; readonly secretRefId: string },
    input: McpProvisionRequest,
  ): Promise<McpProvisionResponse> {
    const outcome = await this.jobs.completeIfActive(
      ctx.job.id,
      (tx) =>
        this.repositories.registerProvisionedIn(tx, tenant, {
          customerId: ctx.job.customerId,
          productId: ctx.job.productId,
          repoRole: "mcp_server",
          gitUrl: ctx.remoteUrl,
          productionBranch: input.productionBranch,
          integrationBranch: input.integrationBranch,
          allowedPaths: [],
          forbiddenPaths: [...DEFAULT_MCP_FORBIDDEN_PATHS],
          secretRefId: ctx.secretRefId,
        }),
      { remoteRepoUrl: ctx.remoteUrl, completedAt: new Date(this.clock.now()) },
    );
    if (!outcome.isCompleted || outcome.repository === null) {
      // The sweep already closed this job (failed / provisioning_timeout). The remote repository was created on
      // GitHub and is deliberately left in place (never deleted); it is not registered in AgentLab, and the caller
      // can connect it with the standard repository registration using meta.remoteRepoUrl.
      throw new RemoteProblem({
        status: HttpStatus.GATEWAY_TIMEOUT,
        code: "provisioning_timeout",
        message: MCP_PROVISIONING_MESSAGES.timeout.i18nKey,
        meta: { jobId: ctx.job.id, remoteRepoUrl: ctx.remoteUrl },
      });
    }
    const repository = outcome.repository;
    const completed = outcome.row;
    await this.auditLog.succeeded(tenant, ctx.job, { repositoryId: repository.id, gitUrl: ctx.remoteUrl });
    const canViewSecrets = hasCustomerPermission(tenant, SECRET_VIEW_PERM, ctx.job.customerId);
    return { job: toJobView(completed, canViewSecrets), repository };
  }

  private async handleFailure(
    tenant: TenantContext,
    ctx: { readonly job: ProvisioningJobRow; readonly createdRemoteUrl: string | undefined },
    error: unknown,
  ): Promise<Error> {
    const normalized =
      error instanceof ProvisioningRemoteError
        ? error
        : new ProvisioningRemoteError(
            ctx.createdRemoteUrl === undefined ? "github_remote_failed" : "remote_init_failed",
            HttpStatus.BAD_GATEWAY,
            ctx.createdRemoteUrl,
          );
    const remoteUrl = normalized.remoteRepoUrl ?? ctx.createdRemoteUrl;
    const isConflict = normalized.code === "github_repo_already_exists";
    await this.jobs.finish(ctx.job.id, {
      status: isConflict ? "conflict" : "failed",
      ...(remoteUrl === undefined ? {} : { remoteRepoUrl: remoteUrl }),
      errorCode: normalized.code,
      completedAt: new Date(this.clock.now()),
    });
    await this.auditLog.outcomeFailed(tenant, ctx.job, normalized.code);
    return buildHttpError(new ProvisioningRemoteError(normalized.code, normalized.httpStatus, remoteUrl), ctx.job.id);
  }

  private async sweepStaleJobs(): Promise<void> {
    const now = new Date(this.clock.now());
    const cutoff = new Date(this.clock.now() - STALE_PROVISIONING_MS);
    const swept = await this.jobs.sweepStale(cutoff, now);
    for (const stale of swept) {
      await this.auditLog.staleTimedOut(stale);
    }
  }
}
