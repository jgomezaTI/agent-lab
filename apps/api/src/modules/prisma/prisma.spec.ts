import { describe, expect, it } from "vitest";
import { INCLUDE_DELETED, liveOnly, mentionsDeletedAt, SOFT_DELETE_MODELS } from "./soft-delete.token.js";
import { PrismaService } from "./prisma.service.js";
import { UnitOfWork } from "./unit-of-work.service.js";

const MODELS = [
  "user", "permission", "userPermission", "refreshToken", "userCustomerScope", "auditLog", "rateLimitBucket",
  "customer", "product", "repository", "secretReference", "secretVersion", "repoScanSnapshot", "mcpToolRecord",
] as const;

describe("AC-02 soft-delete extension", () => {
  it("AC-02 adds deletedAt: null for whitelisted models unless the caller filters on deletedAt", () => {
    expect(liveOnly("Customer", {})).toEqual({ where: { deletedAt: null } });
    expect(liveOnly("Product", { where: { customerId: "c1" } })).toEqual({ where: { AND: [{ customerId: "c1" }, { deletedAt: null }] } });
    expect(liveOnly("Repository", { where: { AND: [{ id: "r1" }, INCLUDE_DELETED] } })).toEqual({ where: { AND: [{ id: "r1" }, INCLUDE_DELETED] } });
    expect(liveOnly("McpToolRecord", { where: { deletedAt: { not: null } } })).toEqual({ where: { deletedAt: { not: null } } });
    expect(liveOnly("SecretReference", { where: { status: "revoked" } })).toEqual({ where: { status: "revoked" } });
    expect(liveOnly("Repository", { data: { gitUrl: "x" }, where: { customerId: "c1" } })).toEqual({ data: { gitUrl: "x" }, where: { AND: [{ customerId: "c1" }, { deletedAt: null }] } });
    expect(liveOnly("Repository", { by: ["customerId"], _count: true })).toEqual({ by: ["customerId"], _count: true, where: { deletedAt: null } });
    expect(SOFT_DELETE_MODELS.includes("User")).toBe(false);
  });

  it("AC-02 only top-level and AND/OR/NOT branches count as an explicit deletedAt filter", () => {
    expect(mentionsDeletedAt({ customer: { deletedAt: null } })).toBe(false);
    expect(mentionsDeletedAt({ OR: [{ deletedAt: null }] })).toBe(true);
    expect(mentionsDeletedAt({ NOT: { deletedAt: null } })).toBe(true);
    expect(mentionsDeletedAt({ createdAt: new Date(0) })).toBe(false);
    expect(mentionsDeletedAt(null)).toBe(false);
  });
});

describe("AC-06 PrismaService request transactions", () => {
  function service(): { prisma: PrismaService; calls: string[] } {
    const calls: string[] = [];
    const delegates = (label: string): Record<string, unknown> =>
      Object.fromEntries<unknown>([
        ...MODELS.map((model): [string, unknown] => [model, `${label}:${model}`]),
        ["$executeRaw", (): string => `${label}:exec`] as [string, unknown],
        ["$queryRaw", (): string => `${label}:query`] as [string, unknown],
      ]);
    const tx = delegates("tx");
    const client = {
      ...delegates("root"),
      $transaction: (work: unknown): Promise<unknown> => {
        calls.push(typeof work === "function" ? "interactive" : "batch");
        return typeof work === "function" ? (work as (t: unknown) => Promise<unknown>)(tx) : Promise.all(work as unknown[]);
      },
      $disconnect: (): Promise<void> => {
        calls.push("disconnect");
        return Promise.resolve();
      },
    };
    return { prisma: new PrismaService(client as never), calls };
  }

  it("AC-06 delegates resolve to the open transaction inside $transaction(fn) and nest", async () => {
    const { prisma, calls } = service();
    for (const model of MODELS) expect(prisma[model]).toBe(`root:${model}`);
    expect(prisma.inTransaction).toBe(false);
    const seen = await prisma.$transaction(async () => {
      const inner = await prisma.$transaction(() => Promise.resolve(prisma.customer));
      const batch = await prisma.$transaction([Promise.resolve(1), Promise.resolve(2)] as const);
      return { inner, batch, raw: [Reflect.apply(prisma.$executeRaw, null, []), Reflect.apply(prisma.$queryRaw, null, [])], open: prisma.inTransaction };
    });
    expect(seen).toEqual({ inner: "tx:customer", batch: [1, 2], raw: ["tx:exec", "tx:query"], open: true });
    expect(await prisma.$transaction([Promise.resolve("a")] as const)).toEqual(["a"]);
    expect(calls).toEqual(["interactive", "batch"]);
    expect(await new UnitOfWork(prisma).run(() => Promise.resolve(prisma.product))).toBe("tx:product");
    const detached = await prisma.$transaction(() => prisma.$detached(() => Promise.resolve({ model: prisma.refreshToken, open: prisma.inTransaction })));
    expect(detached).toEqual({ model: "root:refreshToken", open: false });
    await prisma.onModuleDestroy();
    expect(calls.at(-1)).toBe("disconnect");
  });
});
