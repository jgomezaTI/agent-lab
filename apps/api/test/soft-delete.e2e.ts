import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type Session } from "./support/harness.e2e.js";

const SECRETS = "/api/v1/secrets";
const TOOLS = "/api/v1/mcp-tools";
const HOST = "git.fixture.test";
/** Built at runtime so no literal credential lives in the repository. */
const VALUE = ["agentlab", "softdelete", "token", "9c1e"].join("-");

describe("N4/N10 soft-deleted customers and products stop their repositories, secrets and tools", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;
  let secretId = "";
  let toolId = "";

  const scan = () => admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
  const repoIds = async () => ((await admin.get(`/api/v1/repositories?customerId=${tenant.customerId}`)).body.items as { id: string }[]).map((row) => row.id);
  const toolIds = async () => ((await admin.get(TOOLS)).body.items as { id: string }[]).map((row) => row.id);
  const secretIds = async () => ((await admin.get(SECRETS)).body.items as { id: string }[]).map((row) => row.id);

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@softdelete.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp();
    admin = await login(app, "admin@softdelete.test");
    tenant = await seedTenant(admin, "sd-cliente");
    const secret = await admin.post(SECRETS, { customerId: tenant.customerId, name: "pat", providerType: "github_pat", value: VALUE, allowedHost: HOST });
    secretId = secret.body.id;
    const tool = await admin.post(TOOLS, {
      customerId: tenant.customerId,
      productId: tenant.productId,
      repositoryId: tenant.mcpRepoId,
      toolName: "moodle_users_list",
      category: "core",
      riskTier: "read_only",
      sourceFilePath: "tools/core/users.ts",
    });
    toolId = tool.body.id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("N4 a deleted customer cannot scan, bind or create secrets, and hides its repositories, secrets and tools", async () => {
    expect((await admin.delete(`/api/v1/clients/${tenant.customerId}`)).status).toBe(200);
    expect((await scan()).status).toBe(404);
    expect((await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { secretRefId: secretId })).status).toBe(404);
    expect((await admin.post(SECRETS, { customerId: tenant.customerId, name: "late", providerType: "github_pat", value: VALUE, allowedHost: HOST })).status).toBe(404);
    expect(await prisma.secretReference.count({ where: { name: "late" } })).toBe(0);
    expect((await admin.post(`${SECRETS}/${secretId}/rotate`, { value: VALUE })).status).toBe(404);
    expect((await admin.patch(`${TOOLS}/${toolId}/status`, { toStatus: "pr_open" })).status).toBe(404);
    expect(await repoIds()).toEqual([]);
    expect(await toolIds()).not.toContain(toolId);
    expect(await secretIds()).not.toContain(secretId);
  });

  it("N4 restoring the customer brings everything back unchanged", async () => {
    expect((await admin.post(`/api/v1/clients/${tenant.customerId}/restore`)).status).toBe(200);
    expect(await repoIds()).toEqual(expect.arrayContaining([tenant.mcpRepoId, tenant.appRepoId]));
    expect(await toolIds()).toContain(toolId);
    expect(await secretIds()).toContain(secretId);
    expect((await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { secretRefId: secretId })).status).toBe(200);
  });

  it("N10 a deleted product stops its repositories and tools; a repository cannot be restored under it", async () => {
    expect((await admin.delete(`/api/v1/repositories/${tenant.appRepoId}`)).status).toBe(200);
    expect((await admin.delete(`/api/v1/products/${tenant.productId}`)).status).toBe(200);
    expect((await scan()).status).toBe(404);
    expect((await admin.patch(`${TOOLS}/${toolId}/status`, { toStatus: "pr_open" })).status).toBe(404);
    expect(await repoIds()).toEqual([]);
    expect(await toolIds()).not.toContain(toolId);
    expect((await admin.post(`/api/v1/repositories/${tenant.appRepoId}/restore`)).status).toBe(422);
    expect((await admin.post(`/api/v1/products/${tenant.productId}/restore`)).status).toBe(200);
    expect((await admin.patch(`${TOOLS}/${toolId}/status`, { toStatus: "pr_open" })).status).toBe(200);
    expect((await admin.post(`/api/v1/repositories/${tenant.appRepoId}/restore`)).status).toBe(200);
  });
});
