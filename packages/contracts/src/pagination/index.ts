import { z } from "zod";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const SORT_ORDERS = ["asc", "desc"] as const;

export type SortOrder = (typeof SORT_ORDERS)[number];

/** Page number in web URL search state; an invalid value falls back to the first page. */
export const pageSearch = z.coerce.number().int().min(1).optional().catch(undefined);

/** Server-side pagination with a whitelisted sort field. The first field is the default sort. */
export type PaginationShape<T extends readonly [string, ...string[]]> = {
  page: z.ZodDefault<z.ZodCoercedNumber>;
  pageSize: z.ZodDefault<z.ZodCoercedNumber>;
  sort: z.ZodDefault<z.ZodEnum<{ [K in T[number]]: K }>>;
  order: z.ZodDefault<z.ZodEnum<{ asc: "asc"; desc: "desc" }>>;
};

export function paginationQuery<const T extends readonly [string, ...string[]]>(sortFields: T): z.ZodObject<PaginationShape<T>> {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
    sort: z.enum(sortFields).default(sortFields[0]),
    order: z.enum(SORT_ORDERS).default("asc"),
  });
}

/** Query-string boolean: only the literal strings "true" and "false" are accepted. */
export const queryFlag = z.enum(["true", "false"]).transform((value) => value === "true");

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export function skipFor(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
}

/** Runtime check for a `Page<T>` response (the SPA parses every JSON body; no casts). */
export function pageResponseSchema<T>(item: z.ZodType<T>): z.ZodType<Page<T>> {
  return z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  });
}
