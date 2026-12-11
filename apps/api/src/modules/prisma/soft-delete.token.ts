import { Prisma } from "../../generated/prisma/client.js";

/**
 * Models with soft delete + restore. Reads on them only return live rows unless the
 * caller filters on `deletedAt` itself (for example with INCLUDE_DELETED).
 * SecretReference is left out on purpose: its lifecycle is the `status` column.
 */
export const SOFT_DELETE_MODELS: readonly string[] = ["Customer", "Product", "Repository", "McpToolRecord"];

/** Explicit opt-out: matches live and deleted rows. */
export const INCLUDE_DELETED = { OR: [{ deletedAt: null }, { deletedAt: { not: null } }] } as const;

const COMBINATORS: readonly string[] = ["AND", "OR", "NOT"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
}

/** True when the top level (or an AND/OR/NOT branch) already filters on `deletedAt`. */
export function mentionsDeletedAt(where: unknown): boolean {
  if (Array.isArray(where)) return where.some(mentionsDeletedAt);
  if (!isRecord(where)) return false;
  return Object.entries(where).some(([key, inner]) => key === "deletedAt" || (COMBINATORS.includes(key) && mentionsDeletedAt(inner)));
}

export function liveOnly<T>(model: string, args: T): T {
  if (!SOFT_DELETE_MODELS.includes(model)) return args;
  const current = (isRecord(args) ? args : {}) as { where?: unknown };
  if (mentionsDeletedAt(current.where)) return args;
  const where = current.where === undefined ? { deletedAt: null } : { AND: [current.where, { deletedAt: null }] };
  return { ...current, where } as T;
}

/**
 * Reads that hide soft-deleted rows. Deliberately not covered:
 * - findUnique(OrThrow): by-id loads must still see deleted rows to answer restore and 404 vs 403.
 * - update/delete/upsert (single row): they target a row the service already loaded and checked;
 *   restore itself is an update of a deleted row.
 * updateMany and deleteMany are filtered: a bulk write never silently touches deleted rows.
 */
export const softDeleteExtension = Prisma.defineExtension({
  name: "soft-delete",
  query: {
    $allModels: {
      findMany({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      findFirst({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      findFirstOrThrow({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      count({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      updateMany({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      deleteMany({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      aggregate({ model, args, query }) {
        return query(liveOnly(model, args));
      },
      groupBy({ model, args, query }) {
        return query(liveOnly(model, args));
      },
    },
  },
});
