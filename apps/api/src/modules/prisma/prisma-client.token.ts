import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "../../generated/prisma/client.js";
import { softDeleteExtension } from "./soft-delete.token.js";

/** Injection token for the extended Prisma client (one pool per process). */
export const PRISMA_CLIENT = Symbol("PRISMA_CLIENT");

const extend = (client: PrismaClient) => client.$extends(softDeleteExtension);

export type AppPrismaClient = ReturnType<typeof extend>;
export type AppTransaction = Omit<AppPrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

export function createAppClient(url: string): AppPrismaClient {
  return extend(new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: url })) }));
}
