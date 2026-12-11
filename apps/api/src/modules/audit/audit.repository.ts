import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface AuditRow {
  action: string;
  entity: string;
  entityType: string;
  entityId: string;
  actorId: string;
  subjectId: string | null;
  customerId: string | null;
  correlationId: string | null;
  result: string;
  metadata: Record<string, string>;
}

export interface AuditStoredRow extends AuditRow {
  id: string;
  at: Date;
}

interface AuditFilter {
  readonly scope: Prisma.AuditLogWhereInput;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly actorId?: string | undefined;
  readonly eventKey?: string | undefined;
  readonly customerId?: string | undefined;
}

export interface AuditPageRequest {
  readonly filter: AuditFilter;
  readonly skip: number;
  readonly take: number;
  readonly order: "asc" | "desc";
}

const SELECT = {
  id: true,
  action: true,
  entity: true,
  entityType: true,
  entityId: true,
  actorId: true,
  subjectId: true,
  customerId: true,
  correlationId: true,
  result: true,
  metadata: true,
  at: true,
} as const;

function whereOf(filter: AuditFilter): Prisma.AuditLogWhereInput {
  const at: Prisma.DateTimeFilter = {};
  if (filter.from !== undefined) at.gte = filter.from;
  if (filter.to !== undefined) at.lte = filter.to;
  const own: Prisma.AuditLogWhereInput = { at };
  if (filter.actorId !== undefined) own.actorId = filter.actorId;
  if (filter.eventKey !== undefined) own.action = filter.eventKey;
  if (filter.customerId !== undefined) own.customerId = filter.customerId;
  return { AND: [filter.scope, own] };
}

function toStored(row: Prisma.AuditLogGetPayload<{ select: typeof SELECT }>): AuditStoredRow {
  const metadata = typeof row.metadata === "object" && row.metadata !== null && !Array.isArray(row.metadata)
    ? Object.fromEntries(Object.entries(row.metadata).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]))
    : {};
  return { ...row, metadata };
}

/** Append-only: insert and read. There is no update or delete method (and the table has a trigger). */
@Injectable()
export class AuditRepository {
  constructor(private readonly prisma: PrismaService) {}

  insert(row: AuditRow): Promise<unknown> {
    const metadata: Prisma.InputJsonObject = row.metadata;
    return this.prisma.auditLog.create({ data: { ...row, metadata } });
  }

  /** Same insert on the root client, committed even if the open request transaction rolls back. */
  insertDetached(row: AuditRow): Promise<unknown> {
    return this.prisma.$detached(() => this.insert(row));
  }

  async page(request: AuditPageRequest): Promise<{ rows: AuditStoredRow[]; total: number }> {
    const where = whereOf(request.filter);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        select: SELECT,
        orderBy: { at: request.order },
        skip: request.skip,
        take: request.take,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { rows: rows.map(toStored), total };
  }
}
