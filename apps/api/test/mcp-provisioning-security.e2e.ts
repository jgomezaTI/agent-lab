import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { GITHUB_PROVISIONING_PORT } from "../src/modules/mcp-provisioning/index.js";
import { StarterBlueprintService } from "../src/modules/mcp-provisioning/starter-blueprint.service.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";
import { startGitHubMock, stopGitHubMock, type GitHubMock } from "./support/mcp-provisioning-github.e2e.js";

const OWNER = "MAS-Consultores";
const PRODUCT_PATH = "/api/v1/products";
const SECRETS_PATH = "/api/v1/secrets";
const RAW_PAT = "ghp_" + "7".repeat(36);
const TENANT_PERMS = ["repositorios:provisionar", "repositorios:ver", "secretos:ver"] as const;
const GITHUB_PAT = "github_pat";
const GITHUB_HOST = "github.com";
const MOODLE_STACK = "moodle5-portal";
const CLIENTS_PATH = "/api/v1/clients";
const MCP_CONFIG_SUFFIX = "/mcp-config";

function provisionPath(productId: string): string {
  return "/api/v1/products/" + productId + "/mcp-repository/provision";
}

function provisionBody(repoName: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { githubOwner: OWNER, repoName, templateMode: "builtin", ...extra };
}

describe("025 O-1 O-5 O-6 tenant isolation, owner binding, branch rules and PAT-free remote errors (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let otherTenant: Session;
  let mock: GitHubMock;
  let customerA = "";
  let productA = "";
  let secretA = "";

  beforeAll(async () => {
    mock = await startGitHubMock();
    resetDatabase();
    prisma = testPrisma();
    app = await bootApp(undefined, [[GITHUB_PROVISIONING_PORT, mock.adapter]]);
    await createUser(prisma, { email: "admin@mcp025-sec.test", permissions: ADMIN_PERMISSIONS });
    admin = await login(app, "admin@mcp025-sec.test");
    customerA = (await admin.post(CLIENTS_PATH, { slug: "enaex", displayName: "Enaex", mcpGithubOwner: OWNER })).body.id;
    secretA = (await admin.post(SECRETS_PATH, { customerId: customerA, name: "gh-pat-sec", providerType: GITHUB_PAT, allowedHost: GITHUB_HOST, value: RAW_PAT })).body.id;
    await admin.patch(CLIENTS_PATH + "/" + customerA + MCP_CONFIG_SUFFIX, { mcpGithubOwner: OWNER, mcpSecretRefId: secretA });
    productA = (await admin.post(PRODUCT_PATH, { customerId: customerA, slug: "portal", displayName: "Portal", stackType: MOODLE_STACK })).body.id;
    const customerB = (await admin.post(CLIENTS_PATH, { slug: "otro", displayName: "Otro" })).body.id;
    await createUser(prisma, { email: "tenant-b@mcp025-sec.test", permissions: TENANT_PERMS, customerIds: [customerB] });
    otherTenant = await login(app, "tenant-b@mcp025-sec.test");
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    await stopGitHubMock(mock);
  });

  it("025 O-5 answers 404 for provisioning POST and job GET on another tenant's product", async () => {
    const before = await prisma.mcpRepoProvisioningJob.count({ where: { productId: productA } });
    const callsBefore = mock.state.authorizations.length;
    const post = await otherTenant.post(provisionPath(productA), provisionBody("mcp-cross-tenant"));
    expect(post.status).toBe(404);
    const get = await otherTenant.get("/api/v1/products/" + productA + "/mcp-provisioning-jobs");
    expect(get.status).toBe(404);
    expect(await prisma.mcpRepoProvisioningJob.count({ where: { productId: productA } })).toBe(before);
    expect(mock.state.authorizations.length).toBe(callsBefore);
  });

  it("025 O-1 binds githubOwner to the configured organization owner, case-insensitively", async () => {
    const mismatch = await admin.post(provisionPath(productA), {
      ...provisionBody("mcp-owner-mismatch"),
      githubOwner: "someone-else",
    });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({ errors: [expect.objectContaining({ path: "githubOwner", code: "github_owner_mismatch" })] });
    expect(await prisma.mcpRepoProvisioningJob.count({ where: { productId: productA } })).toBe(0);

    const customerC = (await admin.post(CLIENTS_PATH, { slug: "sinowner", displayName: "Sin Owner" })).body.id;
    const secretC = (await admin.post(SECRETS_PATH, { customerId: customerC, name: "gh-pat-c", providerType: GITHUB_PAT, allowedHost: GITHUB_HOST, value: RAW_PAT })).body.id;
    await admin.patch(CLIENTS_PATH + "/" + customerC + MCP_CONFIG_SUFFIX, { mcpSecretRefId: secretC });
    const productC = (await admin.post(PRODUCT_PATH, { customerId: customerC, slug: "libre", displayName: "Libre", stackType: MOODLE_STACK })).body.id;
    mock.state.mode = "ok";
    const freeOwner = await admin.post(provisionPath(productC), {
      ...provisionBody("mcp-free-owner"),
      githubOwner: "Chosen-Owner",
    });
    expect(freeOwner.status).toBe(201);
  });

  it("025 O-6 rejects Git-invalid branch names with 422 before any remote call", async () => {
    const callsBefore = mock.state.authorizations.length;
    for (const branch of ["release.lock", "release.", "release/", ".hidden/x", "feature/.hidden"]) {
      const res = await admin.post(provisionPath(productA), provisionBody("mcp-bad-branch", { productionBranch: branch }));
      expect(res.status, branch).toBe(422);
    }
    expect(mock.state.authorizations.length).toBe(callsBefore);
  });

  it("025 O-5 keeps the PAT out of 502 and 504 provisioning responses", async () => {
    mock.state.mode = "remote_502";
    const failed = await admin.post(provisionPath(productA), provisionBody("mcp-remote-502"));
    expect(failed.status).toBe(502);
    expect(JSON.stringify(failed.body)).not.toContain(RAW_PAT);

    mock.state.mode = "rate_limited";
    const limited = await admin.post(provisionPath(productA), provisionBody("mcp-remote-504"));
    expect(limited.status).toBe(504);
    expect(JSON.stringify(limited.body)).not.toContain(RAW_PAT);
    mock.state.mode = "ok";

    const jobs = await prisma.mcpRepoProvisioningJob.findMany({ where: { productId: productA } });
    expect(jobs.map((job) => job.status)).not.toContain("provisioning");
    expect(JSON.stringify(jobs)).not.toContain(RAW_PAT);
  });
});

describe("025 O-5 built-in starter wrapper digest mismatch at runtime (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let mock: GitHubMock;

  beforeAll(async () => {
    mock = await startGitHubMock();
    resetDatabase();
    prisma = testPrisma();
    const tamperedBlueprint = {
      loadStarterFiles: () => {
        throw new Error("Golden secure tool wrapper digest mismatch");
      },
    };
    app = await bootApp(undefined, [
      [GITHUB_PROVISIONING_PORT, mock.adapter],
      [StarterBlueprintService, tamperedBlueprint],
    ]);
    await createUser(prisma, { email: "admin@mcp025-digest.test", permissions: ADMIN_PERMISSIONS });
    admin = await login(app, "admin@mcp025-digest.test");
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    await stopGitHubMock(mock);
  });

  it("025 O-5 fails closed in builtin mode without calling GitHub and releases the product lock", async () => {
    const customerId = (await admin.post(CLIENTS_PATH, { slug: "digest", displayName: "Digest", mcpGithubOwner: OWNER })).body.id;
    const secretId = (await admin.post(SECRETS_PATH, { customerId, name: "gh-pat-digest", providerType: GITHUB_PAT, allowedHost: GITHUB_HOST, value: RAW_PAT })).body.id;
    await admin.patch(CLIENTS_PATH + "/" + customerId + MCP_CONFIG_SUFFIX, { mcpGithubOwner: OWNER, mcpSecretRefId: secretId });
    const productId = (await admin.post(PRODUCT_PATH, { customerId, slug: "digest", displayName: "Digest", stackType: MOODLE_STACK })).body.id;

    const callsBefore = mock.state.authorizations.length;
    const res = await admin.post(provisionPath(productId), provisionBody("mcp-digest-mismatch"));
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain(RAW_PAT);
    expect(mock.state.authorizations.length).toBe(callsBefore);
    const jobs = await prisma.mcpRepoProvisioningJob.findMany({ where: { productId } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.status).toBe("failed");
  });
});
