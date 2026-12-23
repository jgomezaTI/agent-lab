import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface ProductRepositoryProjection {
  id: string;
  repoRole: string;
  gitUrl: string;
  productionBranch: string;
  integrationBranch: string;
}

export interface ProductRow {
  id: string;
  customerId: string;
  slug: string;
  displayName: string;
  stackType: string;
  createdAt: Date;
  deletedAt: Date | null;
  customer: {
    slug: string;
    displayName: string;
  };
  repositories: ProductRepositoryProjection[];
}

const PRODUCT_SELECT = {
  id: true,
  customerId: true,
  slug: true,
  displayName: true,
  stackType: true,
  createdAt: true,
  deletedAt: true,
  customer: {
    select: {
      slug: true,
      displayName: true,
    },
  },
  repositories: {
    where: { deletedAt: null },
    select: {
      id: true,
      repoRole: true,
      gitUrl: true,
      productionBranch: true,
      integrationBranch: true,
    },
  },
} as const;

@Injectable()
export class ProductsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async page(args: {
    where: unknown;
    skip: number;
    take: number;
    orderBy: Record<string, "asc" | "desc">;
  }): Promise<{ rows: ProductRow[]; total: number }> {
    const where = args.where as Prisma.ProductWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        select: PRODUCT_SELECT,
        skip: args.skip,
        take: args.take,
        orderBy: args.orderBy,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { rows, total };
  }

  findById(id: string): Promise<ProductRow | null> {
    return this.prisma.product.findUnique({ where: { id }, select: PRODUCT_SELECT });
  }

  create(data: { id: string; customerId: string; slug: string; displayName: string; stackType: string }): Promise<ProductRow> {
    return this.prisma.product.create({ data, select: PRODUCT_SELECT });
  }

  update(id: string, data: { displayName?: string; stackType?: string }): Promise<ProductRow> {
    return this.prisma.product.update({ where: { id }, data, select: PRODUCT_SELECT });
  }

  setDeleted(id: string, mark: { deletedAt: Date | null; deletedBy: string | null }): Promise<ProductRow> {
    return this.prisma.product.update({ where: { id }, data: mark, select: PRODUCT_SELECT });
  }
}
