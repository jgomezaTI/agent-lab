import { ConflictException } from "@nestjs/common";
import { skipFor, type Page } from "@agentlab/contracts/pagination";

export interface PageQuery<S extends string> {
  readonly page: number;
  readonly pageSize: number;
  readonly sort: S;
  readonly order: "asc" | "desc";
}

/** Prisma skip/take/orderBy for a validated page query (sort field is whitelisted by the contract). */
export function pageWindow<S extends string>(query: PageQuery<S>): {
  skip: number;
  take: number;
  orderBy: Record<S, "asc" | "desc">;
} {
  return {
    skip: skipFor(query.page, query.pageSize),
    take: query.pageSize,
    orderBy: { [query.sort]: query.order } as Record<S, "asc" | "desc">,
  };
}

export function toPage<T>(items: readonly T[], total: number, query: { page: number; pageSize: number }): Page<T> {
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/** Prisma unique violation (P2002), raised by the partial unique indexes on active rows. */
export function rethrowConflict(error: unknown, reason: string): never {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === "P2002") throw new ConflictException({ reason });
  throw error;
}
