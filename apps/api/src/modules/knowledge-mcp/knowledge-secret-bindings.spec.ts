import { describe, expect, it } from "vitest";
import { SecretBindingRegistry } from "../vault/index.js";
import { KnowledgeMcpRepository } from "./knowledge-mcp.repository.js";
import { KnowledgeSecretBindings } from "./knowledge-secret-bindings.service.js";

describe("017 knowledge secret bindings (revocation guard, review M3)", () => {
  it("registers with the vault registry and reports a bearer secret as bound while a live server uses it", async () => {
    const registry = new SecretBindingRegistry();
    const asked: string[] = [];
    const repository = {
      liveServersUsing: (id: string): Promise<number> => {
        asked.push(id);
        return Promise.resolve(id === "bearer" ? 1 : 0);
      },
    };
    const bindings = new KnowledgeSecretBindings(registry, repository as never);
    expect(await registry.isBound("bearer")).toBe(false);
    bindings.onModuleInit();
    expect([await registry.isBound("bearer"), await registry.isBound("other")]).toEqual([true, false]);
    expect(asked).toEqual(["bearer", "other"]);
  });

  it("counts only live servers of live customers that use the secret as bearer", async () => {
    const calls: unknown[] = [];
    const prisma = {
      knowledgeMcpServer: {
        count: (args: unknown): Promise<number> => {
          calls.push(args);
          return Promise.resolve(2);
        },
      },
    };
    expect(await new KnowledgeMcpRepository(prisma as never).liveServersUsing("s1")).toBe(2);
    expect(calls).toEqual([{ where: { bearerSecretRefId: "s1", deletedAt: null, customer: { deletedAt: null } } }]);
  });
});
