import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface ArtifactRow {
  filePath: string;
  changeType: string;
  linesAdded: number;
  linesRemoved: number;
  sha256: string;
}

export interface ProposalRow {
  id: string;
  customerId: string;
  productId: string;
  repositoryId: string;
  mode: string;
  prompt: string;
  toolName: string | null;
  riskTier: string;
  status: string;
  baseBranch: string;
  targetBranch: string;
  baseCommitSha: string | null;
  featureBranch: string | null;
  diffText: string | null;
  contractReportJson: unknown;
  errorCode: string | null;
  prNumber: number | null;
  prUrl: string | null;
  correlationId: string | null;
  requestedById: string;
  approvedById: string | null;
  createdAt: Date;
}

export interface ProposalWrite {
  id: string;
  customerId: string;
  productId: string;
  repositoryId: string;
  mode: string;
  prompt: string;
  toolName: string | null;
  riskTier: string;
  baseBranch: string;
  targetBranch: string;
  correlationId: string | null;
  requestedById: string;
}

/** Columns a background step may set. JSON columns take plain data (copied before storage). */
export interface ProposalUpdate {
  status?: string;
  baseCommitSha?: string | null;
  featureBranch?: string | null;
  diffText?: string | null;
  contractReport?: unknown;
  validationReport?: unknown;
  errorCode?: string | null;
  prNumber?: number | null;
  prUrl?: string | null;
  approvedById?: string | null;
}

const PROPOSAL_SELECT = {
  id: true,
  customerId: true,
  productId: true,
  repositoryId: true,
  mode: true,
  prompt: true,
  toolName: true,
  riskTier: true,
  status: true,
  baseBranch: true,
  targetBranch: true,
  baseCommitSha: true,
  featureBranch: true,
  diffText: true,
  contractReportJson: true,
  errorCode: true,
  prNumber: true,
  prUrl: true,
  correlationId: true,
  requestedById: true,
  approvedById: true,
  createdAt: true,
} as const;

const ARTIFACT_SELECT = { filePath: true, changeType: true, linesAdded: true, linesRemoved: true, sha256: true } as const;
/** Proposals of a soft-deleted customer, product or repository are hidden. */
const LIVE = { deletedAt: null, customer: { deletedAt: null }, product: { deletedAt: null }, repository: { deletedAt: null } } as const;

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function updateData(change: ProposalUpdate): Prisma.ChangeProposalUncheckedUpdateInput {
  const { contractReport, validationReport, ...columns } = change;
  const data: Prisma.ChangeProposalUncheckedUpdateInput = { ...columns };
  if (contractReport !== undefined) data.contractReportJson = json(contractReport);
  if (validationReport !== undefined) data.validationReportJson = json(validationReport);
  return data;
}

@Injectable()
export class McpFactoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async page(args: { where: unknown; skip: number; take: number; orderBy: Record<string, "asc" | "desc"> }): Promise<{ rows: ProposalRow[]; total: number }> {
    const where = { AND: [args.where as Prisma.ChangeProposalWhereInput, LIVE] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.changeProposal.findMany({ where, select: PROPOSAL_SELECT, skip: args.skip, take: args.take, orderBy: args.orderBy }),
      this.prisma.changeProposal.count({ where }),
    ]);
    return { rows, total };
  }

  /** Live proposal (owners live too); `null` otherwise. */
  findLive(id: string): Promise<ProposalRow | null> {
    return this.prisma.changeProposal.findFirst({ where: { id, ...LIVE }, select: PROPOSAL_SELECT });
  }

  artifacts(proposalId: string): Promise<ArtifactRow[]> {
    return this.prisma.generatedFileArtifact.findMany({ where: { proposalId }, select: ARTIFACT_SELECT, orderBy: { filePath: "asc" } });
  }

  create(proposal: ProposalWrite): Promise<ProposalRow> {
    return this.prisma.changeProposal.create({ data: { ...proposal, status: "queued" }, select: PROPOSAL_SELECT });
  }

  /** Compare-and-set on `status`: true when this caller moved the proposal (concurrent steps lose). */
  async transition(id: string, from: readonly string[], change: ProposalUpdate): Promise<boolean> {
    const { count } = await this.prisma.changeProposal.updateMany({ where: { id, status: { in: [...from] } }, data: updateData(change) });
    return count === 1;
  }

  update(id: string, change: ProposalUpdate): Promise<ProposalRow> {
    return this.prisma.changeProposal.update({ where: { id }, data: updateData(change), select: PROPOSAL_SELECT });
  }

  async addArtifacts(proposalId: string, artifacts: readonly (ArtifactRow & { id: string })[]): Promise<void> {
    if (artifacts.length === 0) return;
    await this.prisma.generatedFileArtifact.createMany({ data: artifacts.map((artifact) => ({ ...artifact, proposalId })) });
  }

  /** Proposals a crashed process left in flight. */
  /** In-flight rows last updated before `staleBefore` (the boot sweep). */
  findInFlight(staleBefore: Date): Promise<ProposalRow[]> {
    return this.prisma.changeProposal.findMany({
      where: { status: { in: ["queued", "generating", "publishing"] }, deletedAt: null, updatedAt: { lt: staleBefore } },
      select: PROPOSAL_SELECT,
    });
  }
}
