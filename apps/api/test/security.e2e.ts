import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, server, sessionCookies, testPrisma } from "./support/harness.e2e.js";

const API_V1_CLIENTS = "/api/v1/clients";
const ADMIN_SECURITY_TEST = "admin@security.test";
const AUTHZ_ACCESS_DENIED = "authz.access_denied";

const PROTECTED: readonly [string, string][] = [
  ["get", API_V1_CLIENTS],
  ["get", "/api/v1/products"],
  ["get", "/api/v1/repositories"],
  ["get", "/api/v1/secrets"],
  ["get", "/api/v1/mcp-tools"],
  ["get", "/api/v1/audit-logs"],
  ["get", "/api/v1/auth/me"],
];

describe("AC-01 unauthenticated and CSRF-less requests are rejected and audited", () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: ADMIN_SECURITY_TEST, permissions: ADMIN_PERMISSIONS });
    await createUser(prisma, { email: "viewer@security.test", permissions: ["clients:ver"] });
    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("AC-01 answers 401 problem+json on every protected route without a session", async () => {
    for (const [, path] of PROTECTED) {
      const res = await request(server(app)).get(path);
      expect(res.status, path).toBe(401);
      expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
      expect(res.body).toMatchObject({ status: 401, title: "Unauthorized", instance: path });
      expect(res.body).toHaveProperty("correlationId", expect.any(String));
    }
  });

  it("AC-01 records authz.access_denied for an anonymous request", async () => {
    const rows = await prisma.auditLog.findMany({ where: { action: AUTHZ_ACCESS_DENIED, actorId: "anonymous" } });
    expect(rows.length).toBeGreaterThanOrEqual(PROTECTED.length);
    expect(rows[0]?.result).toBe("denied");
    expect(rows.map((row) => (row.metadata as Record<string, string>)["route"])).toContain("GET /api/v1/clients");
  });

  it("AC-01 rejects a mutation without the CSRF header with 403 and audits it", async () => {
    const session = await login(app, ADMIN_SECURITY_TEST);
    const me = await session.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    const { access, csrf } = await sessionCookies(app, ADMIN_SECURITY_TEST);
    const res = await request(server(app))
      .post(API_V1_CLIENTS)
      .set("Cookie", [access, `csrf_token=${csrf}`])
      .send({ slug: "sin-csrf", displayName: "Sin CSRF" });
    expect(res.status).toBe(403);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    const denied = await prisma.auditLog.findFirst({
      where: { action: AUTHZ_ACCESS_DENIED, metadata: { path: ["reason"], equals: "csrf" } },
    });
    expect(denied).not.toBeNull();
    expect(await prisma.customer.count({ where: { slug: "sin-csrf" } })).toBe(0);
  });

  it("AC-01 answers 403 with the required permission when CASL denies", async () => {
    const viewer = await login(app, "viewer@security.test");
    const res = await viewer.post(API_V1_CLIENTS, { slug: "no-perm", displayName: "Sin permiso" });
    expect(res.status).toBe(403);
    const denied = await prisma.auditLog.findFirst({
      where: { action: AUTHZ_ACCESS_DENIED, metadata: { path: ["requiredPermission"], equals: "clients:crear" } },
    });
    expect(denied?.actorId).not.toBe("anonymous");
  });

  it("AC-01 audits login success and failure without the password", async () => {
    await request(server(app)).post("/api/v1/auth/login").send({ email: ADMIN_SECURITY_TEST, password: "wrong-password-1" });
    const failed = await prisma.auditLog.findFirst({ where: { action: "auth.login_failed" } });
    const succeeded = await prisma.auditLog.findFirst({ where: { action: "auth.login_succeeded" } });
    expect(failed?.result).toBe("denied");
    expect(succeeded?.result).toBe("success");
    const dump = JSON.stringify(await prisma.auditLog.findMany());
    expect(dump).not.toContain("wrong-password-1");
    expect(dump).not.toContain("e2e-password-1234");
  });

  it("AC-01 returns 422 problem details with field errors for invalid input", async () => {
    const session = await login(app, ADMIN_SECURITY_TEST);
    const res = await session.post(API_V1_CLIENTS, { slug: "X!", displayName: "" });
    expect(res.status).toBe(422);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(res.body.errors.map((error) => error.path)).toEqual(expect.arrayContaining(["slug", "displayName"]));
  });
});
