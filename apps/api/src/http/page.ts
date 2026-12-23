import { ConflictException } from "@nestjs/common";
import { skipFor, type Page } from "@agentlab/contracts/pagination";
import { ConflictProblem, type ConflictProblemInput } from "./problem.js";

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

function collectStrings(value: unknown, depth: number, out: string[]): void {
  const MAX_DEPTH = 6;
  if (depth > MAX_DEPTH || value === null || value === undefined) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, depth + 1, out);
    return;
  }
  if (typeof value === "object") {
    for (const entry of Object.values(value as Record<string, unknown>)) collectStrings(entry, depth + 1, out);
  }
}

function prismaMetaText(error: unknown): string {
  if (typeof error !== "object" || error === null) return "";
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message);
  collectStrings((error as { meta?: unknown }).meta, 0, parts);
  return parts.join(" ");
}

export interface ConflictMatch {
  readonly constraint: string;
  readonly conflict: ConflictProblemInput;
}

/** Maps a Prisma P2002 unique violation to a structured 409 ConflictProblem by constraint name. */
export function rethrowPrismaConflict(
  error: unknown,
  matches: readonly ConflictMatch[],
  fallback: ConflictProblemInput,
): never {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code !== "P2002") throw error;
  const haystack = prismaMetaText(error);
  const matched = matches.find((entry) => haystack.includes(entry.constraint));
  throw new ConflictProblem(matched === undefined ? fallback : matched.conflict);
}
