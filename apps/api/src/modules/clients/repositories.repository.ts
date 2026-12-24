import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService, type AppTransaction } from "../prisma/index.js";

export interface RepositoryRow {
  id: string;
  customerId: string;
  productId: string;
  repoRole: string;
  gitUrl: string;
  productionBranch: string;
  integrationBranch: string;
  allowedPaths: string[];
  forbiddenPaths: string[];
  secretRefId: string | null;
  lastScannedCommitSha: string | null;
  lastScannedFileCount: number | null;
  createdAt: Date;
  deletedAt: Date | null;
}

export interface RepositoryWrite {
  gitUrl?: string;
  productionBranch?: string;
  integrationBranch?: string;
  allowedPaths?: string[];
  forbiddenPaths?: string[];
  secretRefId?: string | null;
}

const REPOSITORY_SELECT = {
  id: true,
  customerId: true,
  productId: true,
  repoRole: true,
  gitUrl: true,
  productionBranch: true,
  integrationBranch: true,
  allowedPaths: true,
  forbiddenPaths: true,
  secretRefId: true,
  lastScannedCommitSha: true,
  lastScannedFileCount: true,
  createdAt: true,
  deletedAt: true,
} as const;

/** A repository is usable only while its customer and product are live too (soft delete does not cascade). */
export const LIVE_PARENTS = { customer: { deletedAt: null }, product: { deletedAt: null } } as const;

@Injectable()
export class RepositoriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async page(args: {
    where: unknown;
    skip: number;
    take: number;
    orderBy: Record<string, "asc" | "desc">;
  }): Promise<{ rows: RepositoryRow[]; total: number }> {
    const where = args.where as Prisma.RepositoryWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.repository.findMany({
        where,
        select: REPOSITORY_SELECT,
        skip: args.skip,
        take: args.take,
        orderBy: args.orderBy,
      }),
      this.prisma.repository.count({ where }),
    ]);
    return { rows, total };
  }

  findById(id: string): Promise<RepositoryRow | null> {
    return this.prisma.repository.findUnique({ where: { id }, select: REPOSITORY_SELECT });
  }

  /** Live repository whose customer and product are live; `null` otherwise. */
  findLive(id: string): Promise<RepositoryRow | null> {
    return this.prisma.repository.findFirst({ where: { id, ...LIVE_PARENTS }, select: REPOSITORY_SELECT });
  }

  create(
    data: RepositoryWrite & { id: string; customerId: string; productId: string; repoRole: string; gitUrl: string },
    tx: Pick<AppTransaction, "repository"> = this.prisma,
  ): Promise<RepositoryRow> {
    return tx.repository.create({ data, select: REPOSITORY_SELECT });
  }

  update(id: string, data: RepositoryWrite): Promise<RepositoryRow> {
    return this.prisma.repository.update({ where: { id }, data, select: REPOSITORY_SELECT });
  }

  setDeleted(id: string, mark: { deletedAt: Date | null; deletedBy: string | null }): Promise<RepositoryRow> {
    return this.prisma.repository.update({ where: { id }, data: mark, select: REPOSITORY_SELECT });
  }

  markScanned(id: string, scan: { commitSha: string; fileCount: number }): Promise<RepositoryRow> {
    return this.prisma.repository.update({
      where: { id },
      data: { lastScannedCommitSha: scan.commitSha, lastScannedFileCount: scan.fileCount },
      select: REPOSITORY_SELECT,
    });
  }
}
