import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/index.js";

@Injectable()
export class AuthzRepository {
  constructor(private readonly prisma: PrismaService) {}

  async customerIdsFor(userId: string): Promise<string[]> {
    const rows = await this.prisma.userCustomerScope.findMany({
      where: { userId },
      select: { customerId: true },
    });
    return rows.map((row) => row.customerId);
  }

  async grant(userId: string, customerId: string): Promise<void> {
    await this.prisma.userCustomerScope.upsert({
      where: { userId_customerId: { userId, customerId } },
      create: { userId, customerId },
      update: {},
    });
  }
}
