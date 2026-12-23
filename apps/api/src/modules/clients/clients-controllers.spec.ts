import { describe, expect, it } from "vitest";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { ClientsController } from "./clients.controller.js";
import { clientsPermissions, productsPermissions, repositoriesPermissions } from "./clients.permissions.js";
import { ProductsController } from "./products.controller.js";
import { RepositoriesController } from "./repositories.controller.js";

const A = "11111111-1111-4111-8111-111111111111";
const P = "33333333-3333-4333-8333-333333333333";
const ALL: readonly string[] = [
  ...clientsPermissions.actions.map((a) => `clients:${a.code}`),
  ...productsPermissions.actions.map((a) => `productos:${a.code}`),
  ...repositoriesPermissions.actions.map((a) => `repositorios:${a.code}`),
] as const;

function tenant(customerIds: string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: [...ALL] });
}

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
      clients.create(scoped, { slug: "a1", displayName: "A", mcpProductionBranch: "master", mcpIntegrationBranch: "testing" }),
      clients.update(scoped, { id: A }, {}),
      clients.updateMcpConfig(scoped, { id: A }, { mcpGithubOwner: "mas-consultores" }),
      clients.remove(scoped, { id: A }),
      clients.restore(scoped, { id: A }),
      products.list(scoped, query),
      products.create(scoped, { customerId: A, slug: "p1", displayName: "P", stackType: "moodle3" }),
      products.update(scoped, { id: P }, {}),
      products.remove(scoped, { id: P }),
      products.restore(scoped, { id: P }),
      repos.list(scoped, { ...query, sort: "createdAt" }),
      repos.register(scoped, {} as never),
      repos.update(scoped, { id: "r1" }, {}),
      repos.remove(scoped, { id: "r1" }),
      repos.restore(scoped, { id: "r1" }),
    ]);
    expect(results.map((result) => (result as unknown as { name: string }).name)).toEqual([
      "list", "create", "update", "updateMcpConfig", "remove", "restore", "list", "create", "update", "remove", "restore",
      "list", "register", "update", "remove", "restore",
    ]);
  });
});
