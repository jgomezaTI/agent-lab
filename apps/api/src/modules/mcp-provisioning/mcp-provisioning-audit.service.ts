import type { ProvisioningErrorCode } from "@agentlab/contracts/mcp-provisioning";
import { Injectable } from "@nestjs/common";
import { AuditService } from "../audit/index.js";
import type { TenantContext } from "../authz/index.js";
import type { ProvisioningJobRow } from "./mcp-provisioning.repository.js";

/** Emits append-only audit events for MCP repository provisioning without forbidden metadata keys. */
@Injectable()
export class McpProvisioningAuditService {
  constructor(private readonly audit: AuditService) {}

  private async recordJobEvent(
    job: ProvisioningJobRow,
    event: {
      readonly eventKey: "mcp_provisioning.started" | "mcp_provisioning.conflict_blocked" | "mcp_provisioning.failed";
      readonly result: "success" | "denied" | "failure";
      readonly actorId: string;
      readonly extra: Readonly<Record<string, string>>;
    },
  ): Promise<void> {
    await this.audit.record({
      eventKey: event.eventKey,
      result: event.result,
      actorId: event.actorId,
      subjectId: job.id,
      customerId: job.customerId,
      entityType: "McpRepoProvisioningJob",
      correlationId: job.correlationId,
      metadata: {
        customerId: job.customerId,
        productId: job.productId,
        jobId: job.id,
        githubOwner: job.githubOwner,
        repoName: job.repoName,
        ...event.extra,
      },
    });
  }

  async started(tenant: TenantContext, job: ProvisioningJobRow): Promise<void> {
    await this.recordJobEvent(job, {
      eventKey: "mcp_provisioning.started",
      result: "success",
      actorId: tenant.actorId,
      extra: { templateMode: job.templateMode },
    });
  }

  async succeeded(
    tenant: TenantContext,
    job: ProvisioningJobRow,
    details: { readonly repositoryId: string; readonly gitUrl: string },
  ): Promise<void> {
    await this.audit.record({
      eventKey: "clients.repository_registered",
      result: "success",
      actorId: tenant.actorId,
      subjectId: details.repositoryId,
      customerId: job.customerId,
      entityType: "Repository",
      correlationId: job.correlationId,
      metadata: {
        customerId: job.customerId,
        productId: job.productId,
        repositoryId: details.repositoryId,
        repoRole: "mcp_server",
        hasGitCredential: "true",
      },
    });
    await this.audit.record({
      eventKey: "mcp_provisioning.succeeded",
      result: "success",
      actorId: tenant.actorId,
      subjectId: details.repositoryId,
      customerId: job.customerId,
      entityType: "Repository",
      correlationId: job.correlationId,
      metadata: {
        customerId: job.customerId,
        productId: job.productId,
        jobId: job.id,
        repositoryId: details.repositoryId,
        gitUrl: details.gitUrl,
        productionBranch: job.productionBranch,
        integrationBranch: job.integrationBranch,
        templateMode: job.templateMode,
      },
    });
  }

  async outcomeFailed(tenant: TenantContext, job: ProvisioningJobRow, code: ProvisioningErrorCode): Promise<void> {
    const isConflict = code === "github_repo_already_exists";
    await this.recordJobEvent(job, {
      eventKey: isConflict ? "mcp_provisioning.conflict_blocked" : "mcp_provisioning.failed",
      result: isConflict ? "denied" : "failure",
      actorId: tenant.actorId,
      extra: isConflict ? { reason: code } : { errorCode: code },
    });
  }

  async staleTimedOut(stale: ProvisioningJobRow): Promise<void> {
    await this.recordJobEvent(stale, {
      eventKey: "mcp_provisioning.failed",
      result: "failure",
      actorId: stale.requestedBy,
      extra: { errorCode: "provisioning_timeout" },
    });
  }
}
