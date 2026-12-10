import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface SnapshotRow {
  id: string;
  customerId: string;
  repositoryId: string;
  commitSha: string | null;
  branch: string;
  scannedFileCount: number;
  discoveredEndpointsJson: unknown;
  discoveredToolsCount: number;
  status: string;
  diagnosticsJson: unknown;
  createdAt: Date;
}

export interface SnapshotWrite {
  id: string;
  customerId: string;
  repositoryId: string;
  commitSha: string | null;
  branch: string;
  scannedFileCount: number;
  discoveredEndpoints: Prisma.InputJsonValue;
  discoveredToolsCount: number;
  status: string;
  diagnostics: Prisma.InputJsonValue;
}

const SNAPSHOT_LIMIT = 50;

@Injectable()
export class RepoScannerRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(snapshot: SnapshotWrite): Promise<SnapshotRow> {
    const { discoveredEndpoints, diagnostics, ...rest } = snapshot;
    return this.prisma.repoScanSnapshot.create({
      data: { ...rest, discoveredEndpointsJson: discoveredEndpoints, diagnosticsJson: diagnostics },
    });
  }

  listForRepository(repositoryId: string): Promise<SnapshotRow[]> {
    return this.prisma.repoScanSnapshot.findMany({
      where: { repositoryId },
      orderBy: { createdAt: "desc" },
      take: SNAPSHOT_LIMIT,
    });
  }
}
