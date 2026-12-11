import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createFixtureRepo, FixtureCheckout } from "./support/git-fixtures.e2e.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type Session } from "./support/harness.e2e.js";

const ADMIN_AUDIT_TEST = "admin@audit.test";

const base = mkdtempSync(join(tmpdir(), "agentlab-audit-fixtures-"));

describe("AC-06 append-only audit trail: query, export and 405", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;
  let toolId = "";

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: ADMIN_AUDIT_TEST, permissions: ADMIN_PERMISSIONS });
    const mcp = createFixtureRepo(base, {
      name: "mcp",
      branch: "master",
      files: { "tools/core/ping.ts": 'export const tool = { name: "lms_health_ping", riskTier: "read_only" };\n' },
    });
    app = await bootApp(new FixtureCheckout({ "https://git.fixture.test/audit-cliente/mcp.git": mcp }));
    admin = await login(app, ADMIN_AUDIT_TEST);
    tenant = await seedTenant(admin, "audit-cliente");
    await admin.patch(`/api/v1/repositories/${tenant.appRepoId}`, { allowedPaths: ["src"] });
    const secret = await admin.post("/api/v1/secrets", {
      customerId: tenant.customerId,
      name: "litellm",
      providerType: "litellm_api_key",
      value: ["audit", "secret", "5e6f"].join("-"),
    });
    await admin.post(`/api/v1/secrets/${secret.body.id}/rotate`, { value: ["audit", "rotated", "7a8b"].join("-") });
    await admin.post(`/api/v1/repositories/${tenant.mcpRepoId}/scans`, {});
    const tool = await prisma.mcpToolRecord.findFirstOrThrow({ where: { toolName: "lms_health_ping" } });
    toolId = tool.id;
    await admin.patch(`/api/v1/mcp-tools/${toolId}/status`, { toStatus: "pr_open", prUrl: "https://github.com/mas/mcp/pull/1" });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("AC-06 every mutation appears with correlationId and customerId", async () => {
    const res = await admin.get(`/api/v1/audit-logs?customerId=${tenant.customerId}&pageSize=100`);
    expect(res.status).toBe(200);
    const keys = new Set(res.body.items.map((item) => item.eventKey));
    for (const key of [
      "clients.customer_created",
      "clients.product_created",
      "clients.repository_registered",
      "clients.repository_updated",
      "vault.secret_created",
      "vault.secret_rotated",
      "scanner.repository_scanned",
      "mcp.tool_registered",
      "mcp.tool_status_changed",
    ]) {
      expect(keys, key).toContain(key);
    }
    for (const item of res.body.items) {
      expect(item.correlationId).toMatch(/^[0-9a-f-]{36}$/);
      expect(item.customerId).toBe(tenant.customerId);
    }
    const status = res.body.items.find((item) => item.eventKey === "mcp.tool_status_changed");
    expect(status?.metadata).toMatchObject({ fromStatus: "draft", toStatus: "pr_open", toolName: "lms_health_ping" });
  });

  it("AC-06 filters by event key, actor and date range, newest first", async () => {
    const byKey = await admin.get("/api/v1/audit-logs?eventKey=vault.secret_rotated");
    expect(byKey.body.total).toBe(1);
    const actor = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_AUDIT_TEST } });
    const byActor = await admin.get(`/api/v1/audit-logs?actorId=${actor.id}&pageSize=5`);
    expect(byActor.body.items).toHaveLength(5);
    const dates = byActor.body.items.map((item) => item.createdAt);
    expect([...dates].sort().reverse()).toEqual(dates);
    const future = await admin.get("/api/v1/audit-logs?from=2999-01-01T00:00:00Z");
    expect(future.body.total).toBe(0);
    expect((await admin.get("/api/v1/audit-logs?eventKey=no.existe")).status).toBe(422);
  });

  it("AC-06 exports CSV and JSONL and audits the export", async () => {
    const csv = await admin.get(`/api/v1/audit-logs/export?format=csv&customerId=${tenant.customerId}`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.headers["content-disposition"]).toContain("audit-logs.csv");
    const lines = csv.text.trim().split("\r\n");
    expect(lines[0]).toBe("createdAt,eventKey,result,actorId,customerId,entityType,recordId,correlationId,metadata");
    expect(lines.length).toBeGreaterThan(9);
    const jsonl = await admin.get("/api/v1/audit-logs/export?format=jsonl");
    expect(jsonl.headers["content-type"]).toMatch(/application\/x-ndjson/);
    const rows = jsonl.text.trim().split("\n").map((line) => JSON.parse(line) as { eventKey: string });
    expect(rows.some((row) => row.eventKey === "auth.login_succeeded")).toBe(true);
    const exported = await prisma.auditLog.findMany({ where: { action: "audit.logs_exported" } });
    expect(exported.map((row) => (row.metadata as Record<string, string>)["format"]).sort()).toEqual(["csv", "jsonl"]);
    expect(csv.text).not.toContain("audit-secret-5e6f");
  });

  it("AC-06 PUT, PATCH and DELETE on /audit-logs answer 405", async () => {
    const row = await prisma.auditLog.findFirstOrThrow();
    for (const res of [
      await admin.put("/api/v1/audit-logs", {}),
      await admin.patch(`/api/v1/audit-logs/${row.id}`, { result: "success" }),
      await admin.delete(`/api/v1/audit-logs/${row.id}`),
      await admin.delete("/api/v1/audit-logs"),
    ]) {
      expect(res.status).toBe(405);
      expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    }
    expect(await prisma.auditLog.count({ where: { id: row.id } })).toBe(1);
  });

  it("AC-06 the database trigger rejects UPDATE, DELETE and TRUNCATE on audit_logs", async () => {
    await expect(prisma.$executeRawUnsafe("UPDATE audit_logs SET result = 'tampered'")).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe("DELETE FROM audit_logs")).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe("TRUNCATE audit_logs")).rejects.toThrow(/append-only/);
  });

  it("AC-06 stores masked metadata only (no raw IP, no secrets)", async () => {
    const login = await prisma.auditLog.findFirstOrThrow({ where: { action: "auth.login_succeeded" } });
    const metadata = login.metadata as Record<string, string>;
    expect(metadata["ipFingerprint"]).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(metadata)).not.toMatch(/127\.0\.0\.1|::1/);
  });

  it("AC-06 rejects an invalid lifecycle transition with 409", async () => {
    const res = await admin.patch(`/api/v1/mcp-tools/${toolId}/status`, { toStatus: "production" });
    expect(res.status).toBe(409);
  });
});
