import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { GITHUB_PROVISIONING_PORT } from "../src/modules/mcp-provisioning/index.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";
import { startGitHubMock, stopGitHubMock, type GitHubMock } from "./support/mcp-provisioning-github.e2e.js";

const OWNER = "MAS-Consultores";
const PRODUCT_PATH = "/api/v1/products";
const SECRETS_PATH = "/api/v1/secrets";
const GH_HOST = "github.com";
const MOODLE_STACK = "moodle5-portal";
const TEMPLATE_REPO = "MAS-Consultores/mcp-template";
const LMS_REPO_NAME = "mcp-enaex-lms";
const RAW_PAT = "ghp_" + "9".repeat(36);
const FORBIDDEN_KEY_RE = /secret|token|password|hash|authorization|value/i;

describe("025 automated GitHub MCP server repository provisioning (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let limited: Session;
  let noProvision: Session;
  let mock: GitHubMock;
  let customerId = "";
  let secretId = "";
  let productBuiltinId = "";
  let productTemplateId = "";
  let productDeletedId = "";

  beforeAll(async () => {
    mock = await startGitHubMock();

    resetDatabase();
    prisma = testPrisma();
    app = await bootApp(undefined, [[GITHUB_PROVISIONING_PORT, mock.adapter]]);
    await createUser(prisma, { email: "admin@mcp025.test", permissions: ADMIN_PERMISSIONS });
    admin = await login(app, "admin@mcp025.test");

    const cust = await admin.post("/api/v1/clients", { slug: "enaex", displayName: "Enaex", mcpGithubOwner: OWNER });
    customerId = cust.body.id;
    const sec = await admin.post(SECRETS_PATH, {
      customerId,
      name: "gh-pat-025",
      providerType: "github_pat",
      allowedHost: GH_HOST,
      value: RAW_PAT,
    });
    secretId = sec.body.id;
    await admin.patch(`/api/v1/clients/${customerId}/mcp-config`, { mcpGithubOwner: OWNER, mcpSecretRefId: secretId });

    productBuiltinId = (await admin.post(PRODUCT_PATH, { customerId, slug: "sgdhabitat", displayName: "SGDHabitat", stackType: "cakephp2-mysql" })).body.id;
    productTemplateId = (await admin.post(PRODUCT_PATH, { customerId, slug: "lms", displayName: "LMS", stackType: MOODLE_STACK })).body.id;
    productDeletedId = (await admin.post(PRODUCT_PATH, { customerId, slug: "old", displayName: "Old", stackType: MOODLE_STACK })).body.id;
    await admin.delete(`/api/v1/products/${productDeletedId}`);

    await createUser(prisma, {
      email: "limited@mcp025.test",
      customerIds: [customerId],
      permissions: ["repositorios:provisionar", "repositorios:ver"],
    });
    await createUser(prisma, {
      email: "viewer@mcp025.test",
      customerIds: [customerId],
      permissions: ["repositorios:ver"],
    });
    limited = await login(app, "limited@mcp025.test");
    noProvision = await login(app, "viewer@mcp025.test");
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    await stopGitHubMock(mock);
  });

  it("025 AC-01 AC-03 AC-08 provisions builtin private MCP repo, registers it, and emits secret-free audit logs", async () => {
    mock.state.mode = "ok";
    const res = await admin.post(`/api/v1/products/${productBuiltinId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-enaex-sgdhabitat",
      templateMode: "builtin",
      productionBranch: "master",
      integrationBranch: "testing",
      secretRefId: secretId,
      visibility: "private",
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      job: { status: "succeeded" },
      repository: { repoRole: "mcp_server", gitUrl: "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git" },
    });

    const audits = await prisma.auditLog.findMany({ where: { action: { startsWith: "mcp_provisioning." } } });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["mcp_provisioning.started", "mcp_provisioning.succeeded"]));
    for (const row of audits) {
      const serialized = JSON.stringify(row.metadata ?? {});
      expect(serialized).not.toContain(RAW_PAT);
      for (const key of Object.keys((row.metadata ?? {}) as Record<string, unknown>)) {
        expect(FORBIDDEN_KEY_RE.test(key)).toBe(false);
      }
    }
  });

  it("025 AC-02 AC-04 AC-05 AC-07 enforces duplicate active MCP repo, remote 409 conflict, tampered template 422, partial 502, and compliant github_template", async () => {
    const dup = await admin.post(`/api/v1/products/${productBuiltinId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-enaex-dup",
      templateMode: "builtin",
    });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ errors: [expect.objectContaining({ code: "mcp_repo_already_assigned" })] });

    mock.state.mode = "exists";
    const conflict = await admin.post(`/api/v1/products/${productTemplateId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: LMS_REPO_NAME,
      templateMode: "builtin",
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({
      errors: [expect.objectContaining({ code: "github_repo_already_exists" })],
      meta: { existingGitUrl: "https://github.com/MAS-Consultores/mcp-enaex-lms.git" },
    });

    mock.state.mode = "tampered_template";
    const tampered = await admin.post(`/api/v1/products/${productTemplateId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: LMS_REPO_NAME,
      templateMode: "github_template",
      templateRepo: TEMPLATE_REPO,
    });
    expect(tampered.status).toBe(422);
    expect(tampered.body).toMatchObject({ errors: [expect.objectContaining({ code: "template_non_compliant" })] });

    mock.state.mode = "partial_fail";
    const partial = await admin.post(`/api/v1/products/${productTemplateId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: LMS_REPO_NAME,
      templateMode: "builtin",
    });
    expect(partial.status).toBe(502);
    expect(partial.body).toMatchObject({ meta: { remoteRepoUrl: "https://github.com/MAS-Consultores/mcp-enaex-lms.git" } });

    mock.state.mode = "ok";
    const okTpl = await limited.post(`/api/v1/products/${productTemplateId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: LMS_REPO_NAME,
      templateMode: "github_template",
      templateRepo: TEMPLATE_REPO,
    });
    expect(okTpl.status).toBe(201);
    expect(okTpl.body).toMatchObject({ job: { secretRefId: null, hasGitCredential: true } });
  });

  it("025 AC-03 AC-06 AC-09 enforces 403 permissions, 404 soft-deleted product, 422 non-private visibility, and masked listJobs", async () => {
    const noPerm = await noProvision.post(`/api/v1/products/${productTemplateId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-nope",
      templateMode: "builtin",
    });
    expect(noPerm.status).toBe(403);

    const freshProd = (await admin.post(PRODUCT_PATH, { customerId, slug: "perm-check", displayName: "Perm Check", stackType: MOODLE_STACK })).body.id;
    const explicitWithoutSecrets = await limited.post(`/api/v1/products/${freshProd}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-explicit",
      templateMode: "builtin",
      secretRefId: secretId,
    });
    expect(explicitWithoutSecrets.status).toBe(403);

    const softDeleted = await admin.post(`/api/v1/products/${productDeletedId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-deleted",
      templateMode: "builtin",
    });
    expect(softDeleted.status).toBe(404);

    const publicVis = await admin.post(`/api/v1/products/${productTemplateId}/mcp-repository/provision`, {
      githubOwner: OWNER,
      repoName: "mcp-public",
      templateMode: "builtin",
      visibility: "public",
    });
    expect(publicVis.status).toBe(422);

    const jobs = await limited.get(`/api/v1/products/${productTemplateId}/mcp-provisioning-jobs`);
    expect(jobs.status).toBe(200);
    expect(jobs.body.items.length).toBeGreaterThanOrEqual(1);
    expect(jobs.body.items[0]).toMatchObject({ secretRefId: null });
  });
});
