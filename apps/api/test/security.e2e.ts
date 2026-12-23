import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { ADMIN_PERMISSIONS, bootApp, createUser, login, resetDatabase, server, sessionCookies, testPrisma } from "./support/harness.e2e.js";

const API_V1_CLIENTS = "/api/v1/clients";
const ADMIN_SECURITY_TEST = "admin@security.test";
const AUTHZ_ACCESS_DENIED = "authz.access_denied";
const AUTH_ME = "/api/v1/auth/me";
const CSRF_COOKIE = "csrf_token=";
const CROSS_SITE = "cross-site";
const AUTH_LOGIN = "/api/v1/auth/login";
const VIEWER_EMAIL = "viewer@security.test";

const PROTECTED: readonly [string, string][] = [
  ["get", API_V1_CLIENTS],
  ["get", "/api/v1/products"],
  ["get", "/api/v1/repositories"],
  ["get", "/api/v1/secrets"],
  ["get", "/api/v1/mcp-tools"],
  ["get", "/api/v1/audit-logs"],
  ["get", AUTH_ME],
];

describe("AC-01 unauthenticated and CSRF-less requests are rejected and audited", () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  beforeAll(async () => {
    resetDatabase();
    prisma = testPrisma();
    await createUser(prisma, { email: ADMIN_SECURITY_TEST, permissions: ADMIN_PERMISSIONS });
    await createUser(prisma, { email: VIEWER_EMAIL, permissions: ["clients:ver"] });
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
    const me = await session.get(AUTH_ME);
    expect(me.status).toBe(200);
    const { access, csrf } = await sessionCookies(app, ADMIN_SECURITY_TEST);
    const res = await request(server(app))
      .post(API_V1_CLIENTS)
      .set("Cookie", [access, `${CSRF_COOKIE}${csrf}`])
      .send({ slug: "sin-csrf", displayName: "Sin CSRF" });
    expect(res.status).toBe(403);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    const denied = await prisma.auditLog.findFirst({
      where: { action: AUTHZ_ACCESS_DENIED, metadata: { path: ["reason"], equals: "csrf" } },
    });
    expect(denied).not.toBeNull();
    expect(await prisma.customer.count({ where: { slug: "sin-csrf" } })).toBe(0);
  });

  it("AC-01 a browser write from another origin is a 403, login included", async () => {
    const session = await login(app, ADMIN_SECURITY_TEST);
    const { access, csrf } = await sessionCookies(app, ADMIN_SECURITY_TEST);
    const cross = await request(server(app))
      .post(API_V1_CLIENTS)
      .set("Cookie", [access, `${CSRF_COOKIE}${csrf}`])
      .set("x-csrf-token", csrf)
      .set("Origin", "https://evil.test")
      .send({ slug: CROSS_SITE, displayName: "Cross" });
    expect(cross.status).toBe(403);
    const fetchSite = await request(server(app))
      .post(AUTH_LOGIN)
      .set("Sec-Fetch-Site", CROSS_SITE)
      .send({ email: ADMIN_SECURITY_TEST, password: "x" });
    expect(fetchSite.status).toBe(403);
    expect(await prisma.customer.count({ where: { slug: CROSS_SITE } })).toBe(0);
    expect((await session.get(AUTH_ME)).status).toBe(200);
  });

  it("AC-01 only the exact /api/v1/mcp prefix bypasses the session guards", async () => {
    for (const path of ["/api/v1/clients/mcp", "/api/v1/x/mcp/y"]) {
      const res = await request(server(app)).get(path);
      expect([401, 404], path).toContain(res.status);
      expect(res.status, path).not.toBe(200);
    }
    const res = await request(server(app)).get("/api/v1/clients?x=/api/v1/mcp");
    expect(res.status).toBe(401);
  });

  it("AC-01 answers 403 with the required permission when CASL denies", async () => {
    const viewer = await login(app, VIEWER_EMAIL);
    const res = await viewer.post(API_V1_CLIENTS, { slug: "no-perm", displayName: "Sin permiso" });
    expect(res.status).toBe(403);
    const denied = await prisma.auditLog.findFirst({
      where: { action: AUTHZ_ACCESS_DENIED, metadata: { path: ["requiredPermission"], equals: "clients:crear" } },
    });
    expect(denied?.actorId).not.toBe("anonymous");
  });

  it("AC-01 audits login success and failure without the password", async () => {
    await request(server(app)).post(AUTH_LOGIN).send({ email: ADMIN_SECURITY_TEST, password: "wrong-password-1" });
    const failed = await prisma.auditLog.findFirst({ where: { action: "auth.login_failed" } });
    const succeeded = await prisma.auditLog.findFirst({ where: { action: "auth.login_succeeded" } });
    expect(failed?.result).toBe("denied");
    expect(succeeded?.result).toBe("success");
    const dump = JSON.stringify(await prisma.auditLog.findMany());
    expect(dump).not.toContain("wrong-password-1");
    expect(dump).not.toContain("e2e-password-1234");
  });

  it("026 AC-15 returns origin_rejected/csrf_rejected on 403 CsrfGuard denials without leaking Origin/Host, and omits code on permission 403", async () => {
    const evilOrigin = "https://evil-origin.example";
    const originRes = await request(server(app))
      .post(AUTH_LOGIN)
      .set("Origin", evilOrigin)
      .send({ email: ADMIN_SECURITY_TEST, password: "x" });
    expect(originRes.status).toBe(403);
    expect(originRes.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect((originRes.body as Record<string, unknown>)["code"]).toBe("origin_rejected");
    const serialized = JSON.stringify(originRes.body);
    expect(serialized).not.toContain("evil-origin.example");
    expect(serialized).not.toContain("127.0.0.1");

    const { access, csrf } = await sessionCookies(app, ADMIN_SECURITY_TEST);
    const csrfRes = await request(server(app))
      .post(API_V1_CLIENTS)
      .set("Cookie", [access, `${CSRF_COOKIE}${csrf}`])
      .set("x-csrf-token", "invalid-csrf-token")
      .send({ slug: "csrf-code-check", displayName: "CSRF Code Check" });
    expect(csrfRes.status).toBe(403);
    expect((csrfRes.body as Record<string, unknown>)["code"]).toBe("csrf_rejected");

    const viewer = await login(app, VIEWER_EMAIL);
    const permRes = await viewer.post(API_V1_CLIENTS, { slug: "perm-code-check", displayName: "Perm Code Check" });
    expect(permRes.status).toBe(403);
    expect((permRes.body as Record<string, unknown>)["code"]).toBeUndefined();
  });

  it("AC-01 returns 422 problem details with field errors for invalid input", async () => {
    const session = await login(app, ADMIN_SECURITY_TEST);
    const res = await session.post(API_V1_CLIENTS, { slug: "X!", displayName: "" });
    expect(res.status).toBe(422);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(res.body.errors.map((error) => error.path)).toEqual(expect.arrayContaining(["slug", "displayName"]));
  });
});
