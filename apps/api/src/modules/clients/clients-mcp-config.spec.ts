import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { ConflictProblem, ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { SecretBindingRegistry } from "../vault/index.js";
import { clientsPermissions, productsPermissions, repositoriesPermissions } from "./clients.permissions.js";
import { CustomerMcpSecretBindings } from "./customer-mcp-bindings.service.js";
import type { CustomersRepository, CustomerRow } from "./customers.repository.js";
import { CustomersService } from "./customers.service.js";
import type { ProductsRepository, ProductRow } from "./products.repository.js";
import { ProductsService } from "./products.service.js";
import type { RepositoriesRepository, RepositoryRow } from "./repositories.repository.js";
import { RepositoriesService } from "./repositories.service.js";

const A = "11111111-1111-4111-8111-111111111111";
const P = "33333333-3333-4333-8333-333333333333";
const S = "55555555-5555-4555-8555-555555555555";
const R = "66666666-6666-4666-8666-666666666666";
const SECRETOS_VER = "secretos:ver";
const NOW = new Date("2026-12-23T12:00:00Z");
const ids = { uuid: () => R, bytes: () => Buffer.alloc(0) };
const clock = { now: () => NOW.getTime() };
const ALL: readonly string[] = [
  ...clientsPermissions.actions.map((a) => `clients:${a.code}`),
  ...productsPermissions.actions.map((a) => `productos:${a.code}`),
  ...repositoriesPermissions.actions.map((a) => `repositorios:${a.code}`),
];

function tenant(customerIds: string[], permissions: readonly string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: [...permissions] });
}

function makeCustomer(overrides: Partial<CustomerRow> = {}): CustomerRow {
  return {
    id: A,
    slug: "enaex",
    displayName: "Enaex",
    status: "active",
    mcpGithubOwner: "mas-consultores",
    mcpTemplateRepo: "mas-consultores/mcp-starter",
    mcpProductionBranch: "master",
    mcpIntegrationBranch: "testing",
    mcpSecretRefId: S,
    createdAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

describe("024 AC-01..04 and 024 AC-09 customer MCP configuration & vault bindings", () => {
  it("024 AC-02 and 024 AC-09 masks mcpSecretRefId without secretos:ver while preserving bound secret on non-secret updates", async () => {
    let stored = makeCustomer();
    const repo = {
      page: () => Promise.resolve({ rows: [stored], total: 1 }),
      findById: (id: string) => Promise.resolve(id === A ? stored : null),
      update: (_id: string, data: Partial<CustomerRow>) => {
        stored = { ...stored, ...data };
        return Promise.resolve(stored);
      },
      setDeleted: (_id: string, mark: Partial<CustomerRow>) => {
        stored = { ...stored, ...mark };
        return Promise.resolve(stored);
      },
    } as unknown as CustomersRepository;
    const vault = {
      assertCustomerMcpSecret: () => Promise.resolve(),
      isSecretActiveForBinding: () => Promise.resolve(false),
    };
    const service = new CustomersService(repo, { grant: () => Promise.resolve() } as never, ids, clock, vault as never);

    const noSecrets = await tenant([A], ["clients:ver", "clients:editar"]);
    const listed = await service.list(noSecrets, { page: 1, pageSize: 20, sort: "slug", order: "asc" });
    expect(listed.items[0]).toMatchObject({ hasMcpSecretRef: true, mcpSecretRefId: null });

    const nonSecretEdit = await service.updateMcpConfig(noSecrets, A, { mcpGithubOwner: "new-org" });
    expect(nonSecretEdit).toMatchObject({ mcpGithubOwner: "new-org", hasMcpSecretRef: true, mcpSecretRefId: null });
    expect(stored.mcpSecretRefId).toBe(S);

    await expect(service.updateMcpConfig(noSecrets, A, { mcpSecretRefId: null })).rejects.toThrow(ForbiddenException);
    await expect(service.updateMcpConfig(noSecrets, A, { mcpSecretRefId: S })).rejects.toThrow(ForbiddenException);

    const withSecrets = await tenant([A], [...ALL, SECRETOS_VER]);
    const cleared = await service.updateMcpConfig(withSecrets, A, { mcpGithubOwner: null, mcpTemplateRepo: null, mcpSecretRefId: null });
    expect(cleared).toMatchObject({ mcpGithubOwner: null, mcpTemplateRepo: null, mcpSecretRefId: null, hasMcpSecretRef: false });
  });

  it("024 AC-03 rejects merged equal branches and deleted customers on updateMcpConfig", async () => {
    const repo = {
      findById: (id: string) => Promise.resolve(id === A ? makeCustomer() : makeCustomer({ id, deletedAt: NOW })),
      update: () => Promise.resolve(makeCustomer()),
    } as unknown as CustomersRepository;
    const service = new CustomersService(repo, { grant: () => Promise.resolve() } as never, ids, clock, {} as never);
    const admin = await tenant([A, "del"], [...ALL, SECRETOS_VER]);
    await expect(service.updateMcpConfig(admin, A, { mcpProductionBranch: "testing" })).rejects.toThrow(ValidationProblem);
    await expect(service.updateMcpConfig(admin, "del", { mcpGithubOwner: "x" })).rejects.toThrow(NotFoundException);
  });

  it("024 AC-04 clears revoked mcpSecretRefId atomically on restore and registers customer binding reason", async () => {
    let stored = makeCustomer({ deletedAt: NOW });
    const repo = {
      findById: () => Promise.resolve(stored),
      isSecretBoundByCustomer: (id: string) => Promise.resolve(id === S && stored.deletedAt === null),
      setDeleted: (_id: string, mark: Partial<CustomerRow>) => {
        stored = { ...stored, ...mark };
        return Promise.resolve(stored);
      },
    } as unknown as CustomersRepository;
    const registry = new SecretBindingRegistry();
    const binding = new CustomerMcpSecretBindings(repo, registry);
    binding.onModuleInit();
    expect(await registry.findBindingReason(S)).toBeNull();

    const vault = { isSecretActiveForBinding: () => Promise.resolve(false) };
    const service = new CustomersService(repo, { grant: () => Promise.resolve() } as never, ids, clock, vault as never);
    const restored = await service.restore(await tenant([A], [...ALL, SECRETOS_VER]), A);
    expect(restored.hasClearedRevokedMcpCredential).toBe(true);
    expect(restored.mcpSecretRefId).toBeNull();
    expect(restored.hasMcpSecretRef).toBe(false);

    stored = makeCustomer({ deletedAt: null });
    expect(await registry.findBindingReason(S)).toBe("bound_to_customer_mcp_config");
    expect(await binding.isSecretBound(S)).toBe(true);
  });
});

describe("024 AC-05, 024 AC-06 and 024 AC-08 product pair visibility & repository conflicts/auth", () => {
  it("024 AC-06 exposes pair isConnected under productos:ver and repository details only under repositorios:ver", async () => {
    const row: ProductRow = {
      id: P,
      customerId: A,
      slug: "sgdhabitat",
      displayName: "SGDHabitat",
      stackType: "cakephp2-mysql",
      createdAt: NOW,
      deletedAt: null,
      customer: { slug: "enaex", displayName: "Enaex" },
      repositories: [
        { id: R, repoRole: "product_app", gitUrl: "https://github.com/mas/sgdhabitat", productionBranch: "master", integrationBranch: "testing" },
      ],
    };
    const productsRepo = { page: () => Promise.resolve({ rows: [row], total: 1 }) } as unknown as ProductsRepository;
    const service = new ProductsService(productsRepo, {} as never, ids, clock);

    const noRepoPerm = await service.list(await tenant([A], ["productos:ver"]), { page: 1, pageSize: 20, sort: "slug", order: "asc" });
    expect(noRepoPerm.items[0]).toMatchObject({
      customerSlug: "enaex",
      customerDisplayName: "Enaex",
      productRepo: { isConnected: true, repository: null },
      mcpRepo: { isConnected: false, repository: null },
    });

    const withRepoPerm = await service.list(await tenant([A], ["productos:ver", "repositorios:ver"]), { page: 1, pageSize: 20, sort: "slug", order: "asc" });
    expect(withRepoPerm.items[0]?.productRepo.repository?.id).toBe(R);
  });

  it("024 AC-05 and 024 AC-08 maps role vs URL P2002 conflicts and enforces secretos:ver on register & update", async () => {
    const roleConflict = Object.assign(new Error("unique"), {
      code: "P2002",
      meta: { driverAdapterError: { cause: { constraint: { index: "repositories_active_product_role_key" } } } },
    });
    const repoRow: RepositoryRow = {
      id: R,
      customerId: A,
      productId: P,
      repoRole: "mcp_server",
      gitUrl: "https://github.com/mas/mcp",
      productionBranch: "master",
      integrationBranch: "testing",
      allowedPaths: [],
      forbiddenPaths: [".env"],
      secretRefId: null,
      lastScannedCommitSha: null,
      lastScannedFileCount: null,
      createdAt: NOW,
      deletedAt: null,
    };
    const reposRepo = {
      findById: () => Promise.resolve(repoRow),
      findLive: () => Promise.resolve(repoRow),
      create: () => Promise.reject(roleConflict),
      setDeleted: () => Promise.reject(roleConflict),
    } as unknown as RepositoriesRepository;
    const customers = { requireActive: () => Promise.resolve(makeCustomer()) } as unknown as CustomersService;
    const products = { requireOwned: () => Promise.resolve({ id: P, customerId: A }) } as unknown as ProductsService;
    const vault = { assertBindable: () => Promise.resolve() };
    const service = new RepositoriesService(reposRepo, customers, products, vault as never, ids, clock);

    const noSecrets = await tenant([A], ALL);
    const createBody = {
      customerId: A,
      productId: P,
      repoRole: "mcp_server" as const,
      gitUrl: "https://github.com/mas/mcp",
      productionBranch: "master",
      integrationBranch: "testing",
      allowedPaths: [],
      forbiddenPaths: [".env"],
      secretRefId: S,
    };
    await expect(service.register(noSecrets, createBody)).rejects.toThrow(ForbiddenException);
    await expect(service.update(noSecrets, R, { secretRefId: S })).rejects.toThrow(ForbiddenException);

    const withSecrets = await tenant([A], [...ALL, SECRETOS_VER]);
    await expect(service.register(withSecrets, createBody)).rejects.toMatchObject({ reason: "repo_role_taken" });
    await expect(service.restore(withSecrets, R)).rejects.toBeInstanceOf(ConflictProblem);
  });
});
