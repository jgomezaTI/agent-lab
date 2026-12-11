import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type Session } from "./support/harness.e2e.js";

const API_V1_SECRETS = "/api/v1/secrets";

/** Built at runtime so no literal credential lives in the repository. */
const PLAINTEXT = ["agentlab", "canary", "plaintext", "4f1d9c"].join("-");
const ROTATED = ["agentlab", "rotated", "plaintext", "77ab02"].join("-");
const FLUSH_ATTEMPTS = 50;
const FLUSH_DELAY_MS = 100;

function readLogs(dir: string): string {
  return readdirSync(dir).map((name) => readFileSync(join(dir, name), "utf8")).join("\n");
}

async function waitForLogs(dir: string, marker: string): Promise<string> {
  for (let attempt = 0; attempt < FLUSH_ATTEMPTS; attempt += 1) {
    const text = readLogs(dir);
    if (text.includes(marker)) return text;
    await new Promise((resolve) => setTimeout(resolve, FLUSH_DELAY_MS));
  }
  return readLogs(dir);
}

describe("AC-04 secrets never leak in responses, logs or audit rows", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;
  let secretId = "";
  const logDir = mkdtempSync(join(tmpdir(), "agentlab-vault-logs-"));
  const responses: string[] = [];

  beforeAll(async () => {
    resetDatabase();
    process.env["LOG_FILE"] = join(logDir, "api.log");
    process.env["LOG_LEVEL"] = "info";
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@vault.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp();
    admin = await login(app, "admin@vault.test");
    tenant = await seedTenant(admin, "vault-cliente");
  });

  afterAll(async () => {
    await prisma.$disconnect();
    process.env["LOG_FILE"] = "";
  });

  it("AC-04 creates a secret and returns metadata only", async () => {
    const res = await admin.post(API_V1_SECRETS, {
      customerId: tenant.customerId,
      name: "github-pat",
      providerType: "github_pat",
      value: PLAINTEXT,
      allowedHost: "git.fixture.test",
    });
    responses.push(res.text);
    expect(res.status).toBe(201);
    secretId = res.body.id;
    expect(res.body).toMatchObject({ version: 1, status: "active", providerType: "github_pat" });
    expect(Object.keys(res.body)).not.toContain("value");
  });

  it("AC-04 rotates, tests and lists without returning plaintext", async () => {
    const rotated = await admin.post(`/api/v1/secrets/${secretId}/rotate`, { value: ROTATED });
    expect(rotated.status).toBe(200);
    expect(rotated.body).toMatchObject({ version: 2, previousVersion: 1 });
    const tested = await admin.post(`/api/v1/secrets/${secretId}/test`);
    expect(tested.status).toBe(200);
    expect(tested.body.isOk).toBe(true);
    const list = await admin.get(API_V1_SECRETS);
    responses.push(rotated.text, tested.text, list.text);
    expect(list.body.items).toHaveLength(1);
    for (const text of responses) {
      expect(text).not.toContain(PLAINTEXT);
      expect(text).not.toContain(ROTATED);
    }
  });

  it("AC-04 stores AES-256-GCM ciphertext bound to tenant and version", async () => {
    const versions = await prisma.secretVersion.findMany({ where: { secretRefId: secretId }, orderBy: { version: "asc" } });
    expect(versions.map((row) => row.version)).toEqual([1, 2]);
    for (const row of versions) {
      expect(Buffer.from(row.ciphertext).toString("utf8")).not.toContain("plaintext");
      expect(row.iv).toHaveLength(12);
      expect(row.authTag).toHaveLength(16);
    }
    expect(Buffer.from(versions[0]?.iv ?? []).equals(Buffer.from(versions[1]?.iv ?? []))).toBe(false);
  });

  it("AC-04 audit rows carry secretRefId and versions but never the value", async () => {
    const rows = await prisma.auditLog.findMany({ where: { action: { startsWith: "vault." } }, orderBy: { at: "asc" } });
    expect(rows.map((row) => row.action)).toEqual(["vault.secret_created", "vault.secret_rotated", "vault.secret_tested"]);
    expect(rows[1]?.metadata).toMatchObject({ previousVersion: "1", newVersion: "2" });
    expect(rows.every((row) => row.entityId === secretId && row.customerId === tenant.customerId)).toBe(true);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(PLAINTEXT);
    expect(dump).not.toContain(ROTATED);
  });

  it("AC-04 refuses to revoke a bound secret (409) and revokes it once unbound", async () => {
    const bind = await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { secretRefId: secretId });
    expect(bind.status).toBe(200);
    expect((await admin.delete(`/api/v1/secrets/${secretId}`)).status).toBe(409);
    await admin.patch(`/api/v1/repositories/${tenant.mcpRepoId}`, { secretRefId: null });
    const revoked = await admin.delete(`/api/v1/secrets/${secretId}`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.status).toBe("revoked");
    expect((await admin.post(`/api/v1/secrets/${secretId}/test`)).status).toBe(404);
  });

  it("AC-04 nestjs-pino logs never contain the plaintext", async () => {
    await app.close();
    const logs = await waitForLogs(logDir, API_V1_SECRETS);
    expect(logs).toContain(API_V1_SECRETS);
    expect(logs).not.toContain(PLAINTEXT);
    expect(logs).not.toContain(ROTATED);
  });
});
