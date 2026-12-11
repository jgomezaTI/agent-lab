import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/index.js";

/** Readiness probe of PostgreSQL. No model access: one `SELECT 1`. */
@Injectable()
export class HealthRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ping(): Promise<boolean> {
    await this.prisma.$queryRaw`SELECT 1`;
    return true;
  }
}
