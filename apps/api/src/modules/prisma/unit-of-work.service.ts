import { Injectable } from "@nestjs/common";
import { PrismaService, type TransactionOptions } from "./prisma.service.js";

/**
 * Runs work inside one database transaction. Repositories called inside it use that
 * transaction automatically (PrismaService resolves delegates from AsyncLocalStorage),
 * and nested units join the outer one.
 */
@Injectable()
export class UnitOfWork {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.prisma.$transaction(() => work(), options);
  }
}
