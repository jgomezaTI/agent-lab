import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import {
  ADMIN_PERMISSIONS,
  ALL_PERMISSIONS,
  bootApp,
  createUser,
  login,
  resetDatabase,
  seedTenant,
  testPrisma,
  type Session,
} from "./support/harness.e2e.js";

const API_V1_SECRETS = "/api/v1/secrets";
const API_V1_MCP_TOOLS = "/api/v1/mcp-tools";
const A_TENANCY_TEST = "a@tenancy.test";
const API_V1_CLIENTS = "/api/v1/clients";
const API_V1_REPOSITORIES = "/api/v1/repositories";
const API_V1_AUDIT_LOGS = "/api/v1/audit-logs";

describe("AC-03 tenant isolation with CASL and accessibleBy()", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let scoped: Session;
  let tenantA: Awaited<ReturnType<typeof seedTenant>>;
  let tenantB: Awaited<ReturnType<typeof seedTenant>>;
  let secretB = "";
  let toolB = "";

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@tenancy.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp();
    const admin = await login(app, "admin@tenancy.test");
    tenantA = await seedTenant(admin, "cliente-a");
    tenantB = await seedTenant(admin, "cliente-b");
    const secret = await admin.post(API_V1_SECRETS, {
      customerId: tenantB.customerId,
      name: "github-b",
      providerType: "github_pat",
      value: "b-secret-value-1234",
    });
    secretB = secret.body.id;
    const tool = await admin.post(API_V1_MCP_TOOLS, {
      customerId: tenantB.customerId,
      productId: tenantB.productId,
      repositoryId: tenantB.mcpRepoId,
      toolName: "moodle_users_list",
      category: "core",
      riskTier: "read_only",
      sourceFilePath: "tools/core/users.ts",
    });
    toolB = tool.body.id;
    await createUser(prisma, { email: A_TENANCY_TEST, permissions: ALL_PERMISSIONS, customerIds: [tenantA.customerId] });
    scoped = await login(app, A_TENANCY_TEST);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("AC-03 lists only Client A rows (zero Client B records leak)", async () => {
    for (const path of [API_V1_CLIENTS, "/api/v1/products", API_V1_REPOSITORIES, API_V1_SECRETS, API_V1_MCP_TOOLS, API_V1_AUDIT_LOGS]) {
      const res = await scoped.get(`${path}?pageSize=100`);
      expect(res.status, path).toBe(200);
      expect(JSON.stringify(res.body), path).not.toContain(tenantB.customerId);
    }
    const clients = await scoped.get(API_V1_CLIENTS);
    expect(clients.body.items.map((item) => item.id)).toEqual([tenantA.customerId]);
    expect((await scoped.get(API_V1_REPOSITORIES)).body.total).toBe(2);
  });

  it("AC-03 answers 403 when filtering by Client B", async () => {
    for (const path of [API_V1_REPOSITORIES, API_V1_SECRETS, API_V1_MCP_TOOLS, API_V1_AUDIT_LOGS, "/api/v1/products"]) {
      const res = await scoped.get(`${path}?customerId=${tenantB.customerId}`);
      expect(res.status, path).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain("cliente-b");
    }
  });

  it("AC-03 answers 404 for Client B records by id and 403 for writes into Client B", async () => {
    expect((await scoped.patch(`/api/v1/repositories/${tenantB.mcpRepoId}`, { allowedPaths: ["src"] })).status).toBe(404);
    expect((await scoped.post(`/api/v1/secrets/${secretB}/test`)).status).toBe(404);
    expect((await scoped.patch(`/api/v1/mcp-tools/${toolB}/status`, { toStatus: "pr_open" })).status).toBe(404);
    expect((await scoped.post(`/api/v1/repositories/${tenantB.mcpRepoId}/scans`, {})).status).toBe(404);
    expect((await scoped.get(`/api/v1/repositories/${tenantB.mcpRepoId}/scans`)).status).toBe(404);
    expect((await scoped.delete(`/api/v1/clients/${tenantB.customerId}`)).status).toBe(404);
    const write = await scoped.post(API_V1_SECRETS, {
      customerId: tenantB.customerId,
      name: "intruso",
      providerType: "generic",
      value: "nope-nope-nope",
    });
    expect(write.status).toBe(403);
    const unchanged = await prisma.repository.findUniqueOrThrow({ where: { id: tenantB.mcpRepoId } });
    expect(unchanged.allowedPaths).toEqual([]);
  });

  it("AC-03 records authz.access_denied for every cross-tenant attempt", async () => {
    const actor = await prisma.user.findUniqueOrThrow({ where: { email: A_TENANCY_TEST } });
    const denied = await prisma.auditLog.count({ where: { action: "authz.access_denied", actorId: actor.id } });
    expect(denied).toBeGreaterThanOrEqual(12);
  });

  it("AC-03 a user without customer scopes sees nothing", async () => {
    await createUser(prisma, { email: "nobody@tenancy.test", permissions: ALL_PERMISSIONS });
    const nobody = await login(app, "nobody@tenancy.test");
    expect((await nobody.get(API_V1_CLIENTS)).body.total).toBe(0);
    expect((await nobody.get(API_V1_AUDIT_LOGS)).body.total).toBe(0);
  });
});
