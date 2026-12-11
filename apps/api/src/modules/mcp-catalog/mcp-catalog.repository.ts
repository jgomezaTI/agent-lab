import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface ToolRow {
  id: string;
  customerId: string;
  productId: string;
  repositoryId: string;
  toolName: string;
  category: string;
  riskTier: string;
  lifecycleStatus: string;
  templateVersion: string | null;
  sourceFilePath: string;
  contractComplianceJson: unknown;
  isCompliant: boolean;
  prUrl: string | null;
  featureBranch: string | null;
  approvedById: string | null;
  createdAt: Date;
}

export interface ToolWrite {
  id: string;
  customerId: string;
  productId: string;
  repositoryId: string;
  toolName: string;
  category: string;
  riskTier: string;
  templateVersion: string | null;
  sourceFilePath: string;
  compliance: Record<string, boolean>;
  isCompliant: boolean;
}

const TOOL_SELECT = {
  id: true,
  customerId: true,
  productId: true,
  repositoryId: true,
  toolName: true,
  category: true,
  riskTier: true,
  lifecycleStatus: true,
  templateVersion: true,
  sourceFilePath: true,
  contractComplianceJson: true,
  isCompliant: true,
  prUrl: true,
  featureBranch: true,
  approvedById: true,
  createdAt: true,
} as const;

function createData(tool: ToolWrite): Prisma.McpToolRecordUncheckedCreateInput {
  return {
    id: tool.id,
    customerId: tool.customerId,
    productId: tool.productId,
    repositoryId: tool.repositoryId,
    toolName: tool.toolName,
    category: tool.category,
    riskTier: tool.riskTier,
    templateVersion: tool.templateVersion,
    sourceFilePath: tool.sourceFilePath,
    contractComplianceJson: tool.compliance,
    isCompliant: tool.isCompliant,
  };
}

export interface ToolStatusWrite {
  lifecycleStatus: string;
  prUrl?: string;
  featureBranch?: string;
  approvedById?: string;
}

/** Tools of a soft-deleted customer, product or repository are hidden and frozen. */
export const LIVE_OWNERS = { customer: { deletedAt: null }, product: { deletedAt: null }, repository: { deletedAt: null } } as const;

@Injectable()
export class McpCatalogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async page(args: {
    where: unknown;
    skip: number;
    take: number;
    orderBy: Record<string, "asc" | "desc">;
  }): Promise<{ rows: ToolRow[]; total: number }> {
    const where = args.where as Prisma.McpToolRecordWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.mcpToolRecord.findMany({
        where,
        select: TOOL_SELECT,
        skip: args.skip,
        take: args.take,
        orderBy: args.orderBy,
      }),
      this.prisma.mcpToolRecord.count({ where }),
    ]);
    return { rows, total };
  }

  findById(id: string): Promise<ToolRow | null> {
    return this.prisma.mcpToolRecord.findUnique({ where: { id }, select: TOOL_SELECT });
  }

  /** Live tool whose customer, product and repository are live; `null` otherwise. */
  findLive(id: string): Promise<ToolRow | null> {
    return this.prisma.mcpToolRecord.findFirst({ where: { id, ...LIVE_OWNERS }, select: TOOL_SELECT });
  }

  /** Live tools of one repository (the soft-delete extension adds `deletedAt: null`). */
  listActive(repositoryId: string): Promise<ToolRow[]> {
    return this.prisma.mcpToolRecord.findMany({ where: { repositoryId }, select: TOOL_SELECT });
  }

  create(tool: ToolWrite): Promise<ToolRow> {
    return this.prisma.mcpToolRecord.create({ data: createData(tool), select: TOOL_SELECT });
  }

  /** Re-scan refresh: compliance and source metadata change, lifecycle status does not. */
  refresh(id: string, tool: ToolWrite): Promise<ToolRow> {
    return this.prisma.mcpToolRecord.update({
      where: { id },
      data: {
        category: tool.category,
        riskTier: tool.riskTier,
        templateVersion: tool.templateVersion,
        sourceFilePath: tool.sourceFilePath,
        contractComplianceJson: tool.compliance,
        isCompliant: tool.isCompliant,
      },
      select: TOOL_SELECT,
    });
  }

  setStatus(id: string, change: ToolStatusWrite): Promise<ToolRow> {
    return this.prisma.mcpToolRecord.update({ where: { id }, data: change, select: TOOL_SELECT });
  }
}
