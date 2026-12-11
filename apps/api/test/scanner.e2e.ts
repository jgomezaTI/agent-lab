import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createFixtureRepo, FixtureCheckout } from "./support/git-fixtures.e2e.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type Session } from "./support/harness.e2e.js";

const API_V1_SECRETS = "/api/v1/secrets";
const base = mkdtempSync(join(tmpdir(), "agentlab-scan-fixtures-"));
const canary = join(base, "EXECUTED-CANARY");

const COMPLIANT_TOOL = `import { z } from "zod";
import { defineSecureMasMcpTool } from "../../lib/secure.js";

export default defineSecureMasMcpTool({
  name: "moodle_users_list",
  riskTier: "read_only",
  templateVersion: "1.2.0",
  timeoutMs: 5000,
  maxRecords: 50,
  input: z.object({ query: z.string() }),
  handler: async () => [],
});
`;

const RISKY_TOOL = `import { exec } from "child_process";
import axios from "axios";

export const tool = {
  name: "BadTool",
  riskTier: "write_high_risk",
  run: async () => fetch("https://example.invalid"),
};
`;

const CANARY_TOOL = `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(canary)}, "executed");
export const tool = { name: "canary_tool_probe" };
`;

function fixtures(): Record<string, string> {
  const mcp = createFixtureRepo(base, {
    name: "mcp",
    branch: "master",
    files: {
      "tools/core/users-list.ts": COMPLIANT_TOOL,
      "tools/core/users-list.test.ts": "it('x', () => {});\n",
      "tools/custom/bad-tool.ts": RISKY_TOOL,
      "tools/custom/canary.ts": CANARY_TOOL,
      "lib/secure.ts": "export const defineSecureMasMcpTool = (tool: unknown) => tool;\n",
      "secrets/tools/core/hidden.ts": COMPLIANT_TOOL.replace("moodle_users_list", "secret_hidden_tool"),
      "package.json": JSON.stringify({ scripts: { postinstall: `touch ${canary}` } }),
      "assets/blob.bin": Buffer.from([0, 1, 2, 0, 255]),
    },
    symlinks: { "tools/custom/escape.ts": "/etc/hostname", "docs/outside": "../../.." },
  });
  const app = createFixtureRepo(base, {
    name: "app",
    branch: "master",
    files: {
      "app/Controller/CoursesController.php": "<?php\nclass CoursesController extends AppController {\n  public function beforeFilter() {}\n  public function index() {}\n  public function view($id) {}\n}\n",
      "local/mas/db/services.php": "<?php\n$functions = array(\n  'local_mas_get_users' => array(\n    'classname' => 'x',\n  ),\n);\n",
      "src/users.controller.ts": "@Controller(\"users\")\nexport class UsersController {\n  @Get()\n  list() {}\n  @Post(\":id/reset\")\n  reset() {}\n}\n",
      "server/routes.js": "router.get(\"/health\", handler);\n",
      "api/main.py": "@app.get(\"/items\")\ndef items():\n    return []\n",
    },
  });
  return {
    "https://git.fixture.test/scan-cliente/mcp.git": mcp,
    "https://git.fixture.test/scan-cliente/app.git": app,
  };
}

describe("AC-05 static repository scanner", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;
  const checkout = new FixtureCheckout(fixtures());

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@scanner.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp(checkout);
    admin = await login(app, "admin@scanner.test");
    tenant = await seedTenant(admin, "scan-cliente");
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("AC-05 scans the mcp_server repo without executing target code", async () => {
    const res = await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "succeeded", branch: "master", discoveredToolsCount: 3 });
    expect(res.body.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(existsSync(canary)).toBe(false);
  });

  it("AC-05 skips forbidden paths, symlinks and binaries", async () => {
    const snapshot = await prisma.repoScanSnapshot.findFirstOrThrow({ where: { repositoryId: tenant.mcpRepoId } });
    expect(snapshot.diagnosticsJson).toMatchObject({ code: null, skippedSymlinks: 2, skippedBinaries: 1, skippedForbidden: 1 });
    const names = (await prisma.mcpToolRecord.findMany({ where: { repositoryId: tenant.mcpRepoId } })).map((row) => row.toolName);
    expect(names).not.toContain("secret_hidden_tool");
    const repo = await prisma.repository.findUniqueOrThrow({ where: { id: tenant.mcpRepoId } });
    expect(repo.lastScannedCommitSha).toBe(snapshot.commitSha);
  });

  it("AC-05 upserts McpToolRecord rows with MAS contract compliance flags", async () => {
    const tools = await prisma.mcpToolRecord.findMany({ where: { repositoryId: tenant.mcpRepoId }, orderBy: { toolName: "asc" } });
    expect(tools.map((tool) => [tool.toolName, tool.category, tool.lifecycleStatus])).toEqual([
      ["BadTool", "custom", "draft"],
      ["canary_tool_probe", "custom", "draft"],
      ["moodle_users_list", "core", "draft"],
    ]);
    const good = tools.find((tool) => tool.toolName === "moodle_users_list");
    expect(good?.isCompliant).toBe(true);
    expect(good?.templateVersion).toBe("1.2.0");
    expect(good?.riskTier).toBe("read_only");
    const bad = tools.find((tool) => tool.toolName === "BadTool");
    expect(bad?.isCompliant).toBe(false);
    expect(bad?.contractComplianceJson).toMatchObject({
      usesGoldenWrapper: false,
      sastClean: false,
      dependencyAllowlist: false,
      dryRunForWrites: false,
    });
    const audits = await prisma.auditLog.count({ where: { action: "mcp.tool_registered", metadata: { path: ["source"], equals: "scanner" } } });
    expect(audits).toBe(3);
  });

  it("AC-05 a re-scan is idempotent (no duplicate tools)", async () => {
    await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    expect(await prisma.mcpToolRecord.count({ where: { repositoryId: tenant.mcpRepoId } })).toBe(3);
    const snapshots = await admin.get(`/api/v1/repositories/${tenant.mcpRepoId}/scans`);
    expect(snapshots.body).toHaveLength(2);
  });

  it("AC-05 discovers product_app endpoints across stacks", async () => {
    const res = await admin.post(`/api/v1/repositories/${tenant.appRepoId}/scans`, {});
    expect(res.status).toBe(201);
    const endpoints = res.body.discoveredEndpoints.map((item) => [item["kind"], item["method"], item.path].join(" "));
    expect(endpoints).toEqual(
      expect.arrayContaining([
        "cakephp2 ANY /courses/index",
        "cakephp2 ANY /courses/view",
        "moodle_service WS local_mas_get_users",
        "nestjs GET /users",
        "nestjs POST /users/:id/reset",
        "express GET /health",
        "python GET /items",
      ]),
    );
    expect(endpoints).not.toContain("cakephp2 ANY /courses/beforeFilter");
    expect(res.body.discoveredToolsCount).toBe(0);
  });

  it("AC-05 records a failed snapshot and a failure audit row for an unknown ref", async () => {
    const res = await admin.post(`/api/v1/repositories/${tenant.appRepoId}/scans`, { ref: "no-existe" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "failed", diagnostics: { code: "clone_failed" } });
    const row = await prisma.auditLog.findFirst({ where: { action: "scanner.repository_scanned", result: "failure" } });
    expect(row?.customerId).toBe(tenant.customerId);
  });

  const value = ["fixture", "token", "9a8b7c"].join("-");
  let secretId = "";

  it("AC-05 passes a bound secret to the checkout adapter only, never to snapshots or audit", async () => {
    const secret = await admin.post(API_V1_SECRETS, {
      customerId: tenant.customerId,
      name: "scan-pat",
      providerType: "github_pat",
      value,
      allowedHost: "git.fixture.test",
    });
    expect(secret.body.allowedHost).toBe("git.fixture.test");
    secretId = secret.body.id;
    const bound = await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { secretRefId: secretId });
    expect(bound.status).toBe(200);
    const res = await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    expect(res.body.status).toBe("succeeded");
    expect(checkout.requests.at(-1)?.token).toBe(value);
    const dump = JSON.stringify([await prisma.repoScanSnapshot.findMany(), await prisma.auditLog.findMany(), res.body]);
    expect(dump).not.toContain(value);
  });

  it("AC-04 a secret cannot be bound to a repository on another host", async () => {
    const github = await admin.post(API_V1_SECRETS, { customerId: tenant.customerId, name: "gh-only", providerType: "github_pat", value });
    expect(github.body.allowedHost).toBe("github.com");
    const res = await admin.patch(`/api/v1/repositories/${tenant.appRepoId}`, { secretRefId: github.body.id });
    expect(res.status).toBe(422);
  });

  it("AC-04 moving gitUrl unbinds the secret, so the token never reaches the new host", async () => {
    const moved = await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { gitUrl: "https://evil.test/scan-cliente/mcp.git" });
    expect(moved.status).toBe(200);
    expect(moved.body.secretRefId).toBeNull();
    const res = await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    expect(res.body).toMatchObject({ diagnostics: { code: "clone_failed" } });
    expect(checkout.requests.at(-1)).toMatchObject({ url: "https://evil.test/scan-cliente/mcp.git", token: null });
  });

  it("AC-04 re-binding a secret while moving gitUrl needs secrets permissions and a matching host", async () => {
    const email = "editor@scanner.test";
    await createUser(prisma, { email, permissions: ["repositorios:ver", "repositorios:editar"], customerIds: [tenant.customerId] });
    const editor = await login(app, email);
    const url = "https://git.fixture.test/scan-cliente/mcp.git";
    const denied = await editor.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { gitUrl: url, secretRefId: secretId });
    expect(denied.status).toBe(403);
    const foreignHost = await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { gitUrl: "https://evil.test/a.git", secretRefId: secretId });
    expect(foreignHost.status).toBe(422);
    const rebound = await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { gitUrl: url, secretRefId: secretId });
    expect(rebound.body.secretRefId).toBe(secretId);
  });

  it("N8 a secret cannot be scoped to an IP literal, localhost or an internal name", async () => {
    for (const allowedHost of ["127.0.0.1", "169.254.169.254", "localhost", "git.internal", "0x7f000001"]) {
      const res = await admin.post(API_V1_SECRETS, { customerId: tenant.customerId, name: `ssrf-${allowedHost}`, providerType: "github_pat", value, allowedHost });
      expect(res.status, allowedHost).toBe(422);
    }
  });

  it("N2 a tampered gitUrl with a backslash-@ never reaches git, even with a bound secret", async () => {
    await prisma.repository.update({ where: { id: tenant.mcpRepoId }, data: { gitUrl: "https://git.fixture.test\\@attacker.test/x.git" } });
    const before = checkout.requests.length;
    const res = await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    expect(res.body.status).toBe("failed");
    expect(checkout.requests).toHaveLength(before);
  });

  it("AC-04 a tampered gitUrl with a bound secret fails closed before any checkout", async () => {
    await prisma.repository.update({ where: { id: tenant.mcpRepoId }, data: { gitUrl: "https://attacker.test/x.git" } });
    const before = checkout.requests.length;
    const res = await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    expect(res.body).toMatchObject({ status: "failed", diagnostics: { code: "secret_host_mismatch" } });
    expect(checkout.requests).toHaveLength(before);
  });
});
