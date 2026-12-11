import { describe, expect, it } from "vitest";
import { KnowledgeMcpController } from "./knowledge-mcp.controller.js";
import { KnowledgeMcpModule } from "./knowledge-mcp.module.js";
import { KnowledgeMcpRepository, type ProbeSnapshot } from "./knowledge-mcp.repository.js";

const PAGE = { page: 1, pageSize: 20, sort: "createdAt", order: "desc" } as const;
const tenant = { actorId: "u1" } as never;

describe("017 knowledge MCP controller and repository wiring", () => {
  it("delegates list, register and sync to the service with the tenant", async () => {
    const calls: unknown[][] = [];
    const service = {
      list: (...args: unknown[]) => Promise.resolve(calls.push(["list", ...args])),
      register: (...args: unknown[]) => Promise.resolve(calls.push(["register", ...args])),
      sync: (...args: unknown[]) => Promise.resolve(calls.push(["sync", ...args])),
    };
    const controller = new KnowledgeMcpController(service as never);
    await controller.list(tenant, PAGE);
    await controller.register(tenant, { customerId: "c", clientId: "sgd", baseUrl: "http://k:8080", bearerSecretRefId: "s" });
    await controller.sync(tenant, { id: "srv-1" });
    expect(calls.map((call) => call[0])).toEqual(["list", "register", "sync"]);
    expect(calls[2]).toEqual(["sync", tenant, "srv-1"]);
    expect(new KnowledgeMcpModule().label).toBe("knowledge-mcp");
  });

  it("reads and writes only live rows of live customers through its own delegate", async () => {
    const seen: Record<string, unknown> = {};
    const record = (name: string, result: unknown) => (args: unknown): Promise<unknown> => {
      seen[name] = args;
      return Promise.resolve(result);
    };
    const delegate = { findMany: record("findMany", []), count: record("count", 0), findFirst: record("findFirst", null), create: record("create", {}), update: record("update", {}) };
    const prisma = { knowledgeMcpServer: delegate, $transaction: (work: Promise<unknown>[]) => Promise.all(work) };
    const repository = new KnowledgeMcpRepository(prisma as never);
    expect(await repository.list({ where: { customerId: "c" }, skip: 0, take: 20, orderBy: { createdAt: "desc" } })).toEqual({ rows: [], total: 0 });
    expect(await repository.find("srv-1")).toBeNull();
    await repository.create({ id: "srv-1", customerId: "c", clientId: "sgd", baseUrl: "http://k:8080", bearerSecretRefId: "s", createdById: "u1" } as never);
    await repository.update("srv-1", { status: "compliant" } as ProbeSnapshot);
    expect(JSON.stringify(seen["findMany"])).toContain('"deletedAt":null');
    expect(JSON.stringify(seen["findFirst"])).toContain('"customer":{"deletedAt":null}');
    expect(seen["update"]).toMatchObject({ where: { id: "srv-1" }, data: { status: "compliant" } });
    expect(JSON.stringify(seen["create"])).not.toContain("token");
  });
});
