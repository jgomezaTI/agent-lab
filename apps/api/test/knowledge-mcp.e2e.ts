import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, seedTenant, testPrisma, type Session } from "./support/harness.e2e.js";
import { fakeCorpusHash, fakeDocuments, startFakeKnowledge, type FakeKnowledge } from "./support/knowledge-doubles.e2e.js";

const SERVERS = "/api/v1/knowledge-mcp-servers";
const KNOWLEDGE_PERMISSIONS = ["servidores_mcp:ver", "servidores_mcp:registrar", "servidores_mcp:sincronizar"] as const;
/** Built at runtime so no literal credential lives in the repository. */
const TOKEN = ["knowledge", "e2e", "bearer", "0123456789abcdef"].join("-");

describe("017 knowledge MCP control plane over HTTP", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;
  let fake: FakeKnowledge;
  let secretId = "";
  let serverId = "";

  beforeAll(async () => {
    resetDatabase();
    fake = await startFakeKnowledge({ token: TOKEN, documents: fakeDocuments(60) });
    process.env["KNOWLEDGE_MCP_ALLOWED_HOSTS"] = new URL(fake.url).host;
    prisma = testPrisma();
    await createUser(prisma, { email: "admin@knowledge.test", permissions: ADMIN_PERMISSIONS });
    app = await bootApp();
    admin = await login(app, "admin@knowledge.test");
    tenant = await seedTenant(admin, "knowledge-sgd");
    const secret = await admin.post("/api/v1/secrets", { customerId: tenant.customerId, name: "knowledge-bearer", providerType: "client_service_token", value: TOKEN });
    secretId = secret.body.id;
  });

  afterAll(async () => {
    await fake.close();
    await app.close();
    await prisma.$disconnect();
    process.env["KNOWLEDGE_MCP_ALLOWED_HOSTS"] = "";
  });

  it("017/AC-06 registers a Slide 10 compliant server: probe passes, corpus summary stored, bearer never echoed", async () => {
    // covers: AC-06
    const res = await admin.post(SERVERS, { customerId: tenant.customerId, clientId: "sgdhabitat", baseUrl: fake.url, bearerSecretRefId: secretId });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ clientId: "sgdhabitat", status: "compliant", lastSyncStatus: "ok", documentCount: 60, quarantinedCount: 2, corpusVersionHash: fakeCorpusHash(fakeDocuments(60)) });
    expect((res.body["checks"] as { isPassing: boolean }[]).every((check) => check.isPassing)).toBe(true);
    serverId = res.body.id;
    expect(res.text).not.toContain(TOKEN);
    const audit = await prisma.auditLog.findFirst({ where: { action: "knowledge_mcp.server_registered" } });
    expect(audit).toMatchObject({ result: "success", customerId: tenant.customerId });
    expect(audit?.metadata).toMatchObject({ serverId, clientId: "sgdhabitat", corpusVersion: fakeCorpusHash(fakeDocuments(60)) });
    expect(JSON.stringify(await prisma.knowledgeMcpServer.findMany())).not.toContain(TOKEN);
    const list = await admin.get(`${SERVERS}?customerId=${tenant.customerId}`);
    expect(list.body.items.map((item) => item.id)).toEqual([serverId]);
  });

  it("017/AC-06 refuses a non-compliant server, a host outside the allowlist and a foreign secret with 422", async () => {
    // covers: AC-06
    fake.set({ isBearerRequired: false });
    const open = await admin.post(SERVERS, { customerId: tenant.customerId, clientId: "abierto", baseUrl: fake.url, bearerSecretRefId: secretId });
    fake.set({ isBearerRequired: true });
    expect(open.status).toBe(422);
    const outside = await admin.post(SERVERS, { customerId: tenant.customerId, clientId: "externo", baseUrl: "http://169.254.169.254:80", bearerSecretRefId: secretId });
    expect(outside.status).toBe(422);
    const other = await seedTenant(admin, "knowledge-otro");
    const foreign = await admin.post(SERVERS, { customerId: other.customerId, clientId: "ajeno", baseUrl: fake.url, bearerSecretRefId: secretId });
    expect(foreign.status).toBe(422);
    expect(await prisma.knowledgeMcpServer.count()).toBe(1);
    const failures = await prisma.auditLog.count({ where: { action: "knowledge_mcp.server_registered", result: "failure" } });
    expect(failures).toBe(3);
  });

  it("017/AC-06 sync refreshes the corpus summary and records a failed re-probe as a failure audit", async () => {
    // covers: AC-06
    fake.set({ documents: fakeDocuments(61), quarantined: 5 });
    const ok = await admin.post(`${SERVERS}/${serverId}/sync`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ documentCount: 61, quarantinedCount: 5, status: "compliant" });
    fake.set({ isLimitEnforced: false });
    const broken = await admin.post(`${SERVERS}/${serverId}/sync`);
    fake.set({ isLimitEnforced: true });
    expect(broken.body).toMatchObject({ status: "non_compliant", lastSyncStatus: "failed", lastErrorCode: "contract_failed" });
    const rows = await prisma.auditLog.findMany({ where: { action: "knowledge_mcp.corpus_reindexed" }, orderBy: { at: "asc" } });
    expect(rows.map((row) => row.result)).toEqual(["success", "failure"]);
    expect(rows[0]?.metadata).toMatchObject({ serverId, documentCount: "61", quarantinedCount: "5" });
  });

  it("017 review M3: the bearer secret of a live knowledge server cannot be revoked (409)", async () => {
    const res = await admin.delete(`/api/v1/secrets/${secretId}`);
    expect(res.status).toBe(409);
    expect(await prisma.secretReference.findUnique({ where: { id: secretId }, select: { status: true } })).toEqual({ status: "active" });
    const spare = await admin.post("/api/v1/secrets", { customerId: tenant.customerId, name: "knowledge-spare", providerType: "client_service_token", value: `${TOKEN}-spare` });
    expect((await admin.delete(`/api/v1/secrets/${spare.body.id}`)).status).toBe(200);
  });

  it("tenant isolation: a scoped user never sees or syncs another customer's server", async () => {
    const other = await seedTenant(admin, "knowledge-tercero");
    await createUser(prisma, { email: "ops@knowledge.test", permissions: KNOWLEDGE_PERMISSIONS, customerIds: [other.customerId] });
    const outsider = await login(app, "ops@knowledge.test");
    expect((await outsider.get(SERVERS)).body.items).toEqual([]);
    expect((await outsider.post(`${SERVERS}/${serverId}/sync`)).status).toBe(404);
    expect((await outsider.get(`${SERVERS}?customerId=${tenant.customerId}`)).status).toBe(403);
  });
});
