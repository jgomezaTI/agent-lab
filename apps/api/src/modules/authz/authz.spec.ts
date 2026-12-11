import { ForbiddenException, NotFoundException, UnauthorizedException, type CallHandler, type ExecutionContext } from "@nestjs/common";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js";
import { lastValueFrom, of } from "rxjs";
import { describe, expect, it } from "vitest";
import { AuthzRepository } from "./authz.repository.js";
import { authzPermissions } from "./authz.permissions.js";
import { ensureCustomer, ensureRecord, scopeWhere, TenantAccessService, type TenantContext } from "./tenant-access.service.js";
import { buildTenantAbility, canOnCustomer, GLOBAL_PERMISSION, subjectFor } from "./tenant.ability.js";
import { CurrentTenant } from "./tenant.decorators.js";
import { TenantInterceptor } from "./tenant.interceptor.js";

const REPO_VER = "repositorios:ver";
const CLIENTS_VER = "clients:ver";
const SECRET_VER = "secretos:ver";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function fakeScopes(ids: string[]): AuthzRepository {
  const granted: string[][] = [];
  return {
    customerIdsFor: () => Promise.resolve(ids),
    grant: (userId: string, customerId: string) => {
      granted.push([userId, customerId]);
      return Promise.resolve();
    },
    granted,
  } as unknown as AuthzRepository;
}

async function tenantFor(scopes: string[], ids: string[]): Promise<TenantContext> {
  return new TenantAccessService(fakeScopes(ids)).contextFor({ sub: "u1", scopes }, "req-1");
}

describe("AC-03 tenant ability (CASL + @casl/prisma accessibleBy)", () => {
  it("AC-03 maps permission categories to Prisma subjects", () => {
    expect(subjectFor(REPO_VER)).toBe("Repository");
    expect(subjectFor("clients:crear")).toBe("Customer");
    expect(subjectFor("plataforma:global")).toBeNull();
    expect(authzPermissions.actions[0].reserved).toBe(true);
  });

  it("AC-03 conditions every rule on the user's customers", () => {
    const ability = buildTenantAbility([REPO_VER, CLIENTS_VER], [A]);
    expect(canOnCustomer(ability, REPO_VER, A)).toBe(true);
    expect(canOnCustomer(ability, REPO_VER, B)).toBe(false);
    expect(canOnCustomer(ability, CLIENTS_VER, A)).toBe(true);
    expect(canOnCustomer(ability, "repositorios:crear", A)).toBe(false);
    expect(canOnCustomer(ability, "plataforma:global", A)).toBe(false);
  });

  it("AC-03 builds a Prisma where fragment that filters by tenant", async () => {
    const tenant = await tenantFor([REPO_VER, CLIENTS_VER], [A]);
    expect(JSON.stringify(scopeWhere(tenant, REPO_VER, "Repository"))).toContain(A);
    expect(JSON.stringify(scopeWhere(tenant, CLIENTS_VER, "Customer"))).toContain('"id"');
    expect(tenant).toMatchObject({ actorId: "u1", isGlobal: false, customerIds: [A], correlationId: "req-1" });
  });

  it("AC-03 global administrators get unconditioned rules", async () => {
    const tenant = await tenantFor([REPO_VER, GLOBAL_PERMISSION], []);
    expect(tenant.isGlobal).toBe(true);
    expect(canOnCustomer(tenant.ability, REPO_VER, B)).toBe(true);
    expect(JSON.stringify(scopeWhere(tenant, REPO_VER, "Repository"))).not.toContain(B);
  });

  it("AC-03 ensureCustomer throws 403 and ensureRecord throws 404 outside the scope", async () => {
    const tenant = await tenantFor([SECRET_VER], [A]);
    expect(() => {
      ensureCustomer(tenant, SECRET_VER, A);
    }).not.toThrow();
    expect(() => {
      ensureCustomer(tenant, SECRET_VER, B);
    }).toThrow(ForbiddenException);
    expect(() => {
      ensureRecord(tenant, SECRET_VER, B);
    }).toThrow(NotFoundException);
    expect(() => {
      ensureRecord(tenant, SECRET_VER, A);
    }).not.toThrow();
  });

  it("AC-03 grants the creator access through the repository", async () => {
    const scopes = fakeScopes([]);
    await new TenantAccessService(scopes).grant("u1", A);
    expect((scopes as unknown as { granted: string[][] }).granted).toEqual([["u1", A]]);
  });

  it("AC-03 the repository reads and upserts user_customer_scopes", async () => {
    const calls: unknown[] = [];
    const prisma = {
      userCustomerScope: {
        findMany: () => Promise.resolve([{ customerId: A }]),
        upsert: (args: unknown) => {
          calls.push(args);
          return Promise.resolve({});
        },
      },
    };
    const repository = new AuthzRepository(prisma as never);
    expect(await repository.customerIdsFor("u1")).toEqual([A]);
    await repository.grant("u1", B);
    expect(calls).toHaveLength(1);
  });
});

function httpContext(request: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe("AC-03 tenant interceptor and @CurrentTenant()", () => {
  const next: CallHandler = { handle: () => of("done") };

  it("AC-03 attaches the tenant context to authenticated requests only", async () => {
    const interceptor = new TenantInterceptor(new TenantAccessService(fakeScopes([A])));
    const request: Record<string, unknown> = { id: "rid", user: { sub: "u1", scopes: [CLIENTS_VER] } };
    expect(await lastValueFrom(await interceptor.intercept(httpContext(request), next))).toBe("done");
    expect(request["tenant"]).toMatchObject({ customerIds: [A], correlationId: "rid" });
    const anonymous: Record<string, unknown> = {};
    await interceptor.intercept(httpContext(anonymous), next);
    expect(anonymous["tenant"]).toBeUndefined();
    const rpc = { getType: () => "rpc" } as unknown as ExecutionContext;
    expect(await lastValueFrom(await interceptor.intercept(rpc, next))).toBe("done");
  });

  it("AC-03 @CurrentTenant() returns the context or rejects with 401", () => {
    class Probe {
      handler(@CurrentTenant() tenant: unknown): unknown {
        return tenant;
      }
    }
    const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, "handler") as Record<
      string,
      { factory: (data: unknown, context: ExecutionContext) => unknown }
    >;
    const factory = Object.values(metadata)[0]?.factory;
    expect(factory?.(undefined, httpContext({ tenant: { actorId: "u1" } }))).toEqual({ actorId: "u1" });
    expect(() => factory?.(undefined, httpContext({}))).toThrow(UnauthorizedException);
  });
});
