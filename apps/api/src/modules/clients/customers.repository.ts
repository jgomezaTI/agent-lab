import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface CustomerRow {
  id: string;
  slug: string;
  displayName: string;
  status: string;
  createdAt: Date;
  deletedAt: Date | null;
}

const CUSTOMER_SELECT = {
  id: true,
  slug: true,
  displayName: true,
  status: true,
  createdAt: true,
  deletedAt: true,
} as const;

export interface CustomerPageArgs {
  where: unknown;
  skip: number;
  take: number;
  orderBy: Record<string, "asc" | "desc">;
}

@Injectable()
export class CustomersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async page(args: CustomerPageArgs): Promise<{ rows: CustomerRow[]; total: number }> {
    const where = args.where as Prisma.CustomerWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        select: CUSTOMER_SELECT,
        skip: args.skip,
        take: args.take,
        orderBy: args.orderBy,
      }),
      this.prisma.customer.count({ where }),
    ]);
    return { rows, total };
  }

  /** Unscoped lookup (deleted rows included) so the service can tell 404 from cross-tenant. */
  findById(id: string): Promise<CustomerRow | null> {
    return this.prisma.customer.findUnique({ where: { id }, select: CUSTOMER_SELECT });
  }

  create(data: { id: string; slug: string; displayName: string }): Promise<CustomerRow> {
    return this.prisma.customer.create({ data, select: CUSTOMER_SELECT });
  }

  update(id: string, data: { displayName?: string; status?: string }): Promise<CustomerRow> {
    return this.prisma.customer.update({ where: { id }, data, select: CUSTOMER_SELECT });
  }

  setDeleted(id: string, mark: { deletedAt: Date | null; deletedBy: string | null }): Promise<CustomerRow> {
    return this.prisma.customer.update({ where: { id }, data: mark, select: CUSTOMER_SELECT });
  }
}
