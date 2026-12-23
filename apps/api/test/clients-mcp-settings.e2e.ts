import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";

const CLIENTS = "/api/v1/clients";
const PRODUCTS = "/api/v1/products";
const REPOS = "/api/v1/repositories";
const SECRETS = "/api/v1/secrets";
const RAW_TOKEN = "ghp_" + "a".repeat(36);
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_FORBIDDEN = 403;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

describe("024 org MCP repository settings and 1:1 product repo pairs (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let customerAId = "";
  let customerBId = "";
  let productAId = "";
  let secretAId = "";
  let secretOtherHostId = "";
  let secretBId = "";

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@mcp024.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp();
    admin = await login(app, "admin@mcp024.test");
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("024 AC-01 creates customers with optional MCP defaults and master/testing fallback", async () => {
    const withDefaults = await admin.post(CLIENTS, {
      slug: "enaex",
      displayName: "Enaex",
      mcpGithubOwner: "MAS-Consultores",
      mcpTemplateRepo: "MAS-Consultores/mcp-starter",
      mcpProductionBranch: "main",
      mcpIntegrationBranch: "staging",
    });
    expect(withDefaults.status).toBe(HTTP_CREATED);
    expect(withDefaults.body).toMatchObject({
      slug: "enaex",
      mcpGithubOwner: "MAS-Consultores",
      mcpTemplateRepo: "MAS-Consultores/mcp-starter",
      mcpProductionBranch: "main",
      mcpIntegrationBranch: "staging",
      mcpSecretRefId: null,
      hasMcpSecretRef: false,
    });
    customerAId = withDefaults.body.id;

    const bare = await admin.post(CLIENTS, { slug: "habitat", displayName: "Habitat" });
    expect(bare.status).toBe(HTTP_CREATED);
    expect(bare.body).toMatchObject({
      mcpGithubOwner: null,
      mcpTemplateRepo: null,
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
      mcpSecretRefId: null,
      hasMcpSecretRef: false,
    });
    customerBId = bare.body.id;
  });

  it("024 AC-02 AC-03 configures MCP defaults with active github_pat, validates rejections, and audits without secret values", async () => {
    const okSecret = await admin.post(SECRETS, {
      customerId: customerAId,
      name: "enaex-gh-pat",
      providerType: "github_pat",
      allowedHost: "github.com",
      value: RAW_TOKEN,
    });
    expect(okSecret.status).toBe(HTTP_CREATED);
    secretAId = okSecret.body.id;

    const wrongHost = await admin.post(SECRETS, {
      customerId: customerAId,
      name: "enaex-gitlab",
      providerType: "github_pat",
      allowedHost: "gitlab.mas.cl",
      value: RAW_TOKEN,
    });
    expect(wrongHost.status).toBe(HTTP_CREATED);
    secretOtherHostId = wrongHost.body.id;

    const otherTenant = await admin.post(SECRETS, {
      customerId: customerBId,
      name: "habitat-gh",
      providerType: "github_pat",
      allowedHost: "github.com",
      value: RAW_TOKEN,
    });
    expect(otherTenant.status).toBe(HTTP_CREATED);
    secretBId = otherTenant.body.id;

    const badHost = await admin.patch(`${CLIENTS}/${customerAId}/mcp-config`, { mcpSecretRefId: secretOtherHostId });
    expect(badHost.status).toBe(HTTP_UNPROCESSABLE);
    const badTenant = await admin.patch(`${CLIENTS}/${customerAId}/mcp-config`, { mcpSecretRefId: secretBId });
    expect(badTenant.status).toBe(HTTP_UNPROCESSABLE);
    const badOwner = await admin.patch(`${CLIENTS}/${customerAId}/mcp-config`, { mcpGithubOwner: "-invalid-" });
    expect(badOwner.status).toBe(HTTP_UNPROCESSABLE);
    const sameBranch = await admin.patch(`${CLIENTS}/${customerAId}/mcp-config`, { mcpProductionBranch: "main", mcpIntegrationBranch: "main" });
    expect(sameBranch.status).toBe(HTTP_UNPROCESSABLE);

    const updated = await admin.patch(`${CLIENTS}/${customerAId}/mcp-config`, {
      mcpGithubOwner: "enaex-org",
      mcpTemplateRepo: "MAS-Consultores/mcp-base",
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
      mcpSecretRefId: secretAId,
    });
    expect(updated.status).toBe(HTTP_OK);
    expect(updated.body).toMatchObject({
      mcpGithubOwner: "enaex-org",
      mcpTemplateRepo: "MAS-Consultores/mcp-base",
      mcpSecretRefId: secretAId,
      hasMcpSecretRef: true,
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "clients.customer_mcp_config_updated", entityId: customerAId },
      orderBy: { at: "desc" },
    });
    expect(audit.result).toBe("success");
    expect(JSON.stringify(audit.metadata)).not.toContain(RAW_TOKEN);
  });

  it("024 AC-04 blocks revoking a secret bound to customer MCP config with 409 and denied audit", async () => {
    const blocked = await admin.delete(`${SECRETS}/${secretAId}`);
    expect(blocked.status).toBe(HTTP_CONFLICT);
    expect(blocked.body.errors).toEqual([expect.objectContaining({ code: "bound_to_customer_mcp_config" })]);

    const denied = await prisma.auditLog.findFirst({
      where: { action: "vault.secret_revoked", entityId: secretAId, result: "denied" },
      orderBy: { at: "desc" },
    });
    expect(denied).not.toBeNull();
  });

  it("024 AC-09 masks mcpSecretRefId without secretos:ver, preserves it on non-secret PATCH, and denies explicit edits", async () => {
    await createUser(prisma, {
      email: "editor@mcp024.test",
      permissions: ["clients:ver", "clients:editar"],
      customerIds: [customerAId],
    });
    const editor = await login(app, "editor@mcp024.test");

    const listed = await editor.get(CLIENTS);
    expect(listed.status).toBe(HTTP_OK);
    expect(listed.body.items[0]).toMatchObject({ id: customerAId, mcpSecretRefId: null, hasMcpSecretRef: true });

    const forbiddenSet = await editor.patch(`${CLIENTS}/${customerAId}/mcp-config`, { mcpSecretRefId: null });
    expect(forbiddenSet.status).toBe(HTTP_FORBIDDEN);

    const preserved = await editor.patch(`${CLIENTS}/${customerAId}/mcp-config`, { mcpGithubOwner: "enaex-updated" });
    expect(preserved.status).toBe(HTTP_OK);
    expect(preserved.body).toMatchObject({ mcpGithubOwner: "enaex-updated", mcpSecretRefId: null, hasMcpSecretRef: true });

    const after = await prisma.customer.findUniqueOrThrow({ where: { id: customerAId } });
    expect(after.mcpSecretRefId).toBe(secretAId);
  });

  it("024 AC-05 AC-06 AC-07 AC-08 enforces 1:1 repo roles, gitUrl uniqueness, product pair slots, allowedPaths, and secretRefId", async () => {
    const prod = await admin.post(PRODUCTS, {
      customerId: customerAId,
      slug: "sgdhabitat",
      displayName: "SGDHabitat",
      stackType: "cakephp2-mysql",
    });
    expect(prod.status).toBe(HTTP_CREATED);
    productAId = prod.body.id;

    const appRepo = await admin.post(REPOS, {
      customerId: customerAId,
      productId: productAId,
      repoRole: "product_app",
      gitUrl: "https://github.com/enaex-org/sgdhabitat.git",
      productionBranch: "master",
      integrationBranch: "testing",
      allowedPaths: ["app/Controller"],
      forbiddenPaths: [".env"],
      secretRefId: secretAId,
    });
    expect(appRepo.status).toBe(HTTP_CREATED);
    expect(appRepo.body).toMatchObject({ allowedPaths: ["app/Controller"], secretRefId: secretAId });

    const dupRole = await admin.post(REPOS, {
      customerId: customerAId,
      productId: productAId,
      repoRole: "product_app",
      gitUrl: "https://github.com/enaex-org/sgdhabitat-2.git",
      forbiddenPaths: [".env"],
    });
    expect(dupRole.status).toBe(HTTP_CONFLICT);
    expect(dupRole.body.errors).toEqual([expect.objectContaining({ code: "repo_role_taken" })]);

    const dupUrl = await admin.post(REPOS, {
      customerId: customerAId,
      productId: productAId,
      repoRole: "mcp_server",
      gitUrl: "https://github.com/enaex-org/sgdhabitat.git",
      forbiddenPaths: [".env"],
    });
    expect(dupUrl.status).toBe(HTTP_CONFLICT);
    expect(dupUrl.body.errors).toEqual([expect.objectContaining({ code: "repo_git_url_taken" })]);

    const mcpRepo = await admin.post(REPOS, {
      customerId: customerAId,
      productId: productAId,
      repoRole: "mcp_server",
      gitUrl: "https://github.com/enaex-org/sgdhabitat-mcp.git",
      forbiddenPaths: [".env"],
      secretRefId: secretAId,
    });
    expect(mcpRepo.status).toBe(HTTP_CREATED);

    const listedProducts = await admin.get(`${PRODUCTS}?customerId=${customerAId}`);
    expect(listedProducts.status).toBe(HTTP_OK);
    expect(listedProducts.body.items[0]).toMatchObject({
      id: productAId,
      customerDisplayName: "Enaex",
      productRepo: { isConnected: true, repository: { id: appRepo.body.id } },
      mcpRepo: { isConnected: true, repository: { id: mcpRepo.body.id } },
    });

    const delApp = await admin.delete(`${REPOS}/${appRepo.body.id}`);
    expect(delApp.status).toBe(HTTP_OK);
    const replacement = await admin.post(REPOS, {
      customerId: customerAId,
      productId: productAId,
      repoRole: "product_app",
      gitUrl: "https://github.com/enaex-org/sgdhabitat-v2.git",
      forbiddenPaths: [".env"],
    });
    expect(replacement.status).toBe(HTTP_CREATED);
  });
});
