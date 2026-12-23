import { describe, expect, it } from "vitest";
import { CustomersRepository } from "./customers.repository.js";
import { ProductsRepository } from "./products.repository.js";
import { RepositoriesRepository } from "./repositories.repository.js";

const A = "11111111-1111-4111-8111-111111111111";
const P = "33333333-3333-4333-8333-333333333333";

describe("AC-02 clients repositories use only their own Prisma delegates", () => {
  const delegate = (row: unknown) => ({
    findMany: () => Promise.resolve([row]),
    count: () => Promise.resolve(1),
    findUnique: () => Promise.resolve(row),
    findFirst: () => Promise.resolve(row),
    create: () => Promise.resolve(row),
    update: () => Promise.resolve(row),
  });
  const prisma = {
    customer: delegate({ id: A }),
    product: delegate({ id: P }),
    repository: delegate({ id: "r1" }),
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const window = { where: {}, skip: 0, take: 20, orderBy: { createdAt: "asc" as const } };

  it("AC-02 customers, products and repositories repositories round-trip", async () => {
    const customers = new CustomersRepository(prisma as never);
    expect((await customers.page(window)).total).toBe(1);
    expect(await customers.findById(A)).toMatchObject({ id: A });
    expect(await customers.create({ id: A, slug: "s1", displayName: "S" })).toMatchObject({ id: A });
    expect(await customers.update(A, { displayName: "S" })).toMatchObject({ id: A });
    expect(await customers.setDeleted(A, { deletedAt: null, deletedBy: null })).toMatchObject({ id: A });
    expect(await customers.isSecretBoundByCustomer("s1")).toBe(true);
    const products = new ProductsRepository(prisma as never);
    expect((await products.page(window)).rows).toHaveLength(1);
    expect(await products.findById(P)).toMatchObject({ id: P });
    expect(await products.create({ id: P, customerId: A, slug: "p1", displayName: "P", stackType: "moodle3" })).toMatchObject({ id: P });
    expect(await products.update(P, { displayName: "P" })).toMatchObject({ id: P });
    expect(await products.setDeleted(P, { deletedAt: null, deletedBy: null })).toMatchObject({ id: P });
    const repos = new RepositoriesRepository(prisma as never);
    expect((await repos.page(window)).total).toBe(1);
    expect(await repos.findById("r1")).toMatchObject({ id: "r1" });
    expect(await repos.findLive("r1")).toMatchObject({ id: "r1" });
    expect(await repos.create({ id: "r1", customerId: A, productId: P, repoRole: "mcp_server", gitUrl: "https://x.test/a.git" })).toMatchObject({ id: "r1" });
    expect(await repos.update("r1", {})).toMatchObject({ id: "r1" });
    expect(await repos.setDeleted("r1", { deletedAt: null, deletedBy: null })).toMatchObject({ id: "r1" });
    expect(await repos.markScanned("r1", { commitSha: "a", fileCount: 1 })).toMatchObject({ id: "r1" });
  });
});
