import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { ValidationProblem } from "../../http/problem.js";
import { ClientsController } from "./clients.controller.js";
import { clientsPermissions, productsPermissions, repositoriesPermissions } from "./clients.permissions.js";
import { CustomersRepository, type CustomerRow } from "./customers.repository.js";
import { CustomersService } from "./customers.service.js";
import { ProductsController } from "./products.controller.js";
import { ProductsRepository, type ProductRow } from "./products.repository.js";
import { ProductsService } from "./products.service.js";
import { RepositoriesController } from "./repositories.controller.js";
import { RepositoriesRepository, type RepositoryRow } from "./repositories.repository.js";
import { RepositoriesService } from "./repositories.service.js";

const STACK = "moodle5-portal";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-10T12:00:00Z");
const ids = { uuid: () => "44444444-4444-4444-8444-444444444444", bytes: () => Buffer.alloc(0) };
const clock = { now: () => NOW.getTime() };
const ALL: readonly string[] = [
  ...clientsPermissions.actions.map((a) => `clients:${a.code}`),
  ...productsPermissions.actions.map((a) => `productos:${a.code}`),
  ...repositoriesPermissions.actions.map((a) => `repositorios:${a.code}`),
] as const;

function tenant(customerIds: string[], extra: string[] = []): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: [...ALL, ...extra] });
}

function customer(id: string, deletedAt: Date | null = null): CustomerRow {
  return { id, slug: "enaex", displayName: "Enaex", status: "active", createdAt: NOW, deletedAt };
}

function repository(overrides: Partial<RepositoryRow> = {}): RepositoryRow {
  return {
    id: "r1",
    customerId: A,
    productId: P,
    repoRole: "mcp_server",
    gitUrl: "https://github.com/mas/mcp.git",
    productionBranch: "master",
    integrationBranch: "testing",
    allowedPaths: [],
    forbiddenPaths: ["secrets"],
    secretRefId: null,
    lastScannedCommitSha: null,
    lastScannedFileCount: null,
    createdAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function customersRepo(rows: Record<string, CustomerRow>): CustomersRepository {
  return {
    page: (args: unknown) => Promise.resolve({ rows: Object.values(rows), total: Object.keys(rows).length, args }),
    findById: (id: string) => Promise.resolve(rows[id] ?? null),
    create: (data: { id: string }) => Promise.resolve(customer(data.id)),
    update: (id: string) => Promise.resolve({ ...customer(id), displayName: "Nuevo" }),
    setDeleted: (id: string, mark: { deletedAt: Date | null }) => Promise.resolve(customer(id, mark.deletedAt)),
  } as unknown as CustomersRepository;
}

describe("AC-02 customers service", () => {
  const service = (rows: Record<string, CustomerRow>, granted: string[] = []) =>
    new CustomersService(customersRepo(rows), { grant: (_u: string, c: string) => Promise.resolve(granted.push(c)) } as never, ids, clock);

  it("AC-02 lists with filters and maps rows to views", async () => {
    const page = await service({ [A]: customer(A) }).list(await tenant([A]), { page: 1, pageSize: 20, sort: "slug", order: "asc", q: "en", status: "active" });
    expect(page).toMatchObject({ total: 1, items: [{ id: A, deletedAt: null, createdAt: NOW.toISOString() }] });
  });

  it("AC-02 creates a client and grants the non-global creator", async () => {
    const granted: string[] = [];
    const view = await service({}, granted).create(await tenant([]), { slug: "enaex", displayName: "Enaex" });
    expect(view.id).toBe(ids.uuid());
    expect(granted).toEqual([ids.uuid()]);
    const globalGranted: string[] = [];
    await service({}, globalGranted).create(await tenant([], ["plataforma:global"]), { slug: "x1", displayName: "X" });
    expect(globalGranted).toEqual([]);
  });

  it("AC-02 updates, soft-deletes and restores in scope; 404 when missing or foreign", async () => {
    const rows = { [A]: customer(A), [B]: customer(B) };
    const scoped = await tenant([A]);
    expect((await service(rows).update(scoped, A, { displayName: "Nuevo", status: "inactive" })).displayName).toBe("Nuevo");
    expect((await service(rows).remove(scoped, A)).deletedAt).toBe(NOW.toISOString());
    expect((await service(rows).restore(scoped, A)).deletedAt).toBeNull();
    await expect(service(rows).update(scoped, B, {})).rejects.toThrow(NotFoundException);
    await expect(service(rows).remove(scoped, "missing")).rejects.toThrow(NotFoundException);
  });

  it("AC-02 requireActive rejects deleted or unknown customers", async () => {
    await expect(service({ [A]: customer(A, NOW) }).requireActive(A)).rejects.toThrow(NotFoundException);
    await expect(service({}).requireActive(A)).rejects.toThrow(NotFoundException);
    expect((await service({ [A]: customer(A) }).requireActive(A)).id).toBe(A);
  });
});

const product: ProductRow = { id: P, customerId: A, slug: "lms", displayName: "LMS", stackType: STACK, createdAt: NOW, deletedAt: null };

function productsService(rows: Record<string, ProductRow> = { [P]: product }): ProductsService {
  const repo = {
    page: () => Promise.resolve({ rows: Object.values(rows), total: 1 }),
    findById: (id: string) => Promise.resolve(rows[id] ?? null),
    create: () => Promise.resolve(product),
  } as unknown as ProductsRepository;
  const customers = { requireActive: () => Promise.resolve(customer(A)) } as unknown as CustomersService;
  return new ProductsService(repo, customers, ids);
}

describe("AC-02 products service", () => {
  it("AC-02 lists, filters by customer and blocks foreign filters (AC-03)", async () => {
    const scoped = await tenant([A]);
    expect((await productsService().list(scoped, { page: 1, pageSize: 20, sort: "slug", order: "asc", customerId: A })).total).toBe(1);
    await expect(productsService().list(scoped, { page: 1, pageSize: 20, sort: "slug", order: "asc", customerId: B })).rejects.toThrow(ForbiddenException);
  });

  it("AC-02 creates in scope and validates product ownership", async () => {
    const scoped = await tenant([A]);
    expect((await productsService().create(scoped, { customerId: A, slug: "lms", displayName: "LMS", stackType: STACK })).id).toBe(P);
    await expect(productsService().create(scoped, { customerId: B, slug: "lms", displayName: "LMS", stackType: STACK })).rejects.toThrow(ForbiddenException);
    await expect(productsService().requireOwned(P, B)).rejects.toThrow(ValidationProblem);
    await expect(productsService({}).requireOwned(P, A)).rejects.toThrow(ValidationProblem);
  });
});

function repositoriesService(rows: Record<string, RepositoryRow>, isBindable = true): RepositoriesService {
  const repo = {
    page: () => Promise.resolve({ rows: Object.values(rows), total: Object.keys(rows).length }),
    findById: (id: string) => Promise.resolve(rows[id] ?? null),
    create: (data: Partial<RepositoryRow>) => Promise.resolve(repository(data)),
    update: (id: string, data: Partial<RepositoryRow>) => Promise.resolve(repository({ id, ...data })),
    setDeleted: (id: string, mark: { deletedAt: Date | null }) => Promise.resolve(repository({ id, deletedAt: mark.deletedAt })),
    markScanned: () => Promise.resolve(repository()),
  } as unknown as RepositoriesRepository;
  const customers = { requireActive: () => Promise.resolve(customer(A)) } as unknown as CustomersService;
  const vault = { assertBindable: () => (isBindable ? Promise.resolve() : Promise.reject(new ValidationProblem([]))) };
  return new RepositoriesService(repo, customers, productsService(), vault as never, ids, clock);
}

describe("AC-02 repositories service", () => {
  const input = {
    customerId: A,
    productId: P,
    repoRole: "mcp_server" as const,
    gitUrl: "https://github.com/mas/mcp.git",
    productionBranch: "master",
    integrationBranch: "testing",
    allowedPaths: [],
    forbiddenPaths: ["secrets"],
    secretRefId: null,
  };

  it("AC-02 registers a repository and checks the bound secret", async () => {
    const scoped = await tenant([A]);
    expect((await repositoriesService({}).register(scoped, input)).repoRole).toBe("mcp_server");
    await expect(repositoriesService({}, false).register(scoped, { ...input, secretRefId: A })).rejects.toThrow(ValidationProblem);
    await expect(repositoriesService({}).register(scoped, { ...input, customerId: B })).rejects.toThrow(ForbiddenException);
  });

  it("AC-02 rejects an update that makes both branches equal", async () => {
    const scoped = await tenant([A]);
    const service = repositoriesService({ r1: repository() });
    await expect(service.update(scoped, "r1", { integrationBranch: "master" })).rejects.toThrow(ValidationProblem);
    const updated = await service.update(scoped, "r1", { allowedPaths: ["src"], secretRefId: A, gitUrl: undefined });
    expect(updated.allowedPaths).toEqual(["src"]);
  });

  it("AC-02 lists with filters, soft-deletes, restores and marks scans", async () => {
    const scoped = await tenant([A]);
    const service = repositoriesService({ r1: repository() });
    const page = await service.list(scoped, { page: 1, pageSize: 20, sort: "createdAt", order: "asc", customerId: A, productId: P, repoRole: "mcp_server", includeDeleted: true });
    expect(page.total).toBe(1);
    expect((await service.remove(scoped, "r1")).deletedAt).toBe(NOW.toISOString());
    expect((await service.restore(scoped, "r1")).deletedAt).toBeNull();
    await expect(service.markScanned("r1", { commitSha: "abc", fileCount: 1 })).resolves.toBeUndefined();
  });

  it("AC-03 requireActive hides foreign, missing and deleted repositories", async () => {
    const scoped = await tenant([A]);
    const service = repositoriesService({ r1: repository(), r2: repository({ id: "r2", customerId: B }), r3: repository({ id: "r3", deletedAt: NOW }) });
    expect((await service.requireActive(scoped, "repositorios:ver", "r1")).id).toBe("r1");
    for (const id of ["r2", "r3", "nope"]) {
      await expect(service.requireActive(scoped, "repositorios:ver", id)).rejects.toThrow(NotFoundException);
    }
  });
});

describe("AC-02 thin controllers delegate to services", () => {
  it("AC-02 every handler forwards tenant and input", async () => {
    const scoped = await tenant([A]);
    const echo = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => Promise.resolve({ name, args }) });
    const clients = new ClientsController(echo as never);
    const products = new ProductsController(echo as never);
    const repos = new RepositoriesController(echo as never);
    const query = { page: 1, pageSize: 20, sort: "slug" as const, order: "asc" as const };
    const results = await Promise.all([
      clients.list(scoped, query),
      clients.create(scoped, { slug: "a1", displayName: "A" }),
      clients.update(scoped, { id: A }, {}),
      clients.remove(scoped, { id: A }),
      clients.restore(scoped, { id: A }),
      products.list(scoped, query),
      products.create(scoped, { customerId: A, slug: "p1", displayName: "P", stackType: "moodle3" }),
      repos.list(scoped, { ...query, sort: "createdAt" }),
      repos.register(scoped, {} as never),
      repos.update(scoped, { id: "r1" }, {}),
      repos.remove(scoped, { id: "r1" }),
      repos.restore(scoped, { id: "r1" }),
    ]);
    expect(results.map((result) => (result as unknown as { name: string }).name)).toEqual([
      "list", "create", "update", "remove", "restore", "list", "create", "list", "register", "update", "remove", "restore",
    ]);
  });
});

describe("AC-02 clients repositories use only their own Prisma delegates", () => {
  const delegate = (row: unknown) => ({
    findMany: () => Promise.resolve([row]),
    count: () => Promise.resolve(1),
    findUnique: () => Promise.resolve(row),
    create: () => Promise.resolve(row),
    update: () => Promise.resolve(row),
  });
  const prisma = {
    customer: delegate(customer(A)),
    product: delegate(product),
    repository: delegate(repository()),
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
    const products = new ProductsRepository(prisma as never);
    expect((await products.page(window)).rows).toHaveLength(1);
    expect(await products.findById(P)).toMatchObject({ id: P });
    expect(await products.create({ id: P, customerId: A, slug: "p1", displayName: "P", stackType: "moodle3" })).toMatchObject({ id: P });
    const repos = new RepositoriesRepository(prisma as never);
    expect((await repos.page(window)).total).toBe(1);
    expect(await repos.findById("r1")).toMatchObject({ id: "r1" });
    expect(await repos.create({ id: "r1", customerId: A, productId: P, repoRole: "mcp_server", gitUrl: "https://x.test/a.git" })).toMatchObject({ id: "r1" });
    expect(await repos.update("r1", {})).toMatchObject({ id: "r1" });
    expect(await repos.setDeleted("r1", { deletedAt: null, deletedBy: null })).toMatchObject({ id: "r1" });
    expect(await repos.markScanned("r1", { commitSha: "a", fileCount: 1 })).toMatchObject({ id: "r1" });
  });

  it("AC-02 a unique violation on create becomes 409", async () => {
    const failing = Object.assign(customersRepo({}), { create: () => Promise.reject(Object.assign(new Error("dup"), { code: "P2002" })) });
    const service = new CustomersService(failing, { grant: () => Promise.resolve() } as never, ids, clock);
    await expect(service.create(await tenant([A]), { slug: "enaex", displayName: "Enaex" })).rejects.toThrow(ConflictException);
  });
});
