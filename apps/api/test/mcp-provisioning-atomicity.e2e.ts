import type { INestApplication } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { TenantAccessService } from "../src/modules/authz/index.js";
import { RepositoriesService } from "../src/modules/clients/repositories.service.js";
import { GITHUB_PROVISIONING_PORT } from "../src/modules/mcp-provisioning/index.js";
import { McpProvisioningRepository } from "../src/modules/mcp-provisioning/mcp-provisioning.repository.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, testPrisma, type Session } from "./support/harness.e2e.js";
import { startGitHubMock, stopGitHubMock, type GitHubMock } from "./support/mcp-provisioning-github.e2e.js";

const OWNER = "MAS-Consultores";
const PRODUCT_PATH = "/api/v1/products";
const SECRETS_PATH = "/api/v1/secrets";
const RAW_PAT = "ghp_" + "5".repeat(36);
const GITHUB_PAT = "github_pat";
const GITHUB_HOST = "github.com";
const MOODLE_STACK = "moodle5-portal";

describe("025 B9 audit failure response and R5-1 registration rollback (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let mock: GitHubMock;
  let customerId = "";
  let secretId = "";
  let actorId = "";

  beforeAll(async () => {
    mock = await startGitHubMock();
    resetDatabase();
    prisma = testPrisma();
    app = await bootApp(undefined, [[GITHUB_PROVISIONING_PORT, mock.adapter]]);
    actorId = await createUser(prisma, { email: "admin@mcp025-atomic.test", permissions: ADMIN_PERMISSIONS });
    admin = await login(app, "admin@mcp025-atomic.test");
    customerId = (await admin.post("/api/v1/clients", { slug: "enaex", displayName: "Enaex", mcpGithubOwner: OWNER })).body.id;
    secretId = (await admin.post(SECRETS_PATH, { customerId, name: "gh-pat-atomic", providerType: GITHUB_PAT, allowedHost: GITHUB_HOST, value: RAW_PAT })).body.id;
    await admin.patch("/api/v1/clients/" + customerId + "/mcp-config", { mcpGithubOwner: OWNER, mcpSecretRefId: secretId });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    await stopGitHubMock(mock);
  });

  async function newProduct(slug: string): Promise<string> {
    return (await admin.post(PRODUCT_PATH, { customerId, slug, displayName: slug, stackType: MOODLE_STACK })).body.id;
  }

  it("025 B9 answers 500 with errors[].code audit_log_failed and the auditFailed key when the started audit fails", async () => {
    const productId = await newProduct("audit-fail");
    await prisma.$executeRawUnsafe(
      "CREATE OR REPLACE FUNCTION r6_fail_started_audit() RETURNS trigger AS $$ BEGIN IF NEW.action = 'mcp_provisioning.started' THEN RAISE EXCEPTION 'audit down'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql",
    );
    await prisma.$executeRawUnsafe(
      "CREATE TRIGGER r6_fail_started_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION r6_fail_started_audit()",
    );
    try {
      const response = await admin.post(PRODUCT_PATH + "/" + productId + "/mcp-repository/provision", {
        githubOwner: OWNER,
        repoName: "mcp-enaex-audit-fail",
        templateMode: "builtin",
      });
      expect(response.status).toBe(500);
      expect(response.body.errors).toEqual([
        { path: "", code: "audit_log_failed", message: "mcpProvisioning.errors.auditFailed" },
      ]);
      expect(JSON.stringify(response.body)).not.toContain("audit down");
      expect(JSON.stringify(response.body)).not.toContain(RAW_PAT);
      const job = await prisma.mcpRepoProvisioningJob.findFirstOrThrow({ where: { productId } });
      expect(job).toMatchObject({ status: "failed", errorCode: "audit_log_failed" });
      expect(await prisma.repository.count({ where: { productId } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS r6_fail_started_audit ON audit_logs");
      await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS r6_fail_started_audit()");
    }
  });

  it("025 R5-1 rolls back the repository registration when closing the job fails afterwards", async () => {
    const productId = await newProduct("rollback");
    const jobId = randomUUID();
    await prisma.mcpRepoProvisioningJob.create({
      data: {
        id: jobId,
        customerId,
        productId,
        requestedBy: actorId,
        githubOwner: OWNER,
        repoName: "mcp-enaex-rollback",
        templateMode: "builtin",
        secretRefId: secretId,
        status: "provisioning",
      },
    });
    const jobs = app.get(McpProvisioningRepository);
    const repositories = app.get(RepositoriesService);
    const tenant = await app.get(TenantAccessService).contextFor({ sub: actorId, scopes: [...ADMIN_PERMISSIONS] });
    await prisma.$executeRawUnsafe(
      "CREATE OR REPLACE FUNCTION r6_fail_job_close() RETURNS trigger AS $$ BEGIN IF NEW.status = 'succeeded' THEN RAISE EXCEPTION 'close failed'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql",
    );
    await prisma.$executeRawUnsafe(
      "CREATE TRIGGER r6_fail_job_close BEFORE UPDATE ON mcp_repo_provisioning_jobs FOR EACH ROW EXECUTE FUNCTION r6_fail_job_close()",
    );
    let registered = 0;
    try {
      await expect(
        jobs.completeIfActive(
          jobId,
          async (tx) => {
            const view = await repositories.registerProvisionedIn(tx, tenant, {
              customerId,
              productId,
              repoRole: "mcp_server",
              gitUrl: "https://github.com/MAS-Consultores/mcp-enaex-rollback.git",
              productionBranch: "master",
              integrationBranch: "testing",
              allowedPaths: [],
              forbiddenPaths: [],
              secretRefId: secretId,
            });
            registered += await tx.repository.count({ where: { id: view.id } });
            return view;
          },
          { remoteRepoUrl: "https://github.com/MAS-Consultores/mcp-enaex-rollback.git", completedAt: new Date() },
        ),
      ).rejects.toThrow(/close failed/);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS r6_fail_job_close ON mcp_repo_provisioning_jobs");
      await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS r6_fail_job_close()");
    }
    expect(registered).toBe(1);
    expect(await prisma.repository.count({ where: { productId } })).toBe(0);
    expect(await prisma.mcpRepoProvisioningJob.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({ status: "provisioning" });
  });
});
