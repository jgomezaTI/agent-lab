import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface KnowledgeServerRow {
  id: string;
  customerId: string;
  clientId: string;
  baseUrl: string;
  bearerSecretRefId: string;
  status: string;
  lastSyncStatus: string;
  lastErrorCode: string | null;
  corpusVersionHash: string | null;
  documentCount: number;
  quarantinedCount: number;
  toolNames: string[];
  checks: unknown;
  lastSyncedAt: Date | null;
  createdAt: Date;
}

/** Fields a probe refreshes (registration and every sync). */
export interface ProbeSnapshot {
  status: string;
  lastSyncStatus: string;
  lastErrorCode: string | null;
  corpusVersionHash: string | null;
  documentCount: number;
  quarantinedCount: number;
  toolNames: string[];
  checks: Prisma.InputJsonValue;
  lastSyncedAt: Date;
}

export type KnowledgeServerWrite = Pick<KnowledgeServerRow, "id" | "customerId" | "clientId" | "baseUrl" | "bearerSecretRefId"> & ProbeSnapshot & { createdById: string };

export interface PageArgs {
  where: unknown;
  skip: number;
  take: number;
  orderBy: Record<string, "asc" | "desc">;
}

const SELECT = {
  id: true,
  customerId: true,
  clientId: true,
  baseUrl: true,
  bearerSecretRefId: true,
  status: true,
  lastSyncStatus: true,
  lastErrorCode: true,
  corpusVersionHash: true,
  documentCount: true,
  quarantinedCount: true,
  toolNames: true,
  checks: true,
  lastSyncedAt: true,
  createdAt: true,
} as const;

/** Rows of a soft-deleted customer are hidden with it. */
const LIVE = { deletedAt: null, customer: { deletedAt: null } } as const;

/** Persistence of the knowledge MCP registry. Only this module touches `knowledge_mcp_servers`. */
@Injectable()
export class KnowledgeMcpRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(args: PageArgs): Promise<{ rows: KnowledgeServerRow[]; total: number }> {
    const where = { AND: [args.where as Prisma.KnowledgeMcpServerWhereInput, LIVE] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.knowledgeMcpServer.findMany({ where, select: SELECT, skip: args.skip, take: args.take, orderBy: args.orderBy }),
      this.prisma.knowledgeMcpServer.count({ where }),
    ]);
    return { rows, total };
  }

  find(id: string): Promise<KnowledgeServerRow | null> {
    return this.prisma.knowledgeMcpServer.findFirst({ where: { id, ...LIVE }, select: SELECT });
  }

  create(row: KnowledgeServerWrite): Promise<KnowledgeServerRow> {
    return this.prisma.knowledgeMcpServer.create({ data: row, select: SELECT });
  }

  update(id: string, snapshot: ProbeSnapshot): Promise<KnowledgeServerRow> {
    return this.prisma.knowledgeMcpServer.update({ where: { id }, data: snapshot, select: SELECT });
  }

  /** Live servers (customer not deleted either) whose bearer is this vault secret. */
  liveServersUsing(secretRefId: string): Promise<number> {
    return this.prisma.knowledgeMcpServer.count({ where: { bearerSecretRefId: secretRefId, ...LIVE } });
  }
}
