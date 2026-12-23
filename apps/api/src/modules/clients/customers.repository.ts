import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface CustomerRow {
  id: string;
  slug: string;
  displayName: string;
  status: string;
  mcpGithubOwner: string | null;
  mcpTemplateRepo: string | null;
  mcpProductionBranch: string;
  mcpIntegrationBranch: string;
  mcpSecretRefId: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

const CUSTOMER_SELECT = {
  id: true,
  slug: true,
  displayName: true,
  status: true,
  mcpGithubOwner: true,
  mcpTemplateRepo: true,
  mcpProductionBranch: true,
  mcpIntegrationBranch: true,
  mcpSecretRefId: true,
  createdAt: true,
  deletedAt: true,
} as const;

export interface CustomerPageArgs {
  where: unknown;
  skip: number;
  take: number;
  orderBy: Record<string, "asc" | "desc">;
}

export interface CustomerCreateData {
  id: string;
  slug: string;
  displayName: string;
  mcpGithubOwner?: string | null;
  mcpTemplateRepo?: string | null;
  mcpProductionBranch?: string;
  mcpIntegrationBranch?: string;
}

export interface CustomerUpdateData {
  displayName?: string;
  status?: string;
  mcpGithubOwner?: string | null;
  mcpTemplateRepo?: string | null;
  mcpProductionBranch?: string;
  mcpIntegrationBranch?: string;
  mcpSecretRefId?: string | null;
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

  /** True while any non-deleted customer (active or inactive) references this Vault secret. */
  async isSecretBoundByCustomer(secretRefId: string): Promise<boolean> {
    const count = await this.prisma.customer.count({ where: { mcpSecretRefId: secretRefId, deletedAt: null } });
    return count > 0;
  }

  create(data: CustomerCreateData): Promise<CustomerRow> {
    return this.prisma.customer.create({ data, select: CUSTOMER_SELECT });
  }

  update(id: string, data: CustomerUpdateData): Promise<CustomerRow> {
    return this.prisma.customer.update({ where: { id }, data, select: CUSTOMER_SELECT });
  }

  setDeleted(
    id: string,
    mark: { deletedAt: Date | null; deletedBy: string | null; mcpSecretRefId?: string | null },
  ): Promise<CustomerRow> {
    return this.prisma.customer.update({ where: { id }, data: mark, select: CUSTOMER_SELECT });
  }
}
