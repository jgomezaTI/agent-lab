import { Injectable } from "@nestjs/common";
import { PrismaService, type AppTransaction } from "../prisma/index.js";

export interface CreateProvisioningJobInput {
  readonly id: string;
  readonly customerId: string;
  readonly productId: string;
  readonly requestedBy: string;
  readonly githubOwner: string;
  readonly repoName: string;
  readonly templateMode: string;
  readonly templateRepo: string | null;
  readonly productionBranch: string;
  readonly integrationBranch: string;
  readonly secretRefId: string | null;
  readonly correlationId: string | null;
}

export interface ProvisioningJobRow extends CreateProvisioningJobInput {
  readonly status: string;
  readonly repositoryId: string | null;
  readonly remoteRepoUrl: string | null;
  readonly errorCode: string | null;
  readonly createdAt: Date;
  readonly completedAt: Date | null;
}

export interface FinishProvisioningJobInput {
  readonly status: "succeeded" | "conflict" | "failed";
  readonly repositoryId?: string | null;
  readonly remoteRepoUrl?: string | null;
  readonly errorCode?: string | null;
  readonly completedAt: Date;
}

const JOB_SELECT = {
  id: true,
  customerId: true,
  productId: true,
  requestedBy: true,
  githubOwner: true,
  repoName: true,
  templateMode: true,
  templateRepo: true,
  productionBranch: true,
  integrationBranch: true,
  secretRefId: true,
  status: true,
  repositoryId: true,
  remoteRepoUrl: true,
  errorCode: true,
  correlationId: true,
  createdAt: true,
  completedAt: true,
} as const;

const LATEST_JOBS_LIMIT = 20;
/** Registering the repository inside the job lock is a few local DB writes; bounded generously. */
const COMPLETE_TRANSACTION = { maxWait: 5000, timeout: 15_000 } as const;

@Injectable()
export class McpProvisioningRepository {
  constructor(private readonly prisma: PrismaService) {}

  createActive(data: CreateProvisioningJobInput): Promise<ProvisioningJobRow | null> {
    return this.prisma.$transaction(async (tx) => {
      if (data.secretRefId !== null) {
        const locked = await tx.$queryRaw<{ status: string; deleted_at: Date | null }[]>`
          SELECT status, deleted_at FROM secret_references WHERE id = ${data.secretRefId} FOR SHARE
        `;
        const row = locked[0];
        if (row === undefined || row.status !== "active" || row.deleted_at !== null) {
          return null;
        }
      }
      return tx.mcpRepoProvisioningJob.create({
        data: { ...data, status: "provisioning" },
        select: JOB_SELECT,
      });
    });
  }

  setRemoteRepoUrl(id: string, remoteRepoUrl: string): Promise<ProvisioningJobRow> {
    return this.prisma.mcpRepoProvisioningJob.update({
      where: { id },
      data: { remoteRepoUrl },
      select: JOB_SELECT,
    });
  }

  /** Closes a job only while it is still provisioning, so a stale sweep result is never overwritten (O-3). */
  async finish(id: string, input: FinishProvisioningJobInput): Promise<ProvisioningJobRow> {
    await this.prisma.mcpRepoProvisioningJob.updateMany({
      where: { id, status: "provisioning" },
      data: {
        status: input.status,
        completedAt: input.completedAt,
        ...(input.repositoryId === undefined ? {} : { repositoryId: input.repositoryId }),
        ...(input.remoteRepoUrl === undefined ? {} : { remoteRepoUrl: input.remoteRepoUrl }),
        ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
      },
    });
    return this.prisma.mcpRepoProvisioningJob.findUniqueOrThrow({ where: { id }, select: JOB_SELECT });
  }

  /**
   * N-4 / R3-3: locks the job row FOR UPDATE (the stale sweep's conditional UPDATE waits on it), and only
   * while it is still provisioning registers the repository and closes the job as succeeded, atomically
   * from the sweep's point of view. Returns the closed row, or the current row when the sweep already closed it.
   */
  completeIfActive<T extends { readonly id: string }>(
    id: string,
    register: (tx: AppTransaction) => Promise<T>,
    completion: { readonly remoteRepoUrl: string; readonly completedAt: Date },
  ): Promise<{ readonly isCompleted: boolean; readonly row: ProvisioningJobRow; readonly repository: T | null }> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM mcp_repo_provisioning_jobs WHERE id = ${id} FOR UPDATE`;
      if (locked[0]?.status !== "provisioning") {
        const row = await tx.mcpRepoProvisioningJob.findUniqueOrThrow({ where: { id }, select: JOB_SELECT });
        return { isCompleted: false, row, repository: null };
      }
      // N-5: the registration writes through this same transaction client.
      const repository = await register(tx);
      const row = await tx.mcpRepoProvisioningJob.update({
        where: { id },
        data: {
          status: "succeeded",
          repositoryId: repository.id,
          remoteRepoUrl: completion.remoteRepoUrl,
          completedAt: completion.completedAt,
        },
        select: JOB_SELECT,
      });
      return { isCompleted: true, row, repository };
    }, COMPLETE_TRANSACTION);
  }

  listByProduct(productId: string): Promise<ProvisioningJobRow[]> {
    return this.prisma.mcpRepoProvisioningJob.findMany({
      where: { productId },
      orderBy: { createdAt: "desc" },
      take: LATEST_JOBS_LIMIT,
      select: JOB_SELECT,
    });
  }

  async hasActiveJobForSecret(secretRefId: string): Promise<boolean> {
    const count = await this.prisma.mcpRepoProvisioningJob.count({
      where: { secretRefId, status: "provisioning" },
    });
    return count > 0;
  }

  async sweepStale(cutoff: Date, now: Date): Promise<ProvisioningJobRow[]> {
    const stale = await this.prisma.mcpRepoProvisioningJob.findMany({
      where: { status: "provisioning", createdAt: { lt: cutoff } },
      select: JOB_SELECT,
    });
    const swept: ProvisioningJobRow[] = [];
    for (const job of stale) {
      const updated = await this.prisma.mcpRepoProvisioningJob.updateMany({
        where: { id: job.id, status: "provisioning" },
        data: { status: "failed", errorCode: "provisioning_timeout", completedAt: now },
      });
      if (updated.count > 0) swept.push(job);
    }
    return swept;
  }
}
